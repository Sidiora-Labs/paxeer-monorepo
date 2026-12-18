package main

import (
	"context"
	"encoding/hex"
	"encoding/json"
	"errors"
	"math/big"
	"slices"
	"strconv"
	"strings"

	"github.com/jackc/pgx/v5/pgconn"
)

var errDB = errors.New("database unavailable or query failed")
var errBusy = errors.New("concurrent update deferred")

type quote struct {
	Hash, Price, Cap, Volume, Icon, Name, Symbol string
	source                                       reading
}

type reading struct {
	pool, wad string
	position  [3]uint64
}

func (l *link) confirmJump(q quote, old reading) bool {
	current := q.source
	if current.pool == old.pool {
		// Repeated stale responses must never lower the confirmation position.
		if slices.Compare(current.position[:], old.position[:]) < 0 {
			l.held[q.Hash] = old
			return false
		}
		// Both WADs passed the positive integer check in snapshot.
		a, _ := new(big.Int).SetString(current.wad, 10)
		b, _ := new(big.Int).SetString(old.wad, 10)
		if a.Cmp(new(big.Int).Lsh(b, 1)) <= 0 && b.Cmp(new(big.Int).Lsh(a, 1)) <= 0 {
			return true
		}
	}
	l.held[q.Hash] = current
	return false
}

func (l *link) addresses(ctx context.Context, after string) ([]string, error) {
	rows, err := l.db.QueryContext(ctx, `SELECT encode(contract_address_hash,'hex') FROM public.tokens
 WHERE contract_address_hash > decode($1,'hex') ORDER BY contract_address_hash LIMIT 100`, after)
	if err != nil {
		return nil, errDB
	}
	defer rows.Close()
	var page []string
	for rows.Next() {
		var s string
		if rows.Scan(&s) != nil {
			return nil, errDB
		}
		page = append(page, s)
	}
	if rows.Err() != nil {
		return nil, errDB
	}
	return page, nil
}

// Compare as native numeric, including the 10x price guard. Never take a
// database lock while waiting for HTTP or for an operator's dry run.
const compare = `
SELECT q."Hash", t.fiat_value::text,
       COALESCE(t.fiat_value > 0 AND
         (q."Price" >= 10*t.fiat_value OR q."Price"*10 <= t.fiat_value),false),
       t.fiat_value IS DISTINCT FROM q."Price",
       t.circulating_market_cap IS DISTINCT FROM q."Cap",
       t.volume_24h IS DISTINCT FROM q."Volume",
       COALESCE(t.icon_url,'')='' AND q."Icon"<>'',
       COALESCE(t.name,'')='' AND q."Name"<>'',
       COALESCE(t.symbol,'')='' AND q."Symbol"<>''
FROM jsonb_to_recordset($1::jsonb) AS q("Hash" text,"Price" numeric,"Cap" numeric,"Volume" numeric,
 "Icon" text,"Name" text,"Symbol" text)
JOIN public.tokens t ON t.contract_address_hash=decode(q."Hash",'hex')`

type change struct {
	hash   string
	price  *string
	jump   bool
	fields [6]bool
}

func (l *link) plan(ctx context.Context, batch []quote) ([]change, error) {
	input, err := json.Marshal(batch)
	if err != nil {
		return nil, errDB
	}
	rows, err := l.db.QueryContext(ctx, compare, string(input))
	if err != nil {
		return nil, errDB
	}
	defer rows.Close()
	var changes []change
	for rows.Next() {
		var c change
		f := &c.fields
		if rows.Scan(&c.hash, &c.price, &c.jump, &f[0], &f[1], &f[2], &f[3], &f[4], &f[5]) != nil {
			return nil, errDB
		}
		changes = append(changes, c)
	}
	if rows.Err() != nil {
		return nil, errDB
	}
	return changes, nil
}

// Only constant column names enter the SQL. Recheck the price anchor and
// every fill-only field under the row lock, so another writer wins a race.
func (l *link) write(ctx context.Context, q quote, c change) error {
	columns := [...]string{"fiat_value", "circulating_market_cap", "volume_24h", "icon_url", "name", "symbol"}
	values := [...]string{q.Price, q.Cap, q.Volume, q.Icon, q.Name, q.Symbol}
	args := []any{q.Hash, c.price}
	where := " WHERE contract_address_hash=decode($1,'hex') AND fiat_value IS NOT DISTINCT FROM $2::text::numeric"
	var set []string
	for i, changed := range c.fields {
		if !changed {
			continue
		}
		args = append(args, values[i])
		val := "$" + strconv.Itoa(len(args)) + "::text"
		col := columns[i]
		if i < 3 {
			val += "::numeric"
			where += " AND " + col + " IS DISTINCT FROM " + val
		} else {
			where += " AND COALESCE(" + col + ",'')=''"
		}
		set = append(set, col+"="+val)
	}
	result, err := l.db.ExecContext(ctx, "UPDATE public.tokens SET "+strings.Join(set, ",")+where, args...)
	if err != nil {
		var pg *pgconn.PgError
		if errors.As(err, &pg) && pg.Code == "55P03" {
			return errBusy
		}
		return errDB
	}
	if updated, err := result.RowsAffected(); err != nil || updated != 1 {
		return errBusy
	}
	return nil
}

func (l *link) apply(ctx context.Context, quotes []quote, previous map[string]reading, n *counts) error {
	counters := [...]*int{&n.FiatValue, &n.CirculatingMarketCap, &n.Volume24h, &n.IconURL, &n.Name, &n.Symbol}
	for batch := range slices.Chunk(quotes, 25) {
		changes, err := l.plan(ctx, batch)
		if err != nil {
			return err
		}
		n.Found += len(changes)
		n.Uncatalogued += len(batch) - len(changes)
		byHash := map[string]quote{}
		for _, q := range batch {
			byHash[q.Hash] = q
		}
		var tokens, pools [][]byte
		for _, c := range changes {
			q := byHash[c.hash]
			if c.jump && !l.confirmJump(q, previous[c.hash]) {
				n.JumpHeld++
				continue
			}
			// Tag healthy listings even when a previous run already wrote their figures.
			if !l.dry {
				token, _ := hex.DecodeString(q.Hash)
				pool, _ := hex.DecodeString(q.source.pool[2:])
				tokens = append(tokens, token)
				pools = append(pools, pool)
			}
			if !slices.Contains(c.fields[:], true) {
				n.Unchanged++
				continue
			}
			if !l.dry {
				if err := l.write(ctx, q, c); err == errBusy {
					if c.jump {
						l.held[c.hash] = q.source
					}
					n.Busy++
					continue
				} else if err != nil {
					return err
				}
				if c.jump {
					n.JumpWritten++
				}
			}
			n.Changed++
			for i, changed := range c.fields {
				if changed {
					*counters[i]++
				}
			}
		}
		if len(tokens) > 0 {
			if _, err := l.db.ExecContext(ctx, "SELECT public.tag_incipio_pairs($1,$2)", tokens, pools); err != nil {
				return errDB
			}
		}
	}
	if n.Busy > 0 {
		return errBusy
	}
	return nil
}

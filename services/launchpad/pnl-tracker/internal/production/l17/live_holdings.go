package l17

import (
	"context"
	"encoding/json"
	"errors"
	"math/big"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

// livePortfolio joins the complete transfer ledger to the latest accounting
// rows in one database view. Use the same indexed transfers as the live wallet replay.
// Convert raw USDL/token reserves to a whole-token WAD using creation metadata.
// Without verified decimals leave the pool mark unavailable.
func (s Service) livePortfolio(ctx context.Context, wallet, token string, limit int, now time.Time, visitor bool) (PortfolioResponse, error) {
	start := time.Now()
	var out PortfolioResponse
	limit, err := Limit(limit)
	if err != nil {
		return out, err
	}
	var cursor Cursor
	if token != "" {
		cursor, err = VerifyPortfolioCursor(s.CursorKey, token, wallet, now)
		if err != nil || cursor.Limit != limit {
			return out, ErrInvalid
		}
	}
	ctx, cancel := context.WithTimeout(ctx, time.Second)
	defer cancel()
	admission := s.Repository.ReadAdmission
	if admission == nil {
		admission = defaultAdmission
	}
	release, err := admission.Acquire(ctx, wallet)
	if err != nil {
		return out, err
	}
	defer release()
	tx, err := s.Repository.Pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
	if err != nil {
		return out, err
	}
	defer rollbackPortfolio(tx)
	var summary Summary
	var expiry time.Time
	err = tx.QueryRow(ctx, `SELECT summary,expires_at FROM portfolio_snapshots WHERE wallet=$1 ORDER BY revision DESC LIMIT 1`, wallet).Scan(&summary, &expiry)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return out, err
	}
	if err == nil && !visitor && !now.Before(expiry) {
		return out, ErrRestart
	}
	rows, err := tx.Query(ctx, `WITH basis AS (
 SELECT payload->>'tokenAddress' AS token,payload FROM portfolio_snapshot_rows WHERE snapshot_id=nullif($2,'')::uuid
 ), held AS (
 SELECT token,sum((CASE WHEN to_address=$1 THEN amount_raw::numeric ELSE 0 END)-
 (CASE WHEN from_address=$1 THEN amount_raw::numeric ELSE 0 END)) balance,
 max(height) height,(array_agg(block_hash ORDER BY height DESC))[1] block_hash
 FROM indexer.indexer_token_transfers_v1
 WHERE chain_id=125 AND (to_address=$1 OR from_address=$1)
 GROUP BY token
 ), positions AS MATERIALIZED (
 SELECT token,basis.payload,held.balance,held.height,held.block_hash,c.pool,
 (c.payload->'metadata'->>'decimals')::int AS decimals,
 '0x'||repeat('0',24)||substr(c.pool,3) AS pool_key
 FROM basis FULL JOIN held USING(token)
 LEFT JOIN indexer.indexer_canonical_creations_v1 c USING(token)
 WHERE basis.payload IS NOT NULL OR (c.pool IS NOT NULL AND held.balance>=0)
 )
 SELECT token,payload,coalesce(balance::text,''),decimals,coalesce(pool,''),
 coalesce(positions.height::text,''),coalesce(positions.block_hash,''),coalesce(price.wad,''),swap.spot,swap.height::text,swap.block_hash,ledger.moves
 FROM positions
 LEFT JOIN LATERAL (
 SELECT div((virtual_reserve::numeric+real_reserve::numeric)*power(10::numeric,12+decimals),
            nullif(token_reserve::numeric,0))::text wad
 FROM indexer.pool_state_snapshots_v1 WHERE pool_id=pool_key
 ORDER BY block_number DESC,log_index DESC LIMIT 1
 ) price ON true
 LEFT JOIN LATERAL (
 SELECT substring(r.data FROM 129 FOR 32) spot, r.height, r.block_hash
 FROM indexer.indexer_token_transfers_v1 t
 JOIN indexer.indexer_accounting_fills_v1 f USING(chain_id,transaction_hash)
 JOIN indexer.indexer_raw_logs_v1 r ON r.chain_id=f.chain_id
   AND r.transaction_hash=f.transaction_hash AND r.log_index=f.log_index
 WHERE price.wad IS NULL AND t.chain_id=125 AND t.token=positions.token
   AND (t.to_address=positions.pool OR t.from_address=positions.pool)
   AND f.pool_address=positions.pool AND f.payload->'token'->>'address'=positions.token
   AND r.topics->>0='0xa234ab85728295548823d8a26077ecc77aa5815f9ed8f4c5e6fd390ac851d4cc'
   AND r.topics->>1=positions.pool_key AND octet_length(r.data)=224
 ORDER BY t.height DESC,t.transaction_index DESC,r.log_index DESC LIMIT 1
 ) swap ON true
 LEFT JOIN LATERAL (
 SELECT jsonb_agg(jsonb_build_object('quantity',t.amount_raw::text,'incoming',t.to_address=$1,
  'quote',matched.amount) ORDER BY t.height,t.transaction_index,t.log_index) moves
 FROM indexer.indexer_token_transfers_v1 t
 LEFT JOIN LATERAL (
 SELECT CASE WHEN count(*)=1 THEN min(f.payload->>'usdlAmountRaw') END amount
 FROM indexer.indexer_accounting_fills_v1 f
 JOIN indexer.indexer_raw_logs_v1 q USING(chain_id,transaction_hash)
 WHERE f.chain_id=t.chain_id AND f.transaction_hash=t.transaction_hash
 AND f.pool_address=positions.pool AND f.payload->'token'->>'address'=t.token
 AND f.payload->>'tokenAmountRaw'=t.amount_raw::text
 AND f.payload->'attribution'->>'transactionSender'=$1
 AND f.payload->'settlement'->>'decimals'='6'
 AND q.emitter=f.payload->'settlement'->>'address'
 AND q.topics->>0='0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef'
 AND q.topics->>1='0x'||repeat('0',24)||substr(t.to_address,3)
 AND q.topics->>2='0x'||repeat('0',24)||substr(t.from_address,3)
 AND encode(q.data,'hex')=lpad(to_hex((CASE WHEN length(f.payload->>'usdlAmountRaw')<19 THEN f.payload->>'usdlAmountRaw' END)::bigint),64,'0')
 AND ((t.to_address=$1 AND t.from_address=positions.pool AND f.payload->>'side'='buy')
   OR (t.from_address=$1 AND t.to_address=positions.pool AND f.payload->>'side'='sell'))
 ) matched ON true
 WHERE positions.payload IS NULL AND t.chain_id=125 AND t.token=positions.token
 AND (t.to_address=$1 OR t.from_address=$1) AND t.to_address<>t.from_address
 ) ledger ON true
 ORDER BY token`, wallet, summary.SnapshotID)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	var holdings []Holding
	var positions []Position
	w := summary.Watermark
	for rows.Next() {
		var h Holding
		var p Position
		var raw []byte
		var block, height string
		var spot, moves []byte
		var swapHeight, swapBlock *string
		if err = rows.Scan(&h.Token, &raw, &h.Balance, &h.Decimals, &h.Pool, &height, &block, &h.PriceWad, &spot, &swapHeight, &swapBlock, &moves); err != nil {
			return out, err
		}
		if swapHeight != nil && swapBlock != nil {
			h.PriceWad = swapDisplayWad(spot, h.Decimals)
			n, e := uint256(*swapHeight)
			if e != nil {
				return out, e
			}
			current, _ := uint256(height)
			if current == nil || n.Cmp(current) > 0 {
				height, block = *swapHeight, *swapBlock
			}
		}
		if raw == nil && len(moves) > 0 {
			p, err = readTransferBasis(h, wallet, moves)
			if err != nil {
				return out, err
			}
			if h.Balance == "0" && p.PositionID == "" {
				continue
			}
		}
		if raw != nil {
			if err = json.Unmarshal(raw, &p); err != nil {
				return out, err
			}
		}
		if height != "" {
			n, e := uint256(height)
			if e != nil {
				return out, e
			}
			current, _ := uint256(w.Height)
			if current == nil || n.Cmp(current) > 0 {
				w.Height = height
				w.BlockHash = block
				w.ChainID = "125"
				if w.ProjectionRevision == "" {
					w.ProjectionRevision = "1"
					w.Integrity = "healthy"
				}
				w.ObservedAt = now.UTC().Format("2006-01-02T15:04:05.000Z")
			}
		}
		holdings = append(holdings, h)
		positions = append(positions, p)
	}
	if err = rows.Err(); err != nil {
		return out, err
	}
	if err = tx.Commit(ctx); err != nil {
		return out, err
	}
	if w.Height == "" {
		if token != "" {
			return out, ErrRestart
		}
		return out, ErrNoSnapshot
	}
	// The persisted snapshot is immutable. Bind the cursor to it and all
	// ordered live inputs, excluding only the request's observation time.
	identity := struct {
		Snapshot  string
		Watermark Watermark
		Holdings  []Holding
	}{summary.SnapshotID, w, holdings}
	identity.Watermark.ObservedAt = ""
	raw, err := json.Marshal(identity)
	if err != nil {
		return out, err
	}
	id := uuid.NewSHA1(uuid.NameSpaceOID, raw).String()
	// The page cursor binds prices and balances too. Keep the persisted id for owner exports.
	if summary.SnapshotID == "" {
		summary.SnapshotID = id
	}
	for i, h := range holdings {
		positions[i], err = h.overlay(positions[i], wallet, w, false)
		if err != nil {
			return out, err
		}
	}
	summary, err = aggregate(wallet, summary.SnapshotID, w, positions, true, positions)
	if err != nil {
		return out, err
	}
	if token == "" {
		cursor = Cursor{Wallet: wallet, Snapshot: id, Revision: w.ProjectionRevision, Filter: filterAll, Sort: sortSnapshotOrdinalV1, After: -1, Limit: limit, Expires: now.Add(15 * time.Minute).Unix()}
	} else if cursor.Snapshot != id || cursor.Revision != w.ProjectionRevision {
		return out, ErrRestart
	}
	first := cursor.After + 1
	if first > len(positions) {
		return out, ErrRestart
	}
	end := min(first+limit, len(positions))
	page := Page{Summary: summary, Positions: positions[first:end]}
	if end < len(positions) {
		cursor.After = end - 1
		page.Next, err = SignPortfolioCursor(s.CursorKey, cursor)
		if err != nil {
			return out, err
		}
	}
	return s.pageResponse(ctx, page, now, time.Since(start)), nil
}

// Swap's fifth ABI word is the post-swap reserve ratio in raw units, scaled
// by 1e18. Convert once to the whole-coin WAD used by the reserve query.
func swapDisplayWad(word []byte, decimals *int) string {
	if len(word) != 32 || decimals == nil || *decimals < 0 || *decimals > 255 {
		return ""
	}
	n := new(big.Int).SetBytes(word)
	scale := new(big.Int).Exp(big.NewInt(10), big.NewInt(int64(*decimals)), nil)
	n.Mul(n, scale).Quo(n, big.NewInt(1_000_000))
	if n.BitLen() > 256 {
		return ""
	}
	return n.String()
}

// Only used when there is no persisted basis for this token. The query
// accepts a quote only for a single matching fill and an equal, opposite
// settlement transfer between this wallet and the canonical pool.
func readTransferBasis(h Holding, wallet string, raw []byte) (Position, error) {
	var moves []struct {
		Quantity string
		Incoming bool
		Quote    *string
	}
	var p Position
	if err := json.Unmarshal(raw, &moves); err != nil {
		return p, err
	}
	balance, known, cost, profit := new(big.Int), new(big.Int), new(big.Int), new(big.Int)
	quality := statusComplete
	traded := false
	for _, m := range moves {
		q, err := uint256(m.Quantity)
		if err != nil {
			return p, err
		}
		if q.Sign() == 0 {
			continue
		}
		var quote *big.Int
		if m.Quote != nil {
			quote, err = uint256(*m.Quote)
			if err != nil {
				return p, err
			}
			traded = true
		}
		if m.Incoming {
			balance.Add(balance, q)
			if quote != nil {
				known.Add(known, q)
				cost.Add(cost, quote)
			}
			continue
		}
		if q.Cmp(balance) > 0 {
			return p, nil
		}
		// Proportional floor, in the same order as the inventory projection.
		units := new(big.Int).Mul(q, known)
		units.Quo(units, balance)
		removed := new(big.Int)
		if known.Sign() > 0 {
			removed.Mul(units, cost).Quo(removed, known)
		}
		if quote != nil {
			if units.Cmp(q) != 0 {
				quality = statusPartial
			}
			profit.Add(profit, quote.Mul(quote, units).Quo(quote, q))
			profit.Sub(profit, removed)
		}
		balance.Sub(balance, q)
		known.Sub(known, units)
		cost.Sub(cost, removed)
	}
	if !traded || balance.String() != h.Balance {
		return p, nil
	}
	p = Position{PositionID: "125:" + wallet + ":" + h.Token, ChainID: "125", Wallet: wallet, TokenAddress: h.Token, BalanceRaw: h.Balance, KnownQuantityRaw: known.String(), UnknownQuantityRaw: new(big.Int).Sub(balance, known).String(), KnownRemainingCostUsdlRaw: cost.String(), KnownRealizedSubtotalUsdlRaw: profit.String(), RealizedBasisQuality: quality}
	return p, nil
}

package l17

import (
	"context"
	"math/big"
	"net/http"
	"sync"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
)

// Window inputs are public transfer and fill aggregates, in raw USDL.
// A token without complete evidence is excluded from all four totals.
type windowAmounts struct {
	Opening  string `json:"opening"`
	Closing  string `json:"closing"`
	Spent    string `json:"spent"`
	Received string `json:"received"`
	Partial  bool   `json:"partial"`
}

type windowSum struct {
	opening, closing, spent, received big.Int
	partial                           bool
}

type valueSample struct {
	Windows  map[string]windowAmounts `json:"windows,omitempty"`
	Time     time.Time                `json:"time"`
	Priced   string                   `json:"pricedSubtotalUsdlRaw"`
	Complete *string                  `json:"completeValueUsdlRaw"`
}

// The live overlay can advance without a snapshot (and even without a
// wallet trade). Bind the cached fold to both committed inputs.
type seriesKey struct{ wallet, revision, block string }

// SeriesCache bounds memory by both wallet count and total samples.
type SeriesCache struct {
	mu      sync.Mutex
	entries map[seriesKey][]valueSample
	count   int
}

func (c *SeriesCache) get(k seriesKey) []valueSample {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.entries[k]
}

func (c *SeriesCache) put(k seriesKey, points []valueSample) {
	const budget = 65536
	if k.block == "" || len(points) == 0 || len(points) > budget {
		return
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if old := c.entries[k]; old != nil {
		if !points[len(points)-1].Time.After(old[len(old)-1].Time) {
			return
		}
		delete(c.entries, k)
		c.count -= len(old)
	}
	if c.entries == nil {
		c.entries = make(map[seriesKey][]valueSample)
	}
	for old, samples := range c.entries {
		if c.count+len(points) <= budget && len(c.entries) < 512 {
			break
		}
		delete(c.entries, old)
		c.count -= len(samples)
	}
	c.entries[k] = points
	c.count += len(points)
}

// PublicValueSeriesHTTP derives marks and flows only from public transfers
// and swap fills. Private accounting records stay on owner routes.
func (s Service) PublicValueSeriesHTTP(w http.ResponseWriter, r *http.Request) {
	wallet, err := Wallet(chi.URLParam(r, "wallet"))
	if err != nil || r.URL.RawQuery != "" {
		writeFailure(w, ErrInvalid)
		return
	}
	start := time.Now()
	points, err := s.valueSeries(r.Context(), wallet)
	if err != nil {
		writeFailure(w, err)
		return
	}
	// Keep the cached terminal mark immutable across concurrent requests.
	items := make([]valueSample, len(points))
	copy(items, points)
	if len(items) > 0 {
		items[len(items)-1].Time = start.UTC()
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, struct {
		Wallet string        `json:"wallet"`
		Items  []valueSample `json:"items"`
	}{wallet, items})
}

func (s Service) valueSeries(ctx context.Context, wallet string) ([]valueSample, error) {
	ctx, cancel := context.WithTimeout(ctx, time.Second)
	defer cancel()
	admission := s.Repository.ReadAdmission
	if admission == nil {
		admission = defaultAdmission
	}
	release, err := admission.Acquire(ctx, wallet)
	if err != nil {
		return nil, err
	}
	defer release()
	tx, err := s.Repository.Pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
	if err != nil {
		return nil, err
	}
	defer rollbackPortfolio(tx)
	key := seriesKey{wallet: wallet}
	var integrity string
	var asOf time.Time
	// The committed view has one row per height. Select the tip before
	// checking integrity, so a quarantined tip cannot expose an older hit.
	err = tx.QueryRow(ctx, `SELECT coalesce((SELECT revision`+latestPortfolioSnapshot+`)::text,''),
 coalesce(h.block_hash,''),coalesce(h.integrity,''),transaction_timestamp()
 FROM (VALUES(125)) AS chain(id) LEFT JOIN LATERAL (
 SELECT block_hash,integrity FROM indexer.indexer_committed_heads_v1
 WHERE chain_id=chain.id AND stream_id='chain125-canonical'
 ORDER BY height DESC LIMIT 1
 ) h ON true`, wallet).Scan(&key.revision, &key.block, &integrity, &asOf)
	if err != nil {
		return nil, err
	}
	if integrity == statusQuarantined {
		return nil, ErrUnavailable
	}
	if s.Series != nil {
		// A fill can roll out of a window without a new block or snapshot.
		if points := s.Series.get(key); points != nil && points[len(points)-1].Time.Unix() == asOf.Unix() {
			return points, nil
		}
	}
	// generate_series overestimates the number of held samples. Compiling
	// the resulting plan can exhaust the read budget even for an empty wallet.
	if _, err := tx.Exec(ctx, `SET LOCAL jit = off`); err != nil {
		return nil, err
	}
	rows, err := tx.Query(ctx, valueSeriesSQL, wallet)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var points []valueSample
	var total big.Int
	var previous int64
	complete := true
	// Terminal marks precede the three opening cuts. Keep token values
	// separate so unknown transfers cannot appear as profit.
	closing := make(map[string]*big.Int)
	windows := map[string]*windowSum{"1D": {}, "1W": {}, "1M": {}}
	for rows.Next() {
		var ordinal, seconds int64
		var h Holding
		var spot []byte
		var period, spent, received string
		var unknown bool
		if err = rows.Scan(&ordinal, &seconds, &h.Token, &h.Pool, &h.Balance, &h.Decimals, &h.PriceWad, &spot, &period, &spent, &received, &unknown); err != nil {
			return nil, err
		}
		if spot != nil {
			h.PriceWad = swapDisplayWad(spot, h.Decimals)
		}
		var value *big.Int
		if !unknown && h.Balance == "0" {
			value = new(big.Int)
		} else if !unknown {
			value, err = sampleValue(h)
			if err != nil {
				return nil, err
			}
		}
		if period != "" {
			w := windows[period]
			end, held := closing[h.Token]
			if value == nil || (held && end == nil) {
				w.partial = true
				continue
			}
			w.opening.Add(&w.opening, value)
			if held {
				w.closing.Add(&w.closing, end)
			}
			buys, buyOK := new(big.Int).SetString(spent, 10)
			sales, saleOK := new(big.Int).SetString(received, 10)
			if !buyOK || !saleOK || buys.Sign() < 0 || sales.Sign() < 0 {
				return nil, ErrInvalid
			}
			w.spent.Add(&w.spent, buys)
			w.received.Add(&w.received, sales)
			continue
		}
		if ordinal != previous {
			points = append(points, valueSample{Time: time.Unix(seconds, 0).UTC()})
			previous = ordinal
			total.SetInt64(0)
			complete = true
		}
		if seconds == 0 {
			closing[h.Token] = value
		}
		if value == nil {
			complete = false
		} else {
			total.Add(&total, value)
		}
		point := &points[len(points)-1]
		point.Priced = total.String()
		if complete {
			point.Complete = ptr(point.Priced)
		} else {
			point.Complete = nil
		}
	}
	if err = rows.Err(); err != nil {
		return nil, err
	}
	if err = tx.Commit(ctx); err != nil {
		return nil, err
	}
	if len(points) > 0 {
		last := &points[len(points)-1]
		last.Time = asOf.UTC()
		last.Windows = make(map[string]windowAmounts, len(windows))
		for key, w := range windows {
			last.Windows[key] = windowAmounts{w.opening.String(), w.closing.String(), w.spent.String(), w.received.String(), w.partial}
		}
	}
	if s.Series != nil {
		s.Series.put(key, points)
	}
	return points, nil
}

func sampleValue(h Holding) (*big.Int, error) {
	if h.PriceWad == "" || h.PriceWad == "0" || h.Decimals == nil {
		return nil, nil
	}
	n, err := uint256(h.PriceWad)
	if err != nil {
		return nil, err
	}
	b, err := uint256(h.Balance)
	if err != nil {
		return nil, err
	}
	if *h.Decimals < 0 || *h.Decimals > 255 {
		return nil, ErrInvalid
	}
	return displayValue(b, n, big.NewInt(1e18), *h.Decimals), nil
}

// A transfer changes the next sampled balance even when it isn't a trade.
// Expand a positive balance only over the cuts before its next change.
// Reprice every held token at each cut, including other traders' swaps.
// The final cut has no upper bound and uses the live portfolio mark.
const valueSeriesSQL = `WITH moves AS MATERIALIZED (
 SELECT t.token,c.pool,(c.payload->'metadata'->>'decimals')::int decimals,
 '0x'||repeat('0',24)||substr(c.pool,3) pool_key,
 t.height,t.transaction_index,t.log_index,
 CASE WHEN t.to_address=$1 THEN t.amount_raw::numeric ELSE -t.amount_raw::numeric END delta,
 trade.fill_log,trade.seconds,trade.quote
 FROM indexer.indexer_token_transfers_v1 t
 JOIN indexer.indexer_canonical_creations_v1 c ON c.token=t.token
 LEFT JOIN LATERAL (
 SELECT f.log_index fill_log,(f.payload->>'usdlAmountRaw')::numeric quote,(f.payload->>'blockTimestampSeconds')::bigint seconds
 FROM indexer.indexer_accounting_fills_v1 f
 WHERE f.chain_id=t.chain_id AND f.transaction_hash=t.transaction_hash AND f.pool_address=c.pool
 AND f.payload->'token'->>'address'=t.token AND f.payload->>'tokenAmountRaw'=t.amount_raw::text
 AND ((f.payload->>'side'='buy' AND t.from_address=c.pool)
 OR (f.payload->>'side'='sell' AND t.to_address=c.pool))
 ORDER BY f.log_index<t.log_index, f.log_index LIMIT 1
 ) trade ON true
 WHERE t.chain_id=125 AND (t.to_address=$1 OR t.from_address=$1)
 AND t.to_address<>t.from_address
), periods AS (
 -- Opening marks include the last swap at or before the boundary.
 -- Only later fills contribute to the gross spend and sale proceeds.
 SELECT period, floor(extract(epoch FROM transaction_timestamp()))::bigint-days*86400 AS boundary
 FROM (VALUES ('1D',1),('1W',7),('1M',30)) p(period,days)
), openings AS (
 SELECT period,boundary,token,pool,pool_key,decimals,
 coalesce(sum(delta) FILTER (WHERE seconds<=boundary),0) balance,
 coalesce(sum(quote) FILTER (WHERE seconds>boundary AND delta>0),0) spent,
 coalesce(sum(quote) FILTER (WHERE seconds>boundary AND delta<0),0) received,
 bool_or(seconds IS NULL OR (seconds>boundary AND quote IS NULL)) unknown
 FROM moves CROSS JOIN periods
 GROUP BY period,boundary,token,pool,pool_key,decimals
), numbered AS (
 SELECT *, count(fill_log) OVER (ORDER BY height,transaction_index,log_index) AS ordinal
 FROM moves
), cuts AS (
 SELECT ordinal,height,transaction_index,fill_log,seconds FROM numbered WHERE fill_log IS NOT NULL
 UNION ALL SELECT max(ordinal)+1,9223372036854775807,0,0,0 FROM numbered HAVING count(*)>0
), balances AS (
 SELECT *,sum(delta) OVER w AS balance,
 lead(ordinal-(fill_log IS NOT NULL)::int,1,(SELECT max(ordinal) FROM cuts)) OVER w AS last_cut
 FROM numbered WINDOW w AS (PARTITION BY token ORDER BY height,transaction_index,log_index)
), held AS (
 SELECT *,generate_series(ordinal+(fill_log IS NULL)::int,last_cut) AS sample
 FROM balances WHERE balance>0
)
SELECT cut.ordinal,cut.seconds,
 coalesce(b.token,''),coalesce(b.pool,''),coalesce(b.balance::text,'0'),b.decimals,coalesce(price.wad,''),swap.spot,'' AS period,'0','0',false
FROM cuts cut LEFT JOIN held b ON b.sample=cut.ordinal
LEFT JOIN LATERAL (
 SELECT block_number,log_index,div((virtual_reserve::numeric+real_reserve::numeric)*power(10::numeric,12+b.decimals),
 nullif(token_reserve::numeric,0))::text wad
 FROM indexer.pool_state_snapshots_v1 WHERE pool_id=b.pool_key
 AND (block_number,log_index)<=(cut.height,cut.fill_log)
 ORDER BY block_number DESC,log_index DESC LIMIT 1
) price ON true
LEFT JOIN LATERAL (
 SELECT latest.spot FROM (
 SELECT chain_id,transaction_hash,height,transaction_index,log_index FROM indexer.indexer_token_transfers_v1 t
 WHERE t.chain_id=125 AND t.token=b.token AND t.height>=coalesce(price.block_number,0)
 AND (t.height,t.transaction_index)<=(cut.height,cut.transaction_index)
 AND (t.to_address=b.pool OR t.from_address=b.pool)
 ORDER BY t.height DESC,t.transaction_index DESC,t.log_index DESC
 ) t
 CROSS JOIN LATERAL (
 SELECT substring(r.data FROM 129 FOR 32) spot
 FROM indexer.indexer_accounting_fills_v1 f
 JOIN indexer.indexer_raw_logs_v1 r USING(chain_id,transaction_hash,log_index)
 WHERE f.chain_id=t.chain_id AND f.transaction_hash=t.transaction_hash
 AND f.pool_address=b.pool AND f.payload->'token'->>'address'=b.token
 AND r.topics->>0='0xa234ab85728295548823d8a26077ecc77aa5815f9ed8f4c5e6fd390ac851d4cc'
 AND r.topics->>1=b.pool_key AND octet_length(r.data)=224
 AND (r.height,r.transaction_index,r.log_index)<=(cut.height,cut.transaction_index,cut.fill_log)
 AND (price.wad IS NULL OR (r.height,r.log_index)>(price.block_number,price.log_index))
 ORDER BY f.log_index DESC LIMIT 1
 ) latest
 ORDER BY t.height DESC,t.transaction_index DESC,t.log_index DESC LIMIT 1
) swap ON true
UNION ALL
-- Sort these rows after the chart. Each opening can use a different
-- trader's last swap, even if the wallet itself was idle for weeks.
SELECT 9223372036854775807,b.boundary,b.token,b.pool,b.balance::text,b.decimals,'',mark.spot,
 b.period,b.spent::text,b.received::text,b.unknown OR b.balance<0
FROM openings b
LEFT JOIN LATERAL (
 SELECT substring(r.data FROM 129 FOR 32) spot
 FROM indexer.indexer_token_transfers_v1 t
 JOIN indexer.indexer_accounting_fills_v1 f USING(chain_id,transaction_hash)
 JOIN indexer.indexer_raw_logs_v1 r ON (r.chain_id,r.transaction_hash,r.log_index)=(f.chain_id,f.transaction_hash,f.log_index)
 WHERE b.balance>0 AND NOT b.unknown AND t.chain_id=125 AND t.token=b.token
 AND (t.to_address=b.pool OR t.from_address=b.pool)
 AND f.pool_address=b.pool AND f.payload->'token'->>'address'=b.token
 AND (f.payload->>'blockTimestampSeconds')::bigint<=b.boundary
 AND r.topics->>0='0xa234ab85728295548823d8a26077ecc77aa5815f9ed8f4c5e6fd390ac851d4cc'
 AND r.topics->>1=b.pool_key AND octet_length(r.data)=224
 ORDER BY t.height DESC,t.transaction_index DESC,t.log_index DESC,f.log_index DESC LIMIT 1
) mark ON true
ORDER BY 1`

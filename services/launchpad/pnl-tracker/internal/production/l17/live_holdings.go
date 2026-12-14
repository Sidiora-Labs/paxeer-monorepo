package l17

import (
	"context"
	"encoding/json"
	"errors"
	"math/big"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/core/pnl-tracker/internal/production/settlement"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

const latestPortfolioSnapshot = ` FROM portfolio_snapshots WHERE wallet=$1 ORDER BY revision DESC LIMIT 1`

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
	err = tx.QueryRow(ctx, `SELECT summary,expires_at`+latestPortfolioSnapshot, wallet).Scan(&summary, &expiry)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return out, err
	}
	if err == nil && !visitor && !now.Before(expiry) {
		return out, ErrRestart
	}
	// Estimated positions multiply the cost of the lateral probes. JIT alone
	// can exceed the read deadline even when the wallet has no movements.
	if _, err = tx.Exec(ctx, `SET LOCAL jit = off`); err != nil {
		return out, err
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
 SELECT block_number,log_index,div((virtual_reserve::numeric+real_reserve::numeric)*power(10::numeric,12+decimals),
            nullif(token_reserve::numeric,0))::text wad
 FROM indexer.pool_state_snapshots_v1 WHERE pool_id=pool_key
 ORDER BY block_number DESC,log_index DESC LIMIT 1
 ) price ON true
 LEFT JOIN LATERAL (
 SELECT latest.spot, t.height, t.block_hash
 FROM indexer.indexer_token_transfers_v1 t
 CROSS JOIN LATERAL (
 SELECT substring(r.data FROM 129 FOR 32) spot
 FROM indexer.indexer_accounting_fills_v1 f
 JOIN indexer.indexer_raw_logs_v1 r USING(chain_id,transaction_hash,log_index)
 WHERE f.chain_id=t.chain_id AND f.transaction_hash=t.transaction_hash
   AND f.pool_address=positions.pool AND f.payload->'token'->>'address'=positions.token
   AND r.topics->>0='0xa234ab85728295548823d8a26077ecc77aa5815f9ed8f4c5e6fd390ac851d4cc'
   AND r.topics->>1=positions.pool_key AND octet_length(r.data)=224
   AND (price.wad IS NULL OR (r.height,r.log_index)>(price.block_number,price.log_index))
 ORDER BY f.log_index DESC LIMIT 1
 ) latest
 WHERE t.chain_id=125 AND t.token=positions.token
   AND t.height>=coalesce(price.block_number,0)
   AND (t.to_address=positions.pool OR t.from_address=positions.pool)
 ORDER BY t.height DESC,t.transaction_index DESC,t.log_index DESC LIMIT 1
 ) swap ON true
 LEFT JOIN LATERAL (
 SELECT jsonb_agg(jsonb_build_object('quantity',t.amount_raw::text,'incoming',t.to_address=$1,
  'quote',matched.amount,'ambiguous',matched.amount IS NULL AND
   (t.to_address=positions.pool OR t.from_address=positions.pool OR EXISTS (
    SELECT 1 FROM indexer.indexer_accounting_fills_v1 a
    WHERE a.chain_id=t.chain_id AND a.transaction_hash=t.transaction_hash AND a.pool_address=positions.pool OFFSET 0
   ))) ORDER BY t.height,t.transaction_index,t.log_index) moves
 FROM (
 SELECT chain_id,block_hash,transaction_hash,transaction_index,log_index,height,token,from_address,to_address,amount_raw,
 count(*) OVER (PARTITION BY transaction_hash,from_address,to_address,amount_raw) copies
 FROM indexer.indexer_token_transfers_v1
 WHERE chain_id=125 AND token=positions.token
 AND height>coalesce((positions.payload->'sourceWatermark'->>'height')::bigint,-1)
 AND (to_address=$1 OR from_address=$1) AND to_address<>from_address
 ) t
`+settlementJoin+` ) ledger ON true
 ORDER BY token`, wallet, summary.SnapshotID, settlement.NativeExecution, settlement.Module)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	var holdings []Holding
	// A completed empty wallet carries the same array shape as a pending one.
	positions := []Position{}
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
		if raw != nil {
			if err = json.Unmarshal(raw, &p); err != nil {
				return out, err
			}
		}
		if raw != nil && p.CompleteFromHeight == "" && p.RealizedBasisQuality != statusComplete && h.Pool != "" {
			k := recoveryKey{summary.SnapshotID, wallet, h.Token, h.Pool, p.SourceWatermark.Height, p.SourceWatermark.BlockHash, p.BalanceRaw}
			p = s.Recovery.lookup(k, p)
		}
		// A bounded snapshot already includes the opening inventory before
		// the indexed ledger. Advance that balance only by the ordered suffix.
		if p.CompleteFromHeight != "" {
			h.Balance = p.BalanceRaw
		}
		if len(moves) > 0 || (raw != nil && h.Balance != "" && h.Balance != p.BalanceRaw) {
			p, err = readTransferBasis(h, wallet, p, moves)
			if err != nil {
				return out, err
			}
			if p.CompleteFromHeight != "" {
				h.Balance = p.BalanceRaw
			}
			if h.Balance == "0" && p.PositionID == "" {
				continue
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
		Basis     []Position
	}{summary.SnapshotID, w, holdings, positions}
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

// Seed each token at its own saved height. The ordered suffix must reconcile
// to the independent ledger balance, even when two trades net to zero.
func readTransferBasis(h Holding, wallet string, p Position, raw []byte) (Position, error) {
	var moves []struct {
		Quantity  string
		Incoming  bool
		Quote     *string
		Ambiguous bool
	}
	if len(raw) != 0 {
		if err := json.Unmarshal(raw, &moves); err != nil {
			return p, err
		}
	}
	saved := p.PositionID != ""
	if !saved {
		p = Position{PositionID: "125:" + wallet + ":" + h.Token, ChainID: "125", Wallet: wallet, TokenAddress: h.Token, BalanceRaw: "0", KnownQuantityRaw: "0", KnownRemainingCostUsdlRaw: "0", KnownRealizedSubtotalUsdlRaw: "0", RealizedBasisQuality: statusComplete}
	}
	balance, err := uint256(p.BalanceRaw)
	if err != nil {
		return p, err
	}
	known, err := uint256(p.KnownQuantityRaw)
	if err != nil || known.Cmp(balance) > 0 {
		return p, ErrInvalid
	}
	cost, err := number(p.KnownRemainingCostUsdlRaw, false, 156)
	if err != nil {
		return p, err
	}
	profit, err := number(p.KnownRealizedSubtotalUsdlRaw, true, 156)
	if err != nil {
		return p, err
	}
	// A height alone cannot place a snapshot between two events in
	// the same block. Withhold amounts if the suffix cannot be proved.
	unavailable := func() Position {
		p.BalanceRaw, p.KnownQuantityRaw, p.UnknownQuantityRaw = h.Balance, "0", h.Balance
		p.KnownRemainingCostUsdlRaw = "0"
		p.RealizedBasisQuality = statusPartial
		p.basisReason = missingHistory
		return p
	}
	traded := saved
	for _, m := range moves {
		q, err := uint256(m.Quantity)
		if err != nil {
			return p, err
		}
		if q.Sign() == 0 {
			continue
		}
		if m.Ambiguous {
			p.basisReason = missingHistory
			traded = true
			if !m.Incoming {
				p.RealizedBasisQuality = statusPartial
			}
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
			if quote == nil && !m.Ambiguous && p.basisReason == "" {
				p.basisReason = externalTransfer
			}
			if quote != nil {
				known.Add(known, q)
				cost.Add(cost, quote)
			}
			continue
		}
		if q.Cmp(balance) > 0 {
			return unavailable(), nil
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
				if p.basisReason == "" {
					p.basisReason = missingHistory
				}
				p.RealizedBasisQuality = statusPartial
			}
			profit.Add(profit, quote.Mul(quote, units).Quo(quote, q))
			profit.Sub(profit, removed)
		}
		balance.Sub(balance, q)
		known.Sub(known, units)
		cost.Sub(cost, removed)
	}
	if p.CompleteFromHeight == "" && balance.String() != h.Balance {
		return unavailable(), nil
	}
	if !traded && h.Balance == "0" {
		return Position{}, nil
	}
	p.BalanceRaw = balance.String()
	p.KnownQuantityRaw = known.String()
	p.UnknownQuantityRaw = new(big.Int).Sub(balance, known).String()
	p.KnownRemainingCostUsdlRaw = cost.String()
	p.KnownRealizedSubtotalUsdlRaw = profit.String()
	return p, nil
}

// Native execution settles USDL against the module while token movements
// still use the pool. Bind the exception to the actual swap log.
const settlementJoin = ` LEFT JOIN LATERAL (
 SELECT CASE WHEN t.copies=1 AND count(*)=1 THEN min(f.payload->>'usdlAmountRaw') END amount
 FROM indexer.indexer_accounting_fills_v1 f
 JOIN indexer.indexer_raw_logs_v1 r USING(chain_id,transaction_hash,log_index)
 -- Keep the settlement probe on the transaction key. Without this boundary
 -- the planner may walk every USDL transfer to the pool for each buy.
 CROSS JOIN LATERAL (
 SELECT emitter,topics,data FROM indexer.indexer_raw_logs_v1
 WHERE chain_id=t.chain_id AND transaction_hash=t.transaction_hash OFFSET 0
 ) q
 WHERE f.chain_id=t.chain_id AND f.transaction_hash=t.transaction_hash
 AND f.pool_address=positions.pool AND f.payload->'token'->>'address'=t.token
 AND f.payload->>'tokenAmountRaw'=t.amount_raw::text
 AND r.emitter=f.payload->>'actualEmitter' AND r.block_hash=t.block_hash
 AND r.topics->>0='0xa234ab85728295548823d8a26077ecc77aa5815f9ed8f4c5e6fd390ac851d4cc'
 AND r.topics->>1='0x'||repeat('0',24)||substr(positions.pool,3)
 AND r.topics->>2='0x'||repeat('0',24)||substr($1,3)
 AND f.payload->'attribution'->>'transactionSender'=$1
 AND f.payload->'settlement'->>'decimals'='6'
 AND q.emitter=f.payload->'settlement'->>'address'
 AND q.topics->>0='0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef'
 AND q.topics->>1='0x'||repeat('0',24)||substr(CASE WHEN t.to_address=positions.pool AND r.emitter=$3 THEN $4 ELSE t.to_address END,3)
 AND q.topics->>2='0x'||repeat('0',24)||substr(CASE WHEN t.from_address=positions.pool AND r.emitter=$3 THEN $4 ELSE t.from_address END,3)
 AND encode(q.data,'hex')=lpad(to_hex((CASE WHEN length(f.payload->>'usdlAmountRaw')<19 THEN f.payload->>'usdlAmountRaw' END)::bigint),64,'0')
 AND ((t.to_address=$1 AND t.from_address=positions.pool AND f.payload->>'side'='buy')
   OR (t.from_address=$1 AND t.to_address=positions.pool AND f.payload->>'side'='sell'))
 ) matched ON true
`

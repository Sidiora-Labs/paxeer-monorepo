package l17

import (
	"context"
	"encoding/json"
	"errors"

	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

// livePortfolio joins the complete transfer ledger to the latest accounting
// rows in one database view. Use the same indexed transfers as the live wallet replay.
// Match ReserveLib.getPrice: floor(raw USDL reserves * WAD / raw token reserves).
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
 )
 SELECT token,basis.payload,coalesce(held.balance::text,''),coalesce(c.pool,''),
 coalesce(held.height::text,''),coalesce(held.block_hash,''),coalesce(price.wad,'')
 FROM basis FULL JOIN held USING(token)
 LEFT JOIN indexer.indexer_canonical_creations_v1 c USING(token)
 LEFT JOIN LATERAL (
 SELECT div((virtual_reserve::numeric+real_reserve::numeric)*1e18,nullif(token_reserve::numeric,0))::text wad
 FROM indexer.pool_state_snapshots_v1 WHERE pool_id='0x'||repeat('0',24)||substr(c.pool,3)
 ORDER BY block_number DESC,log_index DESC LIMIT 1
 ) price ON true
 WHERE basis.payload IS NOT NULL OR (c.pool IS NOT NULL AND held.balance>0)
 ORDER BY token`, wallet, summary.SnapshotID)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	type input struct {
		h Holding
		p Position
	}
	var inputs []input
	w := summary.Watermark
	for rows.Next() {
		var in input
		var raw []byte
		var block, height string
		if err = rows.Scan(&in.h.Token, &raw, &in.h.Balance, &in.h.Pool, &height, &block, &in.h.PriceWad); err != nil {
			return out, err
		}
		if in.h.Pool != "" {
			decimals := LaunchTokenDecimals
			in.h.Decimals = &decimals
		}
		if raw != nil {
			if err = json.Unmarshal(raw, &in.p); err != nil {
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
		inputs = append(inputs, in)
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
	positions := make([]Position, 0, len(inputs))
	for _, in := range inputs {
		p, e := in.h.Apply(in.p, wallet, w)
		if e != nil {
			return out, e
		}
		positions = append(positions, p)
	}
	identity := make([]Position, len(positions))
	copy(identity, positions)
	for i := range identity {
		identity[i].SourceWatermark.ObservedAt = ""
		if m := identity[i].MarkPrice; m != nil && m.Source.Kind == "external_display" {
			price := *m
			price.Source.ObservedAt = ""
			identity[i].MarkPrice = &price
		}
	}
	raw, err := json.Marshal(identity)
	if err != nil {
		return out, err
	}
	id := uuid.NewSHA1(uuid.NameSpaceOID, raw).String()
	// The page cursor binds prices and balances too. Keep the persisted id for owner exports.
	if summary.SnapshotID == "" {
		summary.SnapshotID = id
	}
	summary, err = AggregateDisplay(wallet, summary.SnapshotID, w, positions)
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

package engine

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/core/trading-charts/internal/mark"
	"github.com/Sidiora-Technologies/KindleLaunch/core/trading-charts/internal/store"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/accounting"
)

// RepricePool reuses fenced promotion, including canonical stream corrections.
// The inbox already contains the fills, so no fill inserts or per-fill locks
// are necessary. Promotion rejects a concurrent advance of the series clock.
func RepricePool(ctx context.Context, st *store.ExactStore, pool, id string) (int, error) {
	var revision uint64
	var checkpoint SeriesCheckpoint
	if err := st.Pool.QueryRow(ctx, `SELECT revision,watermark_height,watermark_timestamp,has_gaps FROM `+st.Schema+`.chart_series_clock WHERE chain_id='125' AND pool=$1`, pool).Scan(&revision, &checkpoint.Height, &checkpoint.Timestamp, &checkpoint.HasGaps); err != nil {
		return 0, err
	}
	rows, err := st.Pool.Query(ctx, `SELECT i.fill,encode(i.digest,'hex'),`+mark.Columns+` FROM `+st.Schema+`.chart_inbox i JOIN `+mark.Tables+` ON c.pool=i.pool AND c.token=i.fill->'token'->>'address' AND r.chain_id=125 AND r.transaction_hash=i.tx_hash AND r.log_index=i.log_index AND r.height=(i.fill->'position'->>'height')::bigint AND r.transaction_index=(i.fill->'position'->>'transactionIndex')::bigint WHERE i.chain_id='125' AND i.pool=$1 ORDER BY r.height,r.transaction_index,r.log_index`, pool)
	if err != nil {
		return 0, err
	}
	defer rows.Close()
	points := map[string]mark.Point{}
	var fills []accounting.FillV1
	hash := sha256.New()
	for rows.Next() {
		var raw []byte
		var digest string
		var e mark.Evidence
		if err = rows.Scan(append([]any{&raw, &digest}, e.Dest()...)...); err != nil {
			return 0, err
		}
		f, err := accounting.DecodeFillV1(raw)
		if err != nil {
			return 0, err
		}
		actual, err := accounting.FillDigest(f)
		if err != nil || string(actual) != digest || f.PoolAddress != pool {
			return 0, store.ErrIntegrity
		}
		pt, err := e.Point(f)
		if err != nil {
			return 0, err
		}
		hash.Write([]byte(accounting.HashTuple(digest, pt.Wad, pt.Supply)))
		points[f.SourceFillID] = pt
		fills = append(fills, f)
	}
	if err = rows.Err(); err != nil {
		return 0, err
	}
	var count int
	if err = st.Pool.QueryRow(ctx, `SELECT count(*) FROM `+st.Schema+`.chart_inbox WHERE chain_id='125' AND pool=$1`, pool).Scan(&count); err != nil {
		return 0, err
	}
	if count == 0 || count != len(points) || count != len(fills) {
		return 0, store.ErrIntegrity
	}
	end := int64(253402300799)
	projection, err := projectMarks(fills, 0, end, checkpoint, time.Now(), points, QualifiedCandle{})
	if err != nil {
		return 0, err
	}
	// The old prices are intentionally different. Check every execution measure
	// independently against persisted rows before accepting the new digest.
	rows, err = st.Pool.Query(ctx, `SELECT snapshot FROM `+st.Schema+`.chart_exact WHERE chain_id='125' AND pool=$1 ORDER BY interval,start`, pool)
	if err != nil {
		return 0, err
	}
	defer rows.Close()
	n := 0
	for rows.Next() {
		var raw []byte
		if err = rows.Scan(&raw); err != nil {
			return 0, err
		}
		var old QualifiedCandle
		if json.Unmarshal(raw, &old) != nil || n >= len(projection.Bars) {
			return 0, store.ErrIntegrity
		}
		b := projection.Bars[n]
		if old.Interval != b.Interval || old.Start != b.Start || old.Trades != b.Trades || old.VolumeUsdlRaw != b.VolumeUsdlRaw || old.VolumeTokenRaw != b.VolumeTokenRaw || old.BuyVolumeUsdlRaw != b.BuyVolumeUsdlRaw || old.SellVolumeUsdlRaw != b.SellVolumeUsdlRaw || old.UniqueTraders != b.UniqueTraders || old.UnknownActorTradeCount != b.UnknownActorTradeCount || old.FirstPosition != b.FirstPosition || old.LastPosition != b.LastPosition {
			return 0, store.ErrIntegrity
		}
		n++
	}
	if err = rows.Err(); err != nil {
		return 0, err
	}
	if n != len(projection.Bars) {
		return 0, store.ErrIntegrity
	}
	if err = st.StageRebuild(ctx, id, pool, 0, end, hex.EncodeToString(hash.Sum(nil)), projection.Digest, projection.Digest, revision, projection.Candles, projection.Traders, nil); err != nil {
		return 0, err
	}
	_, err = st.PromoteRebuild(ctx, id)
	return count, err
}

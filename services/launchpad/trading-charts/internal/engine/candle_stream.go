package engine

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"strconv"
	"sync"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/core/trading-charts/internal/store"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/accounting"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/delivery"
	interfaces "github.com/Sidiora-Technologies/KindleLaunch/shared/interfaces/v2"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

type CanonicalSeriesCandle struct {
	interfaces.Candle
	AlgorithmVersion       string `json:"algorithmVersion"`
	SourceWatermarkHeight  string `json:"sourceWatermarkHeight"`
	IntervalEnd            string `json:"intervalEnd"`
	CompletenessStatus     string `json:"completenessStatus"`
	Provenance             string `json:"provenance"`
	DisplayRevision        string `json:"displayRevision"`
	CorrectionReason       string `json:"correctionReason,omitempty"`
	UnknownActorTradeCount string `json:"unknownActorTradeCount"`
	ActorSemantics         string `json:"actorSemantics"`
}

func sourceTimestamp(seconds int64) (string, error) {
	if seconds < 0 {
		return "", ErrInvalidFill
	}
	stamp := time.Unix(seconds, 0).UTC()
	if stamp.Year() < 1 || stamp.Year() > 9999 {
		return "", ErrInvalidFill
	}
	return stamp.Format("2006-01-02T15:04:05.000Z"), nil
}
func canonicalPosition(p accounting.SourcePosition) interfaces.ChainPosition {
	return interfaces.ChainPosition{BlockHash: p.BlockHash, ChainId: p.ChainID, Height: interfaces.UInt256(p.Height), TransactionHash: p.TransactionHash, TransactionIndex: interfaces.UInt256(p.TransactionIndex), LogIndex: interfaces.UInt256(p.LogIndex)}
}
func canonicalAsset(a accounting.Asset) interfaces.AssetRef {
	chain := "125"
	address := a.Address
	decimals := interfaces.SafeInteger(a.Decimals)
	return interfaces.AssetRef{Kind: "erc20", ChainId: &chain, Address: &address, Decimals: &decimals}
}
func canonicalPrice(price Rational, source QualifiedPriceSource, bar SeriesCandle, fill accounting.FillV1) (interfaces.Price, error) {
	folded, err := QualifiedFill(fill)
	if err != nil {
		return interfaces.Price{}, ErrInvalidFill
	}
	return mapPrice(price, source, bar, fill, folded)
}

// Qualification depends only on the inbox fill. Reference, asset, mark
// and price checks still apply to each individual OHLC use of that fill.
func mapPrice(price Rational, source QualifiedPriceSource, bar SeriesCandle, fill accounting.FillV1, folded Fill) (interfaces.Price, error) {
	expected := qualifiedSource(fill)
	expected.Mark = source.Mark
	if (source.Mark == nil) != (bar.algorithm() == LegacySeriesAlgorithm) || expected != source || fill.PoolAddress != bar.PoolAddress || fill.Token != bar.Token || fill.Settlement != bar.Settlement {
		return interfaces.Price{}, ErrInvalidFill
	}
	kind, basis, receipt := "gross_execution", "paid_input", fill.Provenance.ReceiptSHA256
	if source.Mark == nil {
		actual, err := folded.Price()
		if err != nil {
			return interfaces.Price{}, err
		}
		cmp, err := actual.Compare(price)
		if err != nil || cmp != 0 {
			return interfaces.Price{}, ErrInvalidFill
		}
	} else {
		actual, err := source.Mark.Price()
		if err != nil || price.Numerator != actual.Num().String() || price.Denominator != actual.Denom().String() {
			return interfaces.Price{}, ErrInvalidFill
		}
		kind, basis, receipt = "post_swap_spot", "effective_reserves", source.Mark.Reference(receipt)
	}
	observed, err := sourceTimestamp(folded.BlockTimestamp)
	if err != nil {
		return interfaces.Price{}, err
	}
	position := canonicalPosition(source.Position)
	identity := source.SourceFillID
	return interfaces.Price{Numerator: interfaces.PriceComponent(price.Numerator), Denominator: interfaces.PositivePriceComponent(price.Denominator), BaseAsset: canonicalAsset(bar.Token), QuoteAsset: canonicalAsset(bar.Settlement), Source: interfaces.PriceSource{Kind: kind, AmountBasis: basis, SourceEventId: &identity, Position: &position, ObservedAt: observed, SourceReference: &receipt}}, nil
}
func CanonicalCandle(bar SeriesCandle, sources map[string]accounting.FillV1) (CanonicalSeriesCandle, error) {
	mapped, _, err := canonicalCandle(bar, func(price Rational, ref QualifiedPriceSource) (interfaces.Price, error) {
		fill, ok := sources[ref.SourceFillID]
		if !ok {
			return interfaces.Price{}, ErrInvalidFill
		}
		return canonicalPrice(price, ref, bar, fill)
	})
	return mapped, err
}

// Return the exact bytes that passed the schema check for the stream append.
func canonicalCandle(bar SeriesCandle, priceFor func(Rational, QualifiedPriceSource) (interfaces.Price, error)) (CanonicalSeriesCandle, []byte, error) {
	var out CanonicalSeriesCandle
	if bar.AlgorithmVersion != bar.algorithm() || bar.Synthetic || bar.Provenance != provenanceActualTrade || bar.Trades == 0 || bar.Revision == 0 || bar.DisplayRevision == 0 || bar.ActorSemantics != canonicalActorSemantics || !equalOrder(bar.first(), bar.FirstPosition) || !equalOrder(bar.CloseSource.Position, bar.LastPosition) {
		return out, nil, ErrInvalidFill
	}
	duration, err := IntervalSeconds(bar.Interval)
	if err != nil || bar.IntervalEnd != bar.Start+duration {
		return out, nil, ErrInvalidFill
	}
	start, err := sourceTimestamp(bar.Start)
	if err != nil {
		return out, nil, err
	}
	end, err := sourceTimestamp(bar.IntervalEnd)
	if err != nil {
		return out, nil, err
	}
	switch bar.CompletenessStatus {
	case "live_interval", "interval_elapsed", "backfill_incomplete", statusCompleteThroughWatermark:
	default:
		return out, nil, ErrInvalidFill
	}
	coverage := "partial"
	if bar.CompletenessStatus == statusCompleteThroughWatermark {
		coverage = "complete"
	}
	prices := []Rational{bar.Open, bar.High, bar.Low, bar.Close}
	refs := []QualifiedPriceSource{bar.OpenSource, bar.HighSource, bar.LowSource, bar.CloseSource}
	mapped := make([]interfaces.Price, 4)
	for i, ref := range refs {
		mapped[i], err = priceFor(prices[i], ref)
		if err != nil {
			return out, nil, err
		}
	}
	unique := interfaces.UInt256(strconv.FormatUint(bar.UniqueTraders, 10))
	revision := strconv.FormatUint(bar.Revision, 10)
	raw, err := json.Marshal(bar)
	if err != nil {
		return out, nil, err
	}
	hash := sha256.Sum256(raw)
	hash[6] = (hash[6] & 0x0f) | 0x50
	hash[8] = (hash[8] & 0x3f) | 0x80
	snapshot := fmt.Sprintf("%x-%x-%x-%x-%x", hash[:4], hash[4:6], hash[6:8], hash[8:10], hash[10:16])
	out = CanonicalSeriesCandle{Candle: interfaces.Candle{PoolAddress: bar.PoolAddress, Interval: bar.Interval, Start: start, Open: mapped[0], High: mapped[1], Low: mapped[2], Close: mapped[3], VolumeUsdlRaw: interfaces.AggregateUInt(bar.VolumeUsdlRaw), VolumeTokenRaw: interfaces.AggregateUInt(bar.VolumeTokenRaw), BuyVolumeUsdlRaw: interfaces.AggregateUInt(bar.BuyVolumeUsdlRaw), SellVolumeUsdlRaw: interfaces.AggregateUInt(bar.SellVolumeUsdlRaw), Trades: interfaces.PositiveUInt256(strconv.FormatUint(bar.Trades, 10)), Revision: interfaces.PositiveUInt256(revision), Coverage: coverage, FirstPosition: canonicalPosition(bar.first()), LastPosition: canonicalPosition(bar.CloseSource.Position), SeriesModelVersion: bar.AlgorithmVersion, SnapshotId: snapshot, UniqueTraderCount: &unique}, AlgorithmVersion: bar.AlgorithmVersion, SourceWatermarkHeight: strconv.FormatUint(bar.SourceWatermarkHeight, 10), IntervalEnd: end, CompletenessStatus: bar.CompletenessStatus, Provenance: bar.Provenance, DisplayRevision: strconv.FormatUint(bar.DisplayRevision, 10), CorrectionReason: bar.CorrectionReason, UnknownActorTradeCount: strconv.FormatUint(bar.UnknownActorTradeCount, 10), ActorSemantics: bar.ActorSemantics}
	payload, err := json.Marshal(out)
	if err != nil {
		return out, nil, err
	}
	if interfaces.ValidateJSON("Candle", payload) != nil {
		return out, nil, ErrInvalidFill
	}
	return out, payload, nil
}

// FillTx shares the exact completeness row checked against the node with
// all stream events of this effect. Never reuse it across delivery retries.
type FillTx struct {
	pgx.Tx
	stream   string
	height   int64
	hash     string
	observed time.Time
}

// CompleteBlock also serves historical checkpoints and callers without a
// preflight check. Missing or partially decoded rows must fail the fill.
func CompleteBlock(ctx context.Context, tx pgx.Tx, stream string, height int64) (string, time.Time, error) {
	t, ok := tx.(*FillTx)
	if ok && t.stream == stream && t.height == height && !t.observed.IsZero() {
		return t.hash, t.observed, nil
	}
	var now time.Time
	var hash string
	err := tx.QueryRow(ctx, `SELECT clock_timestamp(),block_hash FROM indexer.indexer_block_completeness_v1 WHERE chain_id=125 AND stream_id=$1 AND height=$2 AND fetch_complete AND required_decode_complete`, stream, height).Scan(&now, &hash)
	if err == nil && ok {
		t.stream, t.height, t.hash, t.observed = stream, height, hash, now
	}
	return hash, now, err
}

type pendingCandle struct {
	SeriesCandle
	snapshot []byte
}

// StreamWriter validates the full event and calls Exec for its append.
// Queue that Exec immediately after the source writes so PostgreSQL sees
// the same sequence. SendBatch.Close below reports any deferred SQL error.
type candleBatch struct {
	pgx.Tx
	writes pgx.Batch
}

func (b *candleBatch) Exec(_ context.Context, sql string, args ...any) (pgconn.CommandTag, error) {
	b.writes.Queue(sql, args...)
	return pgconn.CommandTag{}, nil
}

func writeCandles(ctx context.Context, tx pgx.Tx, st *store.ExactStore, source accounting.FillV1, writer *delivery.StreamWriter, position accounting.PartitionPosition, sourceStream string, candles []pendingCandle) error {
	batch := &candleBatch{Tx: tx}
	if writer != nil {
		if err := queueStreams(ctx, batch, st, *writer, candles, source, position, sourceStream); err != nil {
			return err
		}
	} else {
		for _, c := range candles {
			queueSnapshot(&batch.writes, st.Schema, c)
		}
	}
	if candles[0].DisplayRevision != 0 {
		starts := make([]int64, len(candles)-1)
		for i, c := range candles[1:] {
			starts[i] = c.Start
		}
		batch.writes.Queue(`INSERT INTO `+st.Schema+`.chart_rollup_pending
            SELECT '125',$1,span,bucket,$4 FROM unnest($2::text[], $3::bigint[]) WITH ORDINALITY AS x(span,bucket,ord) ORDER BY ord
            ON CONFLICT(chain_id,pool,interval,start) DO UPDATE SET child_revision=GREATEST(chart_rollup_pending.child_revision,EXCLUDED.child_revision)`,
			source.PoolAddress, ExactIntervals[1:], starts, int64(candles[0].DisplayRevision))
	}
	return tx.SendBatch(ctx, &batch.writes).Close()
}

func queueSnapshot(batch *pgx.Batch, q string, c pendingCandle) {
	batch.Queue(`WITH updated AS (
        INSERT INTO `+q+`.chart_exact(chain_id,pool,interval,start,snapshot) VALUES($1,$2,$3,$4,$5)
        ON CONFLICT(chain_id,pool,interval,start) DO UPDATE SET snapshot=EXCLUDED.snapshot
        RETURNING chain_id,pool,interval,start,snapshot
    ) INSERT INTO `+q+`.chart_outbox(chain_id,pool,interval,start,revision,payload)
        SELECT chain_id,pool,interval,start,$6,snapshot FROM updated`,
		"125", c.PoolAddress, c.Interval, c.Start, c.snapshot, strconv.FormatUint(c.Revision, 10))
}

type candleSource struct {
	fill   accounting.FillV1
	folded Fill
}

// Read each distinct OHLC reference once. Keep the full inbox key, even
// if two snapshots claim the same source ID with different provenance.
func candleSources(ctx context.Context, tx pgx.Tx, q string, pool string, candles []pendingCandle) (map[string]candleSource, error) {
	type key struct{ emitter, epoch, hash, index string }
	seen := make(map[key]string)
	var emitters, epochs, hashes, indices []string
	for _, bar := range candles {
		if bar.PoolAddress != pool {
			return nil, ErrInvalidFill
		}
		for _, ref := range []QualifiedPriceSource{bar.OpenSource, bar.HighSource, bar.LowSource, bar.CloseSource} {
			k := key{ref.ActualEmitter, ref.Provenance.EmitterCodeEpoch, ref.Position.TransactionHash, ref.Position.LogIndex}
			if id, ok := seen[k]; ok {
				if id != ref.SourceFillID {
					return nil, ErrInvalidFill
				}
				continue
			}
			seen[k] = ref.SourceFillID
			emitters = append(emitters, k.emitter)
			epochs = append(epochs, k.epoch)
			hashes = append(hashes, k.hash)
			indices = append(indices, k.index)
		}
	}
	rows, err := tx.Query(ctx, `SELECT r.ord, i.fill FROM unnest($2::text[],$3::text[],$4::text[],$5::text[]) WITH ORDINALITY AS r(emitter,epoch,hash,idx,ord)
        JOIN `+q+`.chart_inbox i ON i.chain_id='125' AND i.pool=$1 AND i.emitter=r.emitter AND i.code_epoch=r.epoch AND i.tx_hash=r.hash AND i.log_index=r.idx::numeric`, pool, emitters, epochs, hashes, indices)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	sources := make(map[string]candleSource, len(seen))
	for rows.Next() {
		var raw []byte
		var ord int
		if err := rows.Scan(&ord, &raw); err != nil {
			return nil, err
		}
		fill, err := accounting.DecodeFillV1(raw)
		if err != nil {
			return nil, err
		}
		i := ord - 1
		if seen[key{emitters[i], epochs[i], hashes[i], indices[i]}] != fill.SourceFillID {
			return nil, ErrInvalidFill
		}
		folded, err := QualifiedFill(fill)
		if err != nil {
			return nil, err
		}
		sources[fill.SourceFillID] = candleSource{fill: fill, folded: folded}
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if len(sources) != len(seen) {
		return nil, pgx.ErrNoRows
	}
	return sources, nil
}

func queueStreams(ctx context.Context, batch *candleBatch, st *store.ExactStore, writer delivery.StreamWriter, candles []pendingCandle, source accounting.FillV1, position accounting.PartitionPosition, sourceStream string) error {
	tx := batch.Tx
	if st == nil || tx == nil || writer.Schema != "api_stream" || sourceStream == "" || accounting.ValidatePartitionPosition(position) != nil || position.PartitionKind != "market" || position.PartitionKey != "125:"+source.PoolAddress || position.SourceEventID != source.SourceFillID {
		return ErrInvalidFill
	}
	digest, err := accounting.FillDigest(source)
	if err != nil {
		return err
	}
	if _, err = accounting.NewMarketPublication(source, []accounting.PartitionPosition{position}); err != nil {
		return err
	}
	sequence, err := strconv.ParseInt(position.Sequence, 10, 64)
	if err != nil || sequence < 1 {
		return ErrInvalidFill
	}
	sources, err := candleSources(ctx, tx, st.Schema, source.PoolAddress, candles)
	if err != nil {
		return err
	}
	bar := candles[0]
	var now time.Time
	var blockHash string
	if bar.SourceWatermarkHeight > 0 {
		blockHash, now, err = CompleteBlock(ctx, tx, sourceStream, int64(bar.SourceWatermarkHeight))
	} else {
		err = tx.QueryRow(ctx, `SELECT clock_timestamp()`).Scan(&now)
	}
	if err != nil {
		return err
	}
	occurred := now.UTC().Format("2006-01-02T15:04:05.000Z")
	var watermark *interfaces.Watermark
	if bar.SourceWatermarkHeight > 0 {
		observed, err := sourceTimestamp(bar.SourceWatermarkTimestamp)
		if err != nil {
			return err
		}
		watermark = &interfaces.Watermark{ChainId: "125", Height: interfaces.UInt256(strconv.FormatUint(bar.SourceWatermarkHeight, 10)), BlockHash: blockHash, ProjectionRevision: interfaces.PositiveUInt256(strconv.FormatUint(bar.DisplayRevision, 10)), ObservedAt: observed, Integrity: "healthy"}
	}
	watermarkWire, err := json.Marshal(watermark)
	if err != nil {
		return err
	}

	// Only the CPU work runs concurrently. Each validator gets its own
	// queue and never accesses the connection. Join in interval order,
	// including when reporting a validation failure.
	prepare := func(out *candleBatch, bar pendingCandle) error {
		_, payload, err := canonicalCandle(bar.SeriesCandle, func(price Rational, ref QualifiedPriceSource) (interfaces.Price, error) {
			src, ok := sources[ref.SourceFillID]
			if !ok {
				return interfaces.Price{}, ErrInvalidFill
			}
			return mapPrice(price, ref, bar.SeriesCandle, src.fill, src.folded)
		})
		if err != nil {
			return err
		}
		revision := strconv.FormatUint(bar.Revision, 10)
		start := strconv.FormatInt(bar.Start, 10)
		identity := "candle:" + accounting.HashTuple(bar.AlgorithmVersion, bar.PoolAddress, bar.Interval, start, revision, position.ProjectionVersion, position.Sequence, string(digest))

		queueSnapshot(&out.writes, st.Schema, bar)
		out.writes.Queue(`INSERT INTO `+st.Schema+`.chart_stream_sources(chain_id,pool,interval,start,revision,event_id,snapshot,payload,watermark,occurred_at,projection_version,source_sequence,source_fill_id,source_fact_digest) VALUES('125',$1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`, bar.PoolAddress, bar.Interval, bar.Start, revision, identity, bar.snapshot, payload, watermarkWire, occurred, position.ProjectionVersion, sequence, source.SourceFillID, string(digest))
		if err := writer.AppendTx(ctx, out, delivery.StreamUpdate{EventID: identity, Topic: "market.candles." + bar.PoolAddress + "." + bar.Interval, Revision: revision, OccurredAt: occurred, Watermark: watermarkWire, Payload: payload, Source: delivery.StreamSourceProof{Kind: "candle_commit", Pool: bar.PoolAddress, ProjectionVersion: position.ProjectionVersion, Sequence: position.Sequence, SourceFillID: source.SourceFillID, SourceFactDigest: string(digest), Interval: bar.Interval, BucketStart: start}}); err != nil {
			return err
		}
		return nil
	}
	var wg sync.WaitGroup
	prepared := make([]candleBatch, len(candles))
	errs := make([]error, len(candles))
	// Keep the caller busy instead of parking it behind seven runnable
	// validators. Each lane owns disjoint slots and never touches the tx.
	lane := func(first int) {
		for i := first; i < len(candles); i += 2 {
			errs[i] = prepare(&prepared[i], candles[i])
		}
	}
	if len(candles) > 1 {
		wg.Go(func() { lane(1) })
	}
	lane(0)
	wg.Wait()
	for i, err := range errs {
		if err != nil {
			return err
		}
		batch.writes.QueuedQueries = append(batch.writes.QueuedQueries, prepared[i].writes.QueuedQueries...)
	}
	return nil
}

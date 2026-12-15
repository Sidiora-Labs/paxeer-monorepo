package store

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"math/big"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/core/trading-charts/candlewire"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/accounting"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/accounting/sourcebootstrap"
	interfaces "github.com/Sidiora-Technologies/KindleLaunch/shared/interfaces/v2"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

const MaxCanonicalCandles = 2000
const MaxCanonicalTrades = 100
const maxAccountingPageBytes = 256 << 10

var ErrAccountingUntraded = errors.New("pool has no market position")
var ErrAccountingNotReady = errors.New("accounting snapshot not coherent")
var accountingSchema = regexp.MustCompile(`^[a-z][a-z0-9_]{0,62}$`)
var accountingToken = regexp.MustCompile(`^[a-zA-Z0-9_-]{1,128}$`)
var accountingDigest = regexp.MustCompile(`^[0-9a-f]{64}$`)

// maxVerifiedCheckpoints bounds the in-process set of offsets checkpoints
// already re-derived from indexer evidence.
const maxVerifiedCheckpoints = 1 << 16

// AccountingReadConfig binds the read model to the stats and charts delivery
// consumers. The per-pool source bootstrap checkpoint each consumer stores in
// delivery_partition_offsets.checkpoint_digest is re-derived from the indexer
// evidence (shared/accounting/sourcebootstrap, the producers' own definition),
// so SourceStream and SourcePartitionSchema must equal the consumers' values.
type AccountingReadConfig struct {
	ChartsSchema, StatsSchema, ChartsDeliverySchema, StatsDeliverySchema string
	StreamSchema                                                         string
	ProjectionVersion, ProjectionGeneration                              string
	ChartsConsumerID, StatsConsumerID                                    string
	SourceStream, SourcePartitionSchema                                  string
}
type AccountingReadModel struct {
	pool     *pgxpool.Pool
	config   AccountingReadConfig
	mu       sync.Mutex
	verified map[string]bool
}

func NewAccountingReadModel(pool *pgxpool.Pool, c AccountingReadConfig) (*AccountingReadModel, error) {
	if pool == nil {
		return nil, ErrAccountingNotReady
	}
	for _, s := range []string{c.ChartsSchema, c.StatsSchema, c.ChartsDeliverySchema, c.StatsDeliverySchema, c.SourcePartitionSchema} {
		if !accountingSchema.MatchString(s) {
			return nil, ErrAccountingNotReady
		}
	}
	for _, value := range []string{c.ProjectionGeneration, c.ChartsConsumerID, c.StatsConsumerID} {
		if !accountingToken.MatchString(value) {
			return nil, ErrAccountingNotReady
		}
	}
	if c.StreamSchema != "" && !accountingSchema.MatchString(c.StreamSchema) {
		return nil, ErrAccountingNotReady
	}
	if c.ChartsConsumerID == c.StatsConsumerID || c.ProjectionVersion == "" || len(c.ProjectionVersion) > 64 || c.SourceStream == "" || len(c.SourceStream) > 128 {
		return nil, ErrAccountingNotReady
	}
	return &AccountingReadModel{pool: pool, config: c, verified: map[string]bool{}}, nil
}

type AccountingPageRequest struct {
	Pool, Interval, Side string
	From, To             int64
	Limit                int
	AfterStart           *int64
	AfterSequence        *int64
	ExpectedSnapshot     string
	SnapshotSequence     *int64
	CursorExpires        int64
	SnapshotObservedAt   string
	AfterOrder           *accounting.SourcePosition
	AfterEventID         string
}
type AccountingPage struct {
	Items                                    []json.RawMessage
	SnapshotID, SeriesModelVersion, Revision string
	Watermark                                json.RawMessage
	GeneratedAt                              string
	NextStart                                *int64
	NextSequence                             *int64
	NextOrder                                *accounting.SourcePosition
	NextEventID                              string
}
type accountingVector struct {
	checkpoint    string
	position      accounting.PartitionPosition
	sequence      int64
	statsSequence int64
}

// expectedCheckpoint re-derives, from the indexer evidence visible in tx, the
// source bootstrap checkpoint the charts or stats consumer wrote for pool.
func (s *AccountingReadModel) expectedCheckpoint(ctx context.Context, tx pgx.Tx, charts bool, pool string) (string, error) {
	var digest accounting.Digest
	if charts {
		e, err := sourcebootstrap.LoadCharts(ctx, tx, s.config.SourcePartitionSchema, s.config.SourceStream, s.config.ProjectionVersion, pool)
		if err != nil {
			return "", err
		}
		digest = e.Checkpoint()
	} else {
		e, err := sourcebootstrap.LoadStats(ctx, tx, s.config.SourcePartitionSchema, s.config.SourceStream, s.config.ProjectionVersion, pool)
		if err != nil {
			return "", err
		}
		digest = e.Checkpoint()
	}
	return string(digest), nil
}

// verifyCheckpoint admits the offsets row's checkpoint only when it equals the
// digest re-derived from the indexer evidence. A row's checkpoint is immutable
// (delivery.PartitionStore.BootstrapTx), so a verified (consumer, pool,
// checkpoint) binding is remembered and later reads skip the evidence queries.
func (s *AccountingReadModel) verifyCheckpoint(ctx context.Context, tx pgx.Tx, charts bool, consumer, deliverySchema, pool, stored string) error {
	key := deliverySchema + "\x00" + consumer + "\x00" + s.config.ProjectionGeneration + "\x00" + pool + "\x00" + stored
	s.mu.Lock()
	known := s.verified[key]
	s.mu.Unlock()
	if known {
		return nil
	}
	expected, err := s.expectedCheckpoint(ctx, tx, charts, pool)
	if errors.Is(err, sourcebootstrap.ErrUnavailable) || errors.Is(err, sourcebootstrap.ErrIntegrity) {
		return ErrDataIntegrity
	}
	if err != nil {
		return err
	}
	if expected != stored {
		return ErrDataIntegrity
	}
	s.mu.Lock()
	if len(s.verified) >= maxVerifiedCheckpoints {
		clear(s.verified)
	}
	s.verified[key] = true
	s.mu.Unlock()
	return nil
}

func (s *AccountingReadModel) vector(ctx context.Context, tx pgx.Tx, pool, consumer string, charts bool, deliverySchema string, pinned *int64) (accountingVector, error) {
	v := accountingVector{}
	var raw []byte
	q := pgx.Identifier{deliverySchema}.Sanitize()
	err := tx.QueryRow(ctx, `SELECT o.checkpoint_digest,c.sequence,c.position FROM `+q+`.delivery_partition_offsets_v1 o JOIN `+q+`.delivery_partition_commits_v1 c USING(consumer_id,projection_generation,partition_kind,partition_key) WHERE o.consumer_id=$1 AND o.projection_generation=$2 AND o.partition_kind='market' AND o.partition_key=$3 AND c.sequence=COALESCE($4::bigint,o.next_sequence-1) AND c.sequence<o.next_sequence AND ($4::bigint IS NOT NULL OR c.effect_identity=o.previous_effect_identity)`, consumer, s.config.ProjectionGeneration, "125:"+pool, pinned).Scan(&v.checkpoint, &v.sequence, &raw)
	if errors.Is(err, pgx.ErrNoRows) {
		return v, ErrAccountingNotReady
	}
	if err != nil {
		return v, err
	}
	if len(raw) > accounting.MaxWireBytes || json.Unmarshal(raw, &v.position) != nil || accounting.ValidatePartitionPosition(v.position) != nil || v.position.Sequence != strconv.FormatInt(v.sequence, 10) || v.position.ProjectionVersion != s.config.ProjectionVersion || v.position.PartitionKind != "market" || v.position.PartitionKey != "125:"+pool {
		return v, ErrDataIntegrity
	}
	if err = s.verifyCheckpoint(ctx, tx, charts, consumer, deliverySchema, pool, v.checkpoint); err != nil {
		return v, err
	}
	var quarantined bool
	err = tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM `+q+`.delivery_ordered_quarantine_v1 WHERE consumer_id=$1 AND projection_generation=$2 AND $3=ANY(affected_pools))`, consumer, s.config.ProjectionGeneration, pool).Scan(&quarantined)
	if err != nil {
		return v, err
	}
	if quarantined {
		return v, ErrDataIntegrity
	}
	return v, nil
}
func (s *AccountingReadModel) head(ctx context.Context, tx pgx.Tx, pool, consumer string, charts bool, deliverySchema string) (int64, error) {
	q := pgx.Identifier{deliverySchema}.Sanitize()
	var checkpoint *string
	var next, sequence *int64
	var raw []byte
	var quarantined bool
	err := tx.QueryRow(ctx, `SELECT o.checkpoint_digest,o.next_sequence,c.sequence,c.position,EXISTS(SELECT 1 FROM `+q+`.delivery_ordered_quarantine_v1 WHERE consumer_id=$1 AND projection_generation=$2 AND $3=ANY(affected_pools)) FROM (SELECT 1) seed LEFT JOIN `+q+`.delivery_partition_offsets_v1 o ON o.consumer_id=$1 AND o.projection_generation=$2 AND o.partition_kind='market' AND o.partition_key=$4 LEFT JOIN `+q+`.delivery_partition_commits_v1 c ON c.consumer_id=o.consumer_id AND c.projection_generation=o.projection_generation AND c.partition_kind=o.partition_kind AND c.partition_key=o.partition_key AND c.sequence=o.next_sequence-1 AND c.effect_identity=o.previous_effect_identity`, consumer, s.config.ProjectionGeneration, pool, "125:"+pool).Scan(&checkpoint, &next, &sequence, &raw, &quarantined)
	if err != nil {
		return 0, err
	}
	if quarantined {
		return 0, ErrDataIntegrity
	}
	if checkpoint == nil {
		return 0, nil
	}
	if err = s.verifyCheckpoint(ctx, tx, charts, consumer, deliverySchema, pool, *checkpoint); err != nil {
		return 0, err
	}
	if sequence == nil {
		if next == nil || *next != 1 {
			return 0, ErrAccountingNotReady
		}
		return 0, nil
	}
	var position accounting.PartitionPosition
	if len(raw) > accounting.MaxWireBytes || json.Unmarshal(raw, &position) != nil || accounting.ValidatePartitionPosition(position) != nil || position.Sequence != strconv.FormatInt(*sequence, 10) || position.ProjectionVersion != s.config.ProjectionVersion || position.PartitionKind != "market" || position.PartitionKey != "125:"+pool {
		return 0, ErrDataIntegrity
	}
	return *sequence, nil
}
func (s *AccountingReadModel) untradedPage(ctx context.Context, tx pgx.Tx, pool string) (AccountingPage, error) {
	out := AccountingPage{Items: []json.RawMessage{}, SeriesModelVersion: s.config.ProjectionVersion}
	if _, err := sourcebootstrap.CanonicalCreation(ctx, tx, s.config.SourceStream, pool); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return out, ErrAccountingNotReady
		}
		return out, err
	}
	var observed time.Time
	if err := tx.QueryRow(ctx, `SELECT transaction_timestamp()`).Scan(&observed); err != nil {
		return out, err
	}
	out.GeneratedAt = observed.UTC().Format("2006-01-02T15:04:05.000Z")
	identity, _ := json.Marshal([]string{"public-accounting-untraded-v2", s.config.ProjectionGeneration, pool})
	out.SnapshotID = uuid.NewSHA1(uuid.NameSpaceOID, identity).String()
	out.Watermark = json.RawMessage(`null`)
	return out, ErrAccountingUntraded
}
func (s *AccountingReadModel) snapshot(ctx context.Context, tx pgx.Tx, r AccountingPageRequest) (AccountingPage, accountingVector, error) {
	out := AccountingPage{Items: []json.RawMessage{}, SeriesModelVersion: s.config.ProjectionVersion}
	integrity := func(check string) error {
		if r.Interval == "" {
			return ErrDataIntegrity
		}
		return &CandleIntegrityError{Check: check}
	}
	initial := r.ExpectedSnapshot == "" && r.SnapshotSequence == nil && r.AfterStart == nil && r.AfterSequence == nil && r.AfterOrder == nil && r.AfterEventID == "" && r.CursorExpires == 0
	sequence := r.SnapshotSequence
	statsHead, err := s.head(ctx, tx, r.Pool, s.config.StatsConsumerID, false, s.config.StatsDeliverySchema)
	if errors.Is(err, ErrDataIntegrity) {
		return out, accountingVector{}, integrity("stats_head")
	}
	if err != nil {
		return out, accountingVector{}, err
	}
	pending := false
	if initial {
		chartsHead, err := s.head(ctx, tx, r.Pool, s.config.ChartsConsumerID, true, s.config.ChartsDeliverySchema)
		if errors.Is(err, ErrDataIntegrity) {
			return out, accountingVector{}, integrity("chart_head")
		}
		if err != nil {
			return out, accountingVector{}, err
		}
		pending = chartsHead == 0
		sequence = &chartsHead
	}
	var v accountingVector
	if !pending {
		v, err = s.vector(ctx, tx, r.Pool, s.config.ChartsConsumerID, true, s.config.ChartsDeliverySchema, sequence)
		if errors.Is(err, ErrDataIntegrity) {
			return out, v, integrity("chart_vector")
		}
		if err != nil {
			return out, v, err
		}
		// Check the overlapping prefix even when only charts has the last trade.
		v.statsSequence = min(v.sequence, statsHead)
		if v.statsSequence > 0 {
			shared := v
			if v.statsSequence < v.sequence {
				shared, err = s.vector(ctx, tx, r.Pool, s.config.ChartsConsumerID, true, s.config.ChartsDeliverySchema, &v.statsSequence)
				if err != nil {
					return out, v, err
				}
			}
			stats, err := s.vector(ctx, tx, r.Pool, s.config.StatsConsumerID, false, s.config.StatsDeliverySchema, &v.statsSequence)
			if errors.Is(err, ErrDataIntegrity) {
				return out, v, integrity("stats_vector")
			}
			if err != nil {
				return out, v, err
			}
			if stats.position != shared.position {
				if !initial {
					return out, v, ErrAccountingNotReady
				}
				return out, v, integrity("projection_position")
			}
			if shared.sequence < v.sequence {
				fills, err := s.sourceFills(ctx, tx, r.Pool, []string{shared.position.SourceEventID}, v, nil)
				if err != nil {
					return out, v, err
				}
				digest, err := accounting.FillDigest(fills[shared.position.SourceEventID])
				if err != nil || digest != shared.position.PayloadDigest {
					return out, v, integrity("shared_digest")
				}
			}
		}
	}
	var frozen bool
	err = tx.QueryRow(ctx, `SELECT frozen FROM `+pgx.Identifier{s.config.ChartsSchema}.Sanitize()+`.chart_pool_fences_v1 WHERE chain_id='125' AND pool=$1`, r.Pool).Scan(&frozen)
	if err != nil && (!pending || !errors.Is(err, pgx.ErrNoRows)) {
		return out, v, err
	}
	if frozen {
		return out, v, integrity("chart_fence")
	}
	err = tx.QueryRow(ctx, `SELECT frozen FROM `+pgx.Identifier{s.config.StatsSchema}.Sanitize()+`.accounting_pool_fences_v1 WHERE pool=$1`, r.Pool).Scan(&frozen)
	if err != nil && (statsHead > 0 || !errors.Is(err, pgx.ErrNoRows)) {
		return out, v, err
	}
	if frozen {
		return out, v, integrity("stats_fence")
	}
	if pending {
		out, err = s.untradedPage(ctx, tx, r.Pool)
		return out, v, err
	}
	fills, err := s.sourceFills(ctx, tx, r.Pool, []string{v.position.SourceEventID}, v, nil)
	if errors.Is(err, ErrDataIntegrity) {
		return out, v, integrity("snapshot_source")
	}
	if err != nil {
		return out, v, err
	}
	latest, ok := fills[v.position.SourceEventID]
	if !ok || latest.Position != v.position.SourceOrder {
		return out, v, integrity("snapshot_source_position")
	}
	digest, err := accounting.FillDigest(latest)
	if err != nil || digest != v.position.PayloadDigest {
		return out, v, integrity("snapshot_source_digest")
	}
	var observed time.Time
	if err = tx.QueryRow(ctx, `SELECT transaction_timestamp()`).Scan(&observed); err != nil {
		return out, v, err
	}
	out.GeneratedAt = observed.UTC().Format("2006-01-02T15:04:05.000Z")
	out.Revision = strconv.FormatInt(v.sequence, 10)
	identity, _ := json.Marshal([]any{"public-chart-snapshot-v2", s.config.ProjectionGeneration, v.checkpoint, v.position})
	out.SnapshotID = uuid.NewSHA1(uuid.NameSpaceOID, identity).String()
	if r.ExpectedSnapshot != "" && r.ExpectedSnapshot != out.SnapshotID {
		return out, v, ErrAccountingNotReady
	}
	watermarkObserved := out.GeneratedAt
	if r.ExpectedSnapshot != "" {
		if _, parseErr := time.Parse("2006-01-02T15:04:05.000Z", r.SnapshotObservedAt); parseErr != nil {
			return out, v, integrity("cursor_observed_at")
		}
		watermarkObserved = r.SnapshotObservedAt
	}
	out.Watermark, err = json.Marshal(map[string]any{"chainId": "125", "height": v.position.SourceOrder.Height, "blockHash": v.position.SourceOrder.BlockHash, "projectionRevision": out.Revision, "observedAt": watermarkObserved, "integrity": literalHealthy})
	if err == nil {
		err = interfaces.ValidateJSON("Watermark", out.Watermark)
	}
	return out, v, err
}
func validateAccountingRequest(r AccountingPageRequest, candles bool) error {
	pool, err := Address(r.Pool)
	if err != nil || pool != r.Pool {
		return ErrDataIntegrity
	}
	max := MaxCanonicalTrades
	if candles {
		max = MaxCanonicalCandles
		if r.From < 0 || r.To <= r.From || r.To > 253402300799999 {
			return ErrDataIntegrity
		}
		switch r.Interval {
		case "1m", "5m", "15m", "1h", "4h", "1d", "1w":
		default:
			return ErrDataIntegrity
		}
	}
	if r.SnapshotSequence != nil && (*r.SnapshotSequence < 1 || r.ExpectedSnapshot == "") {
		return ErrDataIntegrity
	}
	if r.Limit < 1 || r.Limit > max || r.Side != "" && r.Side != literalBuy && r.Side != literalSell {
		return ErrDataIntegrity
	}
	return nil
}

// Use stats for the verified prefix. Only chart-committed positions can
// extend it. Check the digest against both the commit and the fill.
func (s *AccountingReadModel) marketFills(ctx context.Context, tx pgx.Tx, pool string, v accountingVector, ids []string, after *int64, side string, limit int) (pgx.Rows, error) {
	deliverySchema := s.config.ChartsDeliverySchema
	return tx.Query(ctx, `SELECT source_fill_id,source_fact_digest,fill,sequence FROM (
 SELECT source_fill_id,source_fact_digest,fill,sequence FROM `+pgx.Identifier{s.config.StatsSchema}.Sanitize()+`.accounting_market_commits_v1 WHERE pool=$1 AND projection_version=$2 AND sequence<=$3 UNION ALL
 SELECT f.payload->>'sourceFillId',f.payload->>'sourceFactDigest',f.payload->'fill',c.sequence
 FROM `+pgx.Identifier{deliverySchema}.Sanitize()+`.delivery_partition_commits_v1 c
 CROSS JOIN LATERAL (SELECT convert_from(c.position,'UTF8')::jsonb AS pos) p
 JOIN `+pgx.Identifier{s.config.SourcePartitionSchema}.Sanitize()+`.indexer_accounting_publications_v1 f ON f.payload->>'sourceFillId'=p.pos->>'sourceEventId'
 WHERE c.consumer_id=$4 AND c.projection_generation=$5 AND c.partition_kind='market' AND c.partition_key='125:'||$1
 AND c.sequence>$3 AND c.sequence<=$6 AND f.payload->>'facet'='market' AND f.payload->'positions'->0=p.pos
 AND p.pos->>'projectionVersion'=$2 AND p.pos->>'sequence'=c.sequence::text
 AND p.pos->>'payloadDigest'=f.payload->>'sourceFactDigest' AND p.pos->'sourceOrder'=f.payload->'fill'->'position'
 ) market WHERE ($7::text[] IS NULL OR source_fill_id=ANY($7))
 AND ($8::bigint IS NULL OR sequence<$8) AND ($9='' OR fill->>'side'=$9)
 ORDER BY sequence DESC LIMIT $10`, pool, s.config.ProjectionVersion, v.statsSequence, s.config.ChartsConsumerID, s.config.ProjectionGeneration, v.sequence, ids, after, side, limit)
}

func (s *AccountingReadModel) sourceFills(ctx context.Context, tx pgx.Tx, pool string, ids []string, vector accountingVector, starts map[string]int64) (map[string]accounting.FillV1, error) {
	invalid := func(check, id string) error {
		if start, ok := starts[id]; ok {
			return candleError(check, start)
		}
		return ErrDataIntegrity
	}
	result := map[string]accounting.FillV1{}
	if len(ids) == 0 {
		return result, nil
	}
	if len(ids) > MaxCanonicalCandles*4 {
		return nil, ErrDataIntegrity
	}
	rows, err := s.marketFills(ctx, tx, pool, vector, ids, nil, "", len(ids))
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	for rows.Next() {
		var id, digest string
		var raw []byte
		if err = rows.Scan(&id, &digest, &raw, nil); err != nil {
			return nil, err
		}
		if len(raw) > maxAccountingPageBytes {
			return nil, invalid("source_size", id)
		}
		f, err := accounting.DecodeFillV1(raw)
		if err != nil || f.SourceFillID != id || f.PoolAddress != pool {
			return nil, invalid("source_identity", id)
		}
		actual, err := accounting.FillDigest(f)
		if err != nil || string(actual) != digest {
			return nil, invalid("source_digest", id)
		}
		result[id] = f
	}
	if err = rows.Err(); err != nil {
		return nil, err
	}
	if len(result) != len(ids) {
		for _, id := range ids {
			if _, ok := result[id]; !ok {
				return nil, invalid("source_missing", id)
			}
		}
		return nil, ErrDataIntegrity
	}
	return result, nil
}

type accountingRational struct {
	Numerator   string `json:"numerator"`
	Denominator string `json:"denominator"`
}
type accountingPriceSource struct {
	SourceFillID  string                    `json:"sourceFillId"`
	Position      accounting.SourcePosition `json:"position"`
	ActualEmitter string                    `json:"actualEmitter"`
	Provenance    accounting.Provenance     `json:"provenance"`
}
type accountingCandle struct {
	raw               json.RawMessage
	PoolAddress       string                `json:"poolAddress"`
	Interval          string                `json:"interval"`
	Start             int64                 `json:"start"`
	Open              accountingRational    `json:"open"`
	High              accountingRational    `json:"high"`
	Low               accountingRational    `json:"low"`
	Close             accountingRational    `json:"close"`
	VolumeUSDLRaw     string                `json:"volumeUsdlRaw"`
	VolumeTokenRaw    string                `json:"volumeTokenRaw"`
	BuyVolumeUSDLRaw  string                `json:"buyVolumeUsdlRaw"`
	SellVolumeUSDLRaw string                `json:"sellVolumeUsdlRaw"`
	Trades            uint64                `json:"trades"`
	Revision          uint64                `json:"revision"`
	Token             accounting.Asset      `json:"token"`
	Settlement        accounting.Asset      `json:"settlement"`
	OpenSource        accountingPriceSource `json:"openSource"`
	HighSource        accountingPriceSource `json:"highSource"`
	LowSource         accountingPriceSource `json:"lowSource"`
	CloseSource       accountingPriceSource `json:"closeSource"`
}

func canonicalPrice(p accountingRational, source accountingPriceSource, f accounting.FillV1) (map[string]any, error) {
	if source.SourceFillID != f.SourceFillID || source.Position != f.Position || source.ActualEmitter != f.ActualEmitter || source.Provenance != f.Provenance {
		return nil, ErrDataIntegrity
	}
	if len(p.Numerator) > 1024 || len(p.Denominator) > 1024 {
		return nil, ErrDataIntegrity
	}
	n, ok := new(big.Int).SetString(p.Numerator, 10)
	if !ok || n.Sign() < 0 {
		return nil, ErrDataIntegrity
	}
	d, ok := new(big.Int).SetString(p.Denominator, 10)
	if !ok || d.Sign() <= 0 || len(p.Denominator) > 1024 {
		return nil, ErrDataIntegrity
	}
	token, _ := accounting.Uint(f.TokenAmountRaw)
	quote, _ := accounting.Uint(f.USDLAmountRaw)
	if token.Sign() == 0 {
		return nil, ErrDataIntegrity
	}
	expected := new(big.Rat).SetFrac(new(big.Int).Mul(quote, new(big.Int).Exp(big.NewInt(10), big.NewInt(int64(f.Token.Decimals)), nil)), new(big.Int).Mul(token, big.NewInt(1000000)))
	if expected.Cmp(new(big.Rat).SetFrac(n, d)) != 0 {
		return nil, ErrDataIntegrity
	}
	timestamp, err := strconv.ParseInt(f.BlockTimestampSeconds, 10, 64)
	if err != nil || timestamp > 253402300799 {
		return nil, ErrDataIntegrity
	}
	asset := func(a accounting.Asset) map[string]any {
		return map[string]any{"kind": "erc20", "chainId": "125", "address": a.Address, "currencyCode": nil, "decimals": a.Decimals}
	}
	return map[string]any{"numerator": p.Numerator, "denominator": p.Denominator, "baseAsset": asset(f.Token), "quoteAsset": asset(f.Settlement), "source": map[string]any{"kind": "gross_execution", "amountBasis": "paid_input", "sourceEventId": f.SourceFillID, "position": f.Position, "providerId": nil, "observedAt": time.Unix(timestamp, 0).UTC().Format("2006-01-02T15:04:05.000Z"), "sourceReference": f.Provenance.ReceiptSHA256}}, nil
}
func (s *AccountingReadModel) Candles(ctx context.Context, r AccountingPageRequest) (AccountingPage, error) {
	ctx, cancel := context.WithTimeout(ctx, 300*time.Millisecond)
	defer cancel()
	if err := validateAccountingRequest(r, true); err != nil {
		return AccountingPage{}, &CandleIntegrityError{Check: "request"}
	}
	tx, err := s.pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
	if err != nil {
		return AccountingPage{}, err
	}
	defer rollbackRead(tx)
	if _, err = tx.Exec(ctx, "SET LOCAL statement_timeout = '150ms'"); err != nil {
		return AccountingPage{}, err
	}
	out, vector, err := s.snapshot(ctx, tx, r)
	// Empty and untraded pages have no stored bar to identify the series.
	out.SeriesModelVersion = candlewire.SeriesModelVersion
	if err != nil {
		return out, err
	}
	after := (r.From + 999) / 1000
	if r.AfterStart != nil {
		if *r.AfterStart*1000 < r.From || *r.AfterStart*1000 >= r.To {
			return out, candleError("cursor_range", *r.AfterStart)
		}
		after = *r.AfterStart
	}
	limit := min(r.Limit, candleCandidates)
	rows, err := tx.Query(ctx, `SELECT start,snapshot FROM `+pgx.Identifier{s.config.ChartsSchema}.Sanitize()+`.chart_exact_v1 WHERE chain_id='125' AND pool=$1 AND interval=$2 AND start>=$3 AND start<$4 ORDER BY start ASC LIMIT $5`, r.Pool, r.Interval, after, (r.To+999)/1000, limit+1)
	if err != nil {
		return out, err
	}
	candles := []accountingCandle{}
	ids := []string{}
	starts := map[string]int64{}
	for rows.Next() {
		var raw []byte
		var start int64
		var c accountingCandle
		if err = rows.Scan(&start, &raw); err != nil {
			rows.Close()
			return out, err
		}
		if len(raw) > maxAccountingPageBytes || json.Unmarshal(raw, &c) != nil {
			rows.Close()
			return AccountingPage{}, candleError("stored_snapshot", start)
		}
		if c.Start != start || c.PoolAddress != r.Pool || c.Interval != r.Interval || c.Trades == 0 || c.Revision == 0 {
			rows.Close()
			return AccountingPage{}, candleError("stored_identity", start)
		}
		c.raw = raw
		candles = append(candles, c)
	}
	rows.Close()
	if err = rows.Err(); err != nil {
		return out, err
	}
	if len(candles) > limit {
		next := candles[limit].Start
		out.NextStart = &next
		candles = candles[:limit]
	}
	for _, c := range candles {
		for _, source := range []accountingPriceSource{c.OpenSource, c.HighSource, c.LowSource, c.CloseSource} {
			if _, ok := starts[source.SourceFillID]; !ok {
				ids = append(ids, source.SourceFillID)
				starts[source.SourceFillID] = c.Start
			}
		}
	}
	fills, err := s.sourceFills(ctx, tx, r.Pool, ids, vector, starts)
	if err != nil {
		return out, err
	}
	// All evidence is now pinned in memory. Release the read transaction
	// before converting and validating the public documents.
	if err = tx.Commit(ctx); err != nil {
		return AccountingPage{}, err
	}
	var budget candleBudget
	for i, c := range candles {
		item, err := candlewire.FromStoredBar(c.raw, fills)
		if err != nil {
			return AccountingPage{}, candleError("canonical_candle", c.Start)
		}
		// History can still be on the previous model during a rolling deploy.
		if len(out.Items) > 0 && item.SeriesModelVersion != out.SeriesModelVersion {
			return AccountingPage{}, candleError("series_model", c.Start)
		}
		out.SeriesModelVersion = item.SeriesModelVersion
		item.SnapshotId = out.SnapshotID
		raw, err := json.Marshal(item)
		if err != nil {
			return out, err
		}
		cursorBytes := 0
		if i+1 < len(candles) || out.NextStart != nil {
			cursorBytes = base64.RawURLEncoding.EncodedLen(SignedCursorBytes)
		}
		fits, err := budget.fits(out, raw, cursorBytes)
		if err != nil {
			return AccountingPage{}, candleError("response_size", c.Start)
		}
		if !fits {
			// The signed cursor seeks inclusively to the first unreturned row.
			next := c.Start
			out.NextStart = &next
			break
		}
		out.Items = append(out.Items, raw)
	}

	return out, nil
}
func (s *AccountingReadModel) Trades(ctx context.Context, r AccountingPageRequest) (AccountingPage, error) {
	ctx, cancel := context.WithTimeout(ctx, 300*time.Millisecond)
	defer cancel()
	if err := validateAccountingRequest(r, false); err != nil {
		return AccountingPage{}, err
	}
	tx, err := s.pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
	if err != nil {
		return AccountingPage{}, err
	}
	defer rollbackRead(tx)
	if _, err = tx.Exec(ctx, "SET LOCAL statement_timeout = '150ms'"); err != nil {
		return AccountingPage{}, err
	}
	out, vector, err := s.snapshot(ctx, tx, r)
	if err != nil {
		return out, err
	}
	if r.AfterOrder != nil {
		boundaryFills, boundaryErr := s.sourceFills(ctx, tx, r.Pool, []string{r.AfterEventID}, vector, nil)
		if boundaryErr != nil {
			return out, boundaryErr
		}
		boundary, ok := boundaryFills[r.AfterEventID]
		if !ok || r.AfterOrder.ChainID != boundary.Position.ChainID || r.AfterOrder.Height != boundary.Position.Height || r.AfterOrder.TransactionIndex != boundary.Position.TransactionIndex || r.AfterOrder.LogIndex != boundary.Position.LogIndex {
			return out, ErrDataIntegrity
		}
		r.AfterOrder = &boundary.Position
	}
	if r.AfterSequence != nil && (*r.AfterSequence <= 0 || *r.AfterSequence > vector.sequence) {
		return out, ErrDataIntegrity
	}
	rows, err := s.marketFills(ctx, tx, r.Pool, vector, nil, r.AfterSequence, r.Side, r.Limit+1)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	total := 0
	lastSequence := int64(0)
	var lastOrder accounting.SourcePosition
	var lastEventID string
	for rows.Next() {
		var raw []byte
		var digest string
		var sequence int64
		if err = rows.Scan(nil, &digest, &raw, &sequence); err != nil {
			return out, err
		}
		total += len(raw)
		if total > maxAccountingPageBytes || sequence < 1 || (lastSequence != 0 && sequence >= lastSequence) {
			return out, ErrDataIntegrity
		}
		lastSequence = sequence
		if len(out.Items) == r.Limit {
			next := sequence + 1
			out.NextSequence = &next
			out.NextOrder = &lastOrder
			out.NextEventID = lastEventID
			break
		}
		f, err := accounting.DecodeFillV1(raw)
		if err != nil || f.PoolAddress != r.Pool {
			return out, ErrDataIntegrity
		}
		if r.AfterOrder != nil {
			cmp, compareErr := accounting.CompareSourcePosition(f.Position, *r.AfterOrder)
			if compareErr != nil || cmp > 0 || cmp == 0 && f.SourceFillID >= r.AfterEventID {
				return out, ErrDataIntegrity
			}
		}
		if lastEventID != "" {
			cmp, compareErr := accounting.CompareSourcePosition(f.Position, lastOrder)
			if compareErr != nil || cmp > 0 || cmp == 0 && f.SourceFillID >= lastEventID {
				return out, ErrDataIntegrity
			}
		}
		lastOrder = f.Position
		lastEventID = f.SourceFillID
		actual, err := accounting.FillDigest(f)
		if err != nil || string(actual) != digest {
			return out, ErrDataIntegrity
		}
		feeAsset := f.Token
		if f.Side == literalBuy {
			feeAsset = f.Settlement
		}
		refs := []string{}
		recipientQuality := "unavailable"
		if f.Attribution.Recipient != nil {
			recipientQuality = f.Attribution.Quality
			for _, ref := range f.Attribution.Evidence {
				refs = append(refs, ref.ArtifactSHA256)
			}
		}
		item := map[string]any{"eventId": f.SourceFillID, literalPoolAddress: f.PoolAddress, "sender": f.Attribution.TransactionSender, "recipient": f.Attribution.Recipient, "side": f.Side, "tokenAmountRaw": f.TokenAmountRaw, "usdlAmountRaw": f.USDLAmountRaw, "position": f.Position, "feeRaw": f.FeeRaw, "feeAssetAddress": feeAsset.Address, "feeAssetDecimals": feeAsset.Decimals, "feeDisposition": f.FeeDisposition, "paidInputRaw": f.PaidInputRaw, "pricedInputRaw": f.PricedInputRaw, "ammInputAfterFeeRaw": f.AMMInputAfterFeeRaw, "inputDerivationQuality": f.InputDerivationQuality, "recipientAttribution": recipientQuality, "recipientEvidenceRefs": refs, "emittingContract": f.ActualEmitter, "codeEpoch": f.Provenance.EmitterCodeEpoch}
		itemRaw, err := json.Marshal(item)
		if err != nil {
			return out, err
		}
		if err = interfaces.ValidateJSON("Trade", itemRaw); err != nil {
			return out, ErrDataIntegrity
		}
		out.Items = append(out.Items, itemRaw)
	}
	rows.Close()
	if err = rows.Err(); err != nil {
		return out, err
	}
	if err = tx.Commit(ctx); err != nil {
		return AccountingPage{}, err
	}
	return out, nil
}

type PublicProjection struct {
	Topic      string          `json:"topic"`
	Sequence   string          `json:"sequence"`
	Revision   string          `json:"revision"`
	Watermark  json.RawMessage `json:"watermark"`
	Payload    json.RawMessage `json:"payload"`
	OccurredAt string          `json:"occurredAt"`
}

func (s *AccountingReadModel) PublicProjections(ctx context.Context, topics []string) ([]PublicProjection, error) {
	if s == nil || !accountingSchema.MatchString(s.config.StreamSchema) || len(topics) < 1 || len(topics) > 100 {
		return nil, ErrAccountingNotReady
	}
	for _, topic := range topics {
		if len(topic) > 200 || !regexp.MustCompile(`^market\.stats\.0x[0-9a-f]{40}$`).MatchString(topic) && !regexp.MustCompile(`^market\.rankings\.(trending|breakout|volume|gainers|losers|movers|unusual|new)$`).MatchString(topic) {
			return nil, ErrDataIntegrity
		}
	}
	ctx, cancel := context.WithTimeout(ctx, 300*time.Millisecond)
	defer cancel()
	tx, err := s.pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
	if err != nil {
		return nil, err
	}
	defer rollbackRead(tx)
	if _, err = tx.Exec(ctx, "SET LOCAL statement_timeout = '150ms'"); err != nil {
		return nil, err
	}
	rows, err := tx.Query(ctx, "SELECT topic,sequence::text,frame FROM "+pgx.Identifier{s.config.StreamSchema, literalStreamProjection}.Sanitize()+" WHERE topic=ANY($1) ORDER BY topic", topics)
	if err != nil {
		return nil, err
	}
	out := []PublicProjection{}
	total := 0
	for rows.Next() {
		var topic, sequence string
		var raw []byte
		var p PublicProjection
		if err = rows.Scan(&topic, &sequence, &raw); err != nil {
			rows.Close()
			return nil, err
		}
		total += len(raw)
		name := literalStatsEvent
		if regexp.MustCompile(`^market\.rankings\.`).MatchString(topic) {
			name = "RankingEvent"
		}
		if total > PublicJSONMaxBytes || interfaces.ValidateJSON(name, raw) != nil || json.Unmarshal(raw, &p) != nil || p.Topic != topic || p.Sequence != sequence || p.Watermark == nil || string(p.Watermark) == "null" || p.Revision == "" {
			rows.Close()
			return nil, ErrDataIntegrity
		}
		if name == literalStatsEvent {
			var stats struct {
				Pool      string        `json:"poolAddress"`
				Watermark ReadWatermark `json:"watermark"`
			}
			var watermark ReadWatermark
			if json.Unmarshal(p.Payload, &stats) != nil || json.Unmarshal(p.Watermark, &watermark) != nil || "market.stats."+stats.Pool != topic || !sameWatermark(stats.Watermark, watermark) {
				rows.Close()
				return nil, ErrDataIntegrity
			}
		}
		if name == literalStatsEvent {
			if err = validatePublicStats(p); err != nil {
				rows.Close()
				return nil, err
			}
		}
		out = append(out, p)
	}
	rows.Close()
	if err = rows.Err(); err != nil {
		return nil, err
	}
	if err = tx.Commit(ctx); err != nil {
		return nil, err
	}
	return out, nil
}
func (s *AccountingReadModel) TopicSnapshotAt(ctx context.Context, topics []string, offsets map[string]string, snapshotID, cursor string) (json.RawMessage, error) {
	if s == nil || !accountingSchema.MatchString(s.config.StreamSchema) || len(offsets) < 1 || len(offsets) > 20 {
		return nil, ErrAccountingNotReady
	}
	if _, err := uuid.Parse(snapshotID); err != nil {
		return nil, ErrDataIntegrity
	}
	ctx, cancel := context.WithTimeout(ctx, 300*time.Millisecond)
	defer cancel()
	tx, err := s.pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
	if err != nil {
		return nil, err
	}
	defer rollbackRead(tx)
	if _, err = tx.Exec(ctx, "SET LOCAL statement_timeout = '150ms'"); err != nil {
		return nil, err
	}
	type snapshotRow struct {
		sequence string
		raw      []byte
	}
	frames := make([]snapshotRow, 0, len(offsets))
	total := 0
	allowed := map[string]bool{}
	for _, topic := range topics {
		allowed[topic] = true
	}
	partitions := []string{}
	for partition := range offsets {
		partitions = append(partitions, partition)
	}
	sort.Strings(partitions)
	for _, partition := range partitions {
		sequence := offsets[partition]
		id, parseErr := strconv.ParseInt(partition, 10, 64)
		seq, seqErr := strconv.ParseInt(sequence, 10, 64)
		if parseErr != nil || seqErr != nil || id < 1 || seq < 1 {
			return nil, ErrDataIntegrity
		}
		var raw []byte
		if err = tx.QueryRow(ctx, "SELECT frame FROM "+pgx.Identifier{s.config.StreamSchema, "stream_delivery_outbox"}.Sanitize()+" WHERE partition_id=$1 AND sequence=$2", id, seq).Scan(&raw); err != nil {
			return nil, err
		}
		total += len(raw)
		if total > PublicJSONMaxBytes {
			return nil, ErrDataIntegrity
		}
		frames = append(frames, snapshotRow{sequence: sequence, raw: raw})
	}
	var observed time.Time
	if err = tx.QueryRow(ctx, "SELECT transaction_timestamp()").Scan(&observed); err != nil {
		return nil, err
	}
	if err = tx.Commit(ctx); err != nil {
		return nil, err
	}
	entries := make([]any, 0, len(frames))
	for _, frame := range frames {
		var p PublicProjection
		streamValid := make(chan error, 1)
		go func() { streamValid <- interfaces.ValidateJSON("StreamEvent", frame.raw) }()
		frameValid := json.Unmarshal(frame.raw, &p) == nil && p.Sequence == frame.sequence && allowed[p.Topic] && validateSnapshotFrame(p, frame.raw) == nil
		streamErr := <-streamValid
		if !frameValid || streamErr != nil {
			return nil, ErrDataIntegrity
		}
		entries = append(entries, map[string]any{"topic": p.Topic, "sequence": p.Sequence, "revision": p.Revision, "watermark": p.Watermark, "payload": p.Payload})
	}
	raw, err := json.Marshal(map[string]any{"snapshotId": snapshotID, "resumeCursor": cursor, "generatedAt": observed.UTC().Format("2006-01-02T15:04:05.000Z"), "topics": entries})
	if err != nil || len(raw) > PublicJSONMaxBytes || interfaces.ValidateJSON("TopicSnapshot", raw) != nil {
		return nil, ErrDataIntegrity
	}
	return raw, nil
}

func rollbackRead(tx pgx.Tx) {
	ctx, cancel := context.WithTimeout(context.Background(), 150*time.Millisecond)
	defer cancel()
	_ = tx.Rollback(ctx)
}

func validatePublicStats(p PublicProjection) error {
	var stats struct {
		Pool        string                    `json:"poolAddress"`
		RealBalance string                    `json:"realUsdlBalanceRaw"`
		Buys        string                    `json:"buys24h"`
		Sells       string                    `json:"sells24h"`
		Holders     *string                   `json:"holderCount"`
		Start       string                    `json:"windowStart"`
		End         string                    `json:"windowEnd"`
		Upper       accounting.SourcePosition `json:"sourceUpperPosition"`
		Watermark   ReadWatermark             `json:"watermark"`
		// Interface 2.2.0 additive fields; absent from frames committed earlier.
		TxCount       *string `json:"txCount24h"`
		UniqueTraders *string `json:"uniqueTraders24h"`
		Supply        *string `json:"totalSupplyRaw"`
		Circulating   *string `json:"circulatingSupplyRaw"`
	}
	if json.Unmarshal(p.Payload, &stats) != nil {
		return ErrDataIntegrity
	}
	for _, value := range []string{stats.RealBalance, stats.Buys, stats.Sells} {
		if _, err := ParseUInt256(value); err != nil {
			return ErrDataIntegrity
		}
	}
	// The window counts are one fold of the committed fills: every fill is a
	// buy or a sell, and each distinct trader made at least one of them.
	if stats.TxCount != nil {
		count, _ := new(big.Int).SetString(*stats.TxCount, 10)
		buys, _ := new(big.Int).SetString(stats.Buys, 10)
		sells, _ := new(big.Int).SetString(stats.Sells, 10)
		if count == nil || count.Cmp(new(big.Int).Add(buys, sells)) != 0 {
			return ErrDataIntegrity
		}
		if stats.UniqueTraders != nil {
			traders, _ := new(big.Int).SetString(*stats.UniqueTraders, 10)
			if traders == nil || traders.Cmp(count) > 0 {
				return ErrDataIntegrity
			}
		}
	}
	if stats.Supply != nil && stats.Circulating != nil {
		supply, _ := new(big.Int).SetString(*stats.Supply, 10)
		circulating, _ := new(big.Int).SetString(*stats.Circulating, 10)
		if supply == nil || circulating == nil || circulating.Cmp(supply) > 0 {
			return ErrDataIntegrity
		}
	}
	if stats.Holders != nil {
		if _, err := ParseUInt256(*stats.Holders); err != nil {
			return ErrDataIntegrity
		}
	}
	start, err := time.Parse("2006-01-02T15:04:05.000Z", stats.Start)
	if err != nil {
		return ErrDataIntegrity
	}
	end, err := time.Parse("2006-01-02T15:04:05.000Z", stats.End)
	if err != nil || end.Sub(start) != 24*time.Hour || stats.Upper.ChainID != "125" || stats.Upper.Height != string(stats.Watermark.Height) || stats.Upper.BlockHash != stats.Watermark.BlockHash || p.Revision != string(stats.Watermark.ProjectionRevision) {
		return ErrDataIntegrity
	}
	return nil
}

func validateSnapshotFrame(p PublicProjection, raw []byte) error {
	parts := strings.Split(p.Topic, ".")
	if len(parts) < 3 {
		return ErrDataIntegrity
	}
	families := map[string]string{"market.stats": literalStatsEvent, "market.trades": "MarketTradesEvent", "market.price": "MarketPriceEvent", "market.candles": "CandleEvent", "market.rankings": "RankingEvent", "private.notifications": "NotificationsEvent", "private.orders": "OrdersEvent", "private.portfolio": "PortfolioEvent", "private.rewards": "RewardsEvent"}
	name := families[parts[0]+"."+parts[1]]
	if name == "" {
		if parts[0] == "streams" && parts[2] == "status" {
			name = "StreamsEvent"
		} else if parts[0] == "bounties" && parts[2] == "updates" {
			name = "BountiesEvent"
		} else {
			return ErrDataIntegrity
		}
	}
	if interfaces.ValidateJSON(name, raw) != nil {
		return ErrDataIntegrity
	}
	if name == literalStatsEvent {
		return validatePublicStats(p)
	}
	return nil
}

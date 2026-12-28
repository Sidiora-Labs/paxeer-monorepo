package store

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"math/big"
	"net/http"
	"net/url"
	"strconv"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/core/ranking-algo/internal/ranker"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/canonicalsource"
	v1 "github.com/Sidiora-Technologies/KindleLaunch/shared/interfaces/v1"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type FrozenProjectionReader interface {
	ReadRankingUniverseTx(context.Context, pgx.Tx, string, ...time.Time) (ranker.InputSnapshot, error)
}
type FrozenInputs struct {
	pool   *pgxpool.Pool
	reader FrozenProjectionReader
}

func NewFrozenInputs(pool *pgxpool.Pool, reader FrozenProjectionReader) (*FrozenInputs, error) {
	if pool == nil || reader == nil {
		return nil, ranker.ErrUnavailable
	}
	return &FrozenInputs{pool, reader}, nil
}

// Freeze keeps the explicit-cutoff form for retained callers. A call without a
// cutoff obtains the cutoff from the database transaction clock.
func (s *FrozenInputs) Freeze(ctx context.Context, runID string, cutoffs ...time.Time) (ranker.InputSnapshot, error) {
	in, err := s.freeze(ctx, runID, cutoffs)
	if step, class, refusal := ranker.RefreshRefusalDetails(err); refusal {
		if class == "unavailable" && (step == "visibility" || step == "evidence") {
			return in, errors.Unwrap(err)
		}
		return in, ranker.ErrUnavailable
	}
	return in, err
}

// FreezeAtDatabaseClock is the service path. The transaction chooses and uses
// one UTC second for every input comparison.
// Visibility is read and validated before the transaction reads its clock.
func (s *FrozenInputs) FreezeAtDatabaseClock(ctx context.Context, runID string) (ranker.InputSnapshot, error) {
	return s.freeze(ctx, runID, nil)
}

func (s *FrozenInputs) freeze(ctx context.Context, runID string, cutoffs []time.Time) (ranker.InputSnapshot, error) {
	bounded, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	tx, err := s.pool.BeginTx(bounded, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
	if err != nil {
		return ranker.InputSnapshot{}, err
	}
	defer rollbackTransaction(bounded, tx)
	if len(cutoffs) > 1 {
		return ranker.InputSnapshot{}, ranker.NewRefreshRefusal("cutoff", "validation", ranker.ErrUnavailable)
	}
	var in ranker.InputSnapshot
	if reader, ok := s.reader.(interface {
		ReadRankingUniverseTxDetailed(context.Context, pgx.Tx, string, ...time.Time) (ranker.InputSnapshot, error)
	}); ok {
		in, err = reader.ReadRankingUniverseTxDetailed(bounded, tx, runID, cutoffs...)
	} else {
		in, err = s.reader.ReadRankingUniverseTx(bounded, tx, runID, cutoffs...)
	}
	if err != nil {
		return ranker.InputSnapshot{}, err
	}
	if !in.Complete || in.RunID != runID || len(in.Candidates) > 1000000 {
		return in, ranker.NewRefreshRefusal("completion", "validation", ranker.ErrUnavailable)
	}
	if in.Provenance == nil || in.Provenance.Validate(in) != nil || in.Provenance.UniverseDigest != ranker.CanonicalUniverse(in.Candidates) {
		return in, ranker.NewRefreshRefusal("provenance", "validation", ranker.ErrUnavailable)
	}
	if err = tx.Commit(bounded); err != nil {
		return ranker.InputSnapshot{}, err
	}
	return in, nil
}

const RankingVisibilityClockAllowance = 5 * time.Second

type RankingVisibility struct {
	Revision   string          `json:"revision"`
	ObservedAt time.Time       `json:"observedAt"`
	Complete   bool            `json:"complete"`
	Pools      map[string]bool `json:"pools"`
}
type VisibilityReader interface {
	ReadRankingVisibility(context.Context) (RankingVisibility, error)
}
type CanonicalInputReader struct {
	TrendingMinHourWallets                                     int
	SourceSchema, StatsSchema, SourceStream, ProjectionVersion string
	Visibility                                                 VisibilityReader
	Evidence                                                   *HTTPCanonicalEvidence
	// Freshness bounds the shared definition of a current canonical source.
	Freshness canonicalsource.Config
	// ObserveSource, when set, receives every freshness reading the source
	// gate takes, whether the run proceeds or not.
	ObserveSource func(canonicalsource.Freshness)
}

// canonicalSourceSchema is the schema the shared freshness definition reads.
const canonicalSourceSchema = "indexer"

// SourceNotCurrent is the cause of a refusal at the "source" step: the shared
// definition did not find the canonical source current.
type SourceNotCurrent struct {
	Reading canonicalsource.Freshness
	Err     error
}

func (e *SourceNotCurrent) Error() string {
	return fmt.Sprintf("canonical source %s: typed height %d, head height %d, lag %d blocks, lease alive %t", e.Reading.State, e.Reading.TypedHeight, e.Reading.HeadHeight, e.Reading.LagBlocks, e.Reading.LeaseAlive)
}

func (e *SourceNotCurrent) Unwrap() []error {
	if e.Err != nil {
		return []error{ranker.ErrUnavailable, e.Err}
	}
	return []error{ranker.ErrUnavailable}
}

func NewCanonicalInputReader(source, stats, stream, version string, visibility VisibilityReader) (*CanonicalInputReader, error) {
	if !schemaNameValid(source) || !schemaNameValid(stats) || stream == "" || len(stream) > 128 || version == "" || len(version) > 64 || visibility == nil {
		return nil, ranker.ErrUnavailable
	}
	freshness := canonicalsource.Config{MaxLagBlocks: canonicalsource.DefaultMaxLagBlocks, StallSeconds: canonicalsource.DefaultStallSeconds}
	return &CanonicalInputReader{SourceSchema: source, StatsSchema: stats, SourceStream: stream, ProjectionVersion: version, Visibility: visibility, Freshness: freshness}, nil
}
func schemaNameValid(value string) bool {
	if len(value) < 1 || len(value) > 63 {
		return false
	}
	for i, c := range value {
		if (c < 'a' || c > 'z') && (i == 0 || (c < '0' || c > '9') && c != '_') {
			return false
		}
	}
	return true
}
func (r *CanonicalInputReader) source(name string) string {
	return pgx.Identifier{r.SourceSchema, name}.Sanitize()
}
func (r *CanonicalInputReader) stats(name string) string {
	return pgx.Identifier{r.StatsSchema, name}.Sanitize()
}
func (r *CanonicalInputReader) ReadRankingUniverseTx(ctx context.Context, tx pgx.Tx, runID string, cutoffs ...time.Time) (ranker.InputSnapshot, error) {
	in, err := r.ReadRankingUniverseTxDetailed(ctx, tx, runID, cutoffs...)
	if step, class, refusal := ranker.RefreshRefusalDetails(err); refusal {
		if class == "unavailable" && (step == "visibility" || step == "evidence") {
			return in, errors.Unwrap(err)
		}
		return in, ranker.ErrUnavailable
	}
	return in, err
}

func (r *CanonicalInputReader) ReadRankingUniverseTxDetailed(ctx context.Context, tx pgx.Tx, runID string, cutoffs ...time.Time) (ranker.InputSnapshot, error) {
	in := ranker.InputSnapshot{TrendingMinHourWallets: r.TrendingMinHourWallets, RunID: runID, AlgorithmVersion: ranker.AlgorithmVersion, FeatureSchemaVersion: ranker.FeatureSchemaVersion, Candidates: []ranker.Candidate{}}
	if tx == nil || len(cutoffs) > 1 {
		return in, ranker.NewRefreshRefusal("cutoff", "validation", ranker.ErrUnavailable)
	}
	var cutoff time.Time
	if len(cutoffs) == 1 {
		cutoff = cutoffs[0].UTC().Truncate(time.Second)
		in.CutoffTimeUTC = cutoff.Unix()
		if cutoff.Unix() < 86400 {
			return in, ranker.NewRefreshRefusal("cutoff", "validation", ranker.ErrUnavailable)
		}
	}
	visibility, err := r.Visibility.ReadRankingVisibility(ctx)
	if err != nil {
		return in, ranker.NewRefreshRefusal("visibility", "unavailable", err)
	}
	if !visibility.Complete || visibility.Revision == "" || visibility.ObservedAt.IsZero() {
		return in, ranker.NewRefreshRefusal("visibility", "validation", ranker.ErrUnavailable)
	}
	if len(cutoffs) == 0 {
		if err := tx.QueryRow(ctx, "SELECT date_trunc('second', clock_timestamp())").Scan(&cutoff); err != nil {
			return in, err
		}
		cutoff = cutoff.UTC().Truncate(time.Second)
		in.CutoffTimeUTC = cutoff.Unix()
		if cutoff.Unix() < 86400 {
			return in, ranker.NewRefreshRefusal("cutoff", "validation", ranker.ErrUnavailable)
		}
	}
	// The snapshot admits only moderation observed at or before the cutoff and
	// at most 60 s before it; an observation outside that window would exclude
	// every candidate, so the run fails and the previous heads stay current.
	if observed := visibility.ObservedAt.Unix(); observed > cutoff.Unix() || cutoff.Unix()-observed > 60 {
		return in, ranker.NewRefreshRefusal("visibility", "cutoff", ranker.ErrUnavailable)
	}
	// The run proceeds only on a source the shared definition calls current,
	// read in this transaction's snapshot. Otherwise nothing is published and
	// the previous heads stay current until their freshness lapses.
	fresh, err := r.readSource(ctx, tx)
	if err != nil {
		return in, err
	}
	var raw, typed int64
	err = tx.QueryRow(ctx, "SELECT raw_complete_height,typed_complete_height FROM "+r.source("indexer_ingest_watermarks_v1")+" WHERE chain_id=125 AND stream_id=$1", r.SourceStream).Scan(&raw, &typed)
	if err != nil {
		return in, err
	}
	// The lease is part of the shared definition; the typed height must be
	// the one it judged.
	if raw != typed || typed < 1 || typed != fresh.TypedHeight {
		return in, ranker.NewRefreshRefusal("watermark", "validation", ranker.ErrUnavailable)
	}
	var blockHash string
	var completed time.Time
	var complete bool
	err = tx.QueryRow(ctx, "SELECT block_hash,completed_at,fetch_complete AND required_decode_complete FROM "+r.source("indexer_block_completeness_v1")+" WHERE chain_id=125 AND stream_id=$1 AND height=$2", r.SourceStream, typed).Scan(&blockHash, &completed, &complete)
	if err != nil {
		return in, err
	}
	if !complete || completed.Unix() > cutoff.Unix() {
		return in, ranker.NewRefreshRefusal("block", "cutoff", ranker.ErrUnavailable)
	}
	var coherent bool
	var openFills map[string]int64
	err = tx.QueryRow(ctx, r.coherenceQuery(), r.ProjectionVersion, typed).Scan(&coherent, &openFills)
	if err != nil {
		return in, err
	}
	if !coherent {
		return in, ranker.NewRefreshRefusal("coherence", "validation", ranker.ErrUnavailable)
	}
	in.OpenFillPools = len(openFills)
	in.CutoffHeight = uint64(typed)
	revision := strconv.FormatInt(typed, 10)
	in.Provenance = &ranker.Provenance{Watermark: v1.Watermark{ChainId: "125", Height: v1.UInt256(revision), BlockHash: blockHash, ProjectionRevision: v1.PositiveUInt256(revision), ObservedAt: completed.UTC().Format("2006-01-02T15:04:05.000Z"), Integrity: "healthy"}, StatsRevision: r.ProjectionVersion + ":" + revision, ModerationRevision: visibility.Revision, ActivityRevision: ranker.ActivityModelVersion + ":" + revision, WindowStart: cutoff.Unix() - 86400, WindowEnd: cutoff.Unix()}
	evidence := CanonicalRankingEvidence{}
	if r.Evidence != nil {
		evidence, err = r.Evidence.Read(ctx, uint64(typed), cutoff.Unix(), blockHash)
		if err != nil {
			if _, _, ok := ranker.RefreshRefusalDetails(err); ok {
				return in, err
			}
			return in, ranker.NewRefreshRefusal("evidence", "unavailable", err)
		}
	}
	query := r.universeQuery()
	rows, err := tx.Query(ctx, query, r.ProjectionVersion, typed, cutoff.Unix())
	if err != nil {
		return in, err
	}
	for rows.Next() {
		var row universeRow
		if err = rows.Scan(&row.pool, &row.creationHeight, &row.transactionIndex, &row.logIndex, &row.created, &row.day, &row.hour, &row.five, &row.buys, &row.sells, &row.actors, &row.hourActors, &row.roundTrip, &row.boughtTokens, &row.soldTokens, &row.reserveIn, &row.reserveOut, &row.holders, &row.lastUSDL, &row.lastToken, &row.lastDecimals, &row.referenceUSDL, &row.referenceToken, &row.referenceDecimals); err != nil {
			rows.Close()
			return in, err
		}
		visible, exists := visibility.Pools[row.pool]
		if !exists {
			rows.Close()
			return in, errors.New("ranking visibility universe incomplete")
		}
		row.evidence = evidence.Pools[row.pool]
		c, err := row.candidate(cutoff.Unix())
		if err != nil {
			rows.Close()
			return in, ranker.NewRefreshRefusal("provenance", "validation", err)
		}
		c.SourceRevision = in.Provenance.StatsRevision
		// The source was found current at the cutoff in this snapshot; only
		// a pool's own uncommitted fills age its observation.
		c.SourceObservedAt = cutoff.Unix()
		if observed, open := openFills[row.pool]; open {
			c.SourceObservedAt = min(c.SourceObservedAt, observed)
		}
		c.ModerationObservedAt = visibility.ObservedAt.Unix()
		c.Suppressed = !visible
		in.Candidates = append(in.Candidates, c)
		if len(in.Candidates) > 1000000 {
			rows.Close()
			return in, errors.New("ranking universe bound exceeded")
		}
	}
	rows.Close()
	if err = rows.Err(); err != nil {
		return in, err
	}
	in.Provenance.UniverseDigest = ranker.CanonicalUniverse(in.Candidates)
	// Every gate above passed inside one repeatable-read transaction: the
	// indexer lease is live, raw and typed heights agree, the cutoff block is
	// fetched and decoded, no accounting fence is frozen, source fills and stats
	// commits do not contradict each other, and every canonical pool has a
	// moderation verdict. Open fills age only their pool's source observation;
	// per-metric gaps stay in NullableMetrics.
	in.Complete = true
	return in, nil
}

// readSource applies the shared definition of a current canonical source to
// this reader's stream and reports the reading. Anything but current is a
// refusal at the "source" step whose class is the state.
func (r *CanonicalInputReader) readSource(ctx context.Context, tx pgx.Tx) (canonicalsource.Freshness, error) {
	if r.SourceSchema != canonicalSourceSchema {
		fresh := canonicalsource.Freshness{State: canonicalsource.StateUnavailable}
		r.observeSource(fresh)
		return fresh, ranker.NewRefreshRefusal("source", string(fresh.State), &SourceNotCurrent{Reading: fresh, Err: errors.New("source schema is not the canonical source schema")})
	}
	fresh, err := canonicalsource.Read(ctx, tx, r.SourceStream, r.Freshness)
	r.observeSource(fresh)
	if err != nil {
		// A failed read is returned like any other failed input query; the
		// reading that accompanies it is unavailable, so the run still stops.
		return fresh, err
	}
	if fresh.State != canonicalsource.StateCurrent {
		return fresh, ranker.NewRefreshRefusal("source", string(fresh.State), &SourceNotCurrent{Reading: fresh})
	}
	return fresh, nil
}

func (r *CanonicalInputReader) observeSource(fresh canonicalsource.Freshness) {
	if r.ObserveSource != nil {
		r.ObserveSource(fresh)
	}
}

func rawUSDLDecimal(raw string) (string, error) {
	if len(raw) > 156 {
		return "", ranker.ErrUnavailable
	}
	n, ok := new(big.Int).SetString(raw, 10)
	if !ok || n.Sign() < 0 || n.String() != raw {
		return "", ranker.ErrUnavailable
	}
	return new(big.Rat).SetFrac(n, big.NewInt(1000000)).FloatString(6), nil
}
func (r *CanonicalInputReader) MarshalUniverse(ctx context.Context, pool *pgxpool.Pool, runID string, cutoffs ...time.Time) (json.RawMessage, error) {
	tx, err := pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
	if err != nil {
		return nil, err
	}
	defer rollbackTransaction(ctx, tx)
	in, err := r.ReadRankingUniverseTx(ctx, tx, runID, cutoffs...)
	if err != nil {
		return nil, err
	}
	raw, err := json.Marshal(in)
	if err != nil {
		return nil, err
	}
	if err = tx.Commit(ctx); err != nil {
		return nil, err
	}
	return raw, nil
}

var _ FrozenProjectionReader = (*CanonicalInputReader)(nil)

type HTTPRankingVisibility struct {
	endpoint string
	client   *http.Client
	now      func() time.Time
}

func NewHTTPRankingVisibility(endpoint string, client *http.Client) (*HTTPRankingVisibility, error) {
	u, err := url.Parse(endpoint)
	if err != nil || client == nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" || u.User != nil || u.Fragment != "" {
		return nil, ranker.ErrUnavailable
	}
	return &HTTPRankingVisibility{endpoint: endpoint, client: client, now: time.Now}, nil
}

func (c *HTTPRankingVisibility) ReadRankingVisibility(ctx context.Context) (RankingVisibility, error) {
	var out RankingVisibility
	bounded, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	request, err := http.NewRequestWithContext(bounded, http.MethodGet, c.endpoint, nil)
	if err != nil {
		return out, err
	}
	response, err := c.client.Do(request)
	if err != nil {
		return out, err
	}
	defer func() {
		if closeErr := response.Body.Close(); closeErr != nil {
			slog.Warn("ranking visibility response close failed", "error", closeErr)
		}
	}()
	if response.StatusCode != http.StatusOK {
		return out, ranker.ErrUnavailable
	}
	raw, err := io.ReadAll(io.LimitReader(response.Body, (64<<20)+1))
	if err != nil || len(raw) > 64<<20 {
		return out, ranker.ErrUnavailable
	}
	if json.Unmarshal(raw, &out) != nil || !out.Complete || len(out.Revision) != 64 || out.Pools == nil || len(out.Pools) > 1000000 || out.ObservedAt.IsZero() {
		return out, ranker.ErrUnavailable
	}
	now := c.now()
	if out.ObservedAt.After(now.Add(RankingVisibilityClockAllowance)) || now.Sub(out.ObservedAt) > 60*time.Second {
		return out, ranker.ErrUnavailable
	}
	return out, nil
}

func (c *HTTPRankingVisibility) CurrentRankingRevision(ctx context.Context) (string, time.Time, error) {
	visibility, err := c.ReadRankingVisibility(ctx)
	return visibility.Revision, visibility.ObservedAt, err
}

func (r *CanonicalInputReader) coherenceQuery() string {
	return `WITH open_fills AS (
SELECT f.payload->>'poolAddress' pool,MIN((f.payload->>'blockTimestampSeconds')::bigint)-1 observed_at
FROM ` + r.source("indexer_accounting_fills_v1") + ` f
WHERE (f.payload->'position'->>'height')::numeric<=$2
AND NOT EXISTS(SELECT 1 FROM ` + r.stats("accounting_market_commits_v2") + ` c WHERE c.projection_version=$1 AND c.source_fill_id=f.source_fill_id)
GROUP BY f.payload->>'poolAddress')
SELECT NOT EXISTS(SELECT 1 FROM ` + r.stats("accounting_pool_fences_v2") + ` WHERE frozen)
AND NOT EXISTS(SELECT 1 FROM ` + r.source("indexer_accounting_fills_v1") + ` f
JOIN ` + r.stats("accounting_market_commits_v2") + ` c ON c.projection_version=$1 AND c.source_fill_id=f.source_fill_id
WHERE (f.payload->'position'->>'height')::numeric<=$2 AND (c.source_fact_digest<>f.source_fact_digest OR c.fill<>f.payload))
AND NOT EXISTS(SELECT 1 FROM ` + r.stats("accounting_market_commits_v2") + ` c
WHERE c.projection_version=$1 AND (c.fill->'position'->>'height')::numeric<=$2
AND NOT EXISTS(SELECT 1 FROM ` + r.source("indexer_accounting_fills_v1") + ` f WHERE f.source_fill_id=c.source_fill_id AND f.source_fact_digest=c.source_fact_digest AND f.payload=c.fill)),
COALESCE((SELECT jsonb_object_agg(pool,observed_at) FROM open_fills),'{}'::jsonb)`
}

func (r *CanonicalInputReader) universeQuery() string {
	return universeQuerySQL(r.stats("accounting_market_commits_v2"), r.source("indexer_canonical_creations_v1"))
}

func (r *CanonicalInputReader) ExplainUniverse(ctx context.Context, pool *pgxpool.Pool, cutoffHeight uint64, cutoff time.Time) (json.RawMessage, error) {
	if r == nil || pool == nil || cutoffHeight < 1 || cutoff.Unix() < 86400 {
		return nil, ranker.ErrUnavailable
	}
	bounded, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	tx, err := pool.BeginTx(bounded, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
	if err != nil {
		return nil, err
	}
	defer rollbackTransaction(bounded, tx)
	var plan []byte
	if err = tx.QueryRow(bounded, "EXPLAIN (ANALYZE,BUFFERS,FORMAT JSON) "+r.universeQuery(), r.ProjectionVersion, cutoffHeight, cutoff.Unix()).Scan(&plan); err != nil {
		return nil, err
	}
	if len(plan) == 0 || len(plan) > 16<<20 || !json.Valid(plan) {
		return nil, ranker.ErrUnavailable
	}
	return json.RawMessage(plan), tx.Commit(bounded)
}

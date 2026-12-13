package consumer

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"strconv"
	"sync"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/core/trading-charts/internal/chainread"
	"github.com/Sidiora-Technologies/KindleLaunch/core/trading-charts/internal/engine"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/accounting"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/accounting/sourcebootstrap"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/canonicalsource"
	"github.com/ethereum/go-ethereum/ethclient"
	"github.com/jackc/pgx/v5"
)

type sourceWatermark struct {
	Raw, Typed, Fence int64
	Owner             string
	Alive             bool
	// Source is the shared reading of the canonical source for the stream.
	Source canonicalsource.Freshness
}

// canonicalSourceConfig is the bound of a current canonical source the source
// authority applies, read once from CANONICAL_MAX_LAG_BLOCKS and
// CANONICAL_STALL_SECONDS (an unset setting takes its default).
var canonicalSourceConfig = sync.OnceValues(func() (canonicalsource.Config, error) {
	return canonicalsource.ConfigFromEnv(os.Getenv)
})

// SourceNotCurrentError refuses work against a canonical source the shared
// definition does not call current. It matches ErrAccountingSourceUnavailable.
type SourceNotCurrentError struct {
	Freshness canonicalsource.Freshness
	// Cause is the read failure, when the source could not be read.
	Cause error
}

func (e *SourceNotCurrentError) Error() string {
	f := e.Freshness
	state := f.State
	if state == "" {
		state = canonicalsource.StateUnavailable
	}
	message := fmt.Sprintf("charts: canonical source %s: typed height %d, head height %d, lag %d blocks, lease alive %t", state, f.TypedHeight, f.HeadHeight, f.LagBlocks, f.LeaseAlive)
	if e.Cause != nil {
		message += ": " + e.Cause.Error()
	}
	return message
}

func (e *SourceNotCurrentError) Unwrap() []error {
	if e.Cause != nil {
		return []error{ErrAccountingSourceUnavailable, e.Cause}
	}
	return []error{ErrAccountingSourceUnavailable}
}

// sourceHeldLogInterval bounds how often a held loop says why.
const sourceHeldLogInterval = time.Minute

// sourceHeartbeatInterval is the cadence of the info heartbeat.
const sourceHeartbeatInterval = 5 * time.Minute

// SourceGateSnapshot is the last reading a gate observed.
type SourceGateSnapshot struct {
	Freshness canonicalsource.Freshness
	// CompletenessSuccess is when the completeness loop last finished a sweep
	// without error against a current source.
	CompletenessSuccess time.Time
}

// SourceGate applies the shared definition of a current canonical source to
// the charts runtime: the completeness loop asks it before each sweep,
// readiness reports it as the "source" check, and its gauges and heartbeat
// carry the same reading.
type SourceGate struct {
	read   func(context.Context) (canonicalsource.Freshness, error)
	config canonicalsource.Config
	logger *slog.Logger
	now    func() time.Time

	mu        sync.Mutex
	snapshot  SourceGateSnapshot
	heldAt    time.Time
	heartbeat time.Time
}

// NewSourceGate builds a gate over read. A nil logger uses the default one and
// a nil clock the wall clock.
func NewSourceGate(read func(context.Context) (canonicalsource.Freshness, error), cfg canonicalsource.Config, logger *slog.Logger, now func() time.Time) (*SourceGate, error) {
	if read == nil {
		return nil, errors.New("charts: canonical source reader required")
	}
	if err := cfg.Validate(); err != nil {
		return nil, err
	}
	if logger == nil {
		logger = slog.Default()
	}
	if now == nil {
		now = time.Now
	}
	return &SourceGate{read: read, config: cfg, logger: logger, now: now, snapshot: SourceGateSnapshot{Freshness: canonicalsource.Freshness{State: canonicalsource.StateUnavailable}}}, nil
}

// NewCanonicalSourceGate builds a gate that reads stream's canonical source
// from db.
func NewCanonicalSourceGate(db canonicalsource.Querier, stream string, cfg canonicalsource.Config, logger *slog.Logger) (*SourceGate, error) {
	if db == nil || stream == "" {
		return nil, errors.New("charts: canonical source database and stream required")
	}
	return NewSourceGate(func(ctx context.Context) (canonicalsource.Freshness, error) {
		return canonicalsource.Read(ctx, db, stream, cfg)
	}, cfg, logger, nil)
}

// Observe reads the canonical source and records the reading. It returns a
// SourceNotCurrentError unless the source is current.
func (g *SourceGate) Observe(ctx context.Context) (canonicalsource.Freshness, error) {
	reading, err := g.read(ctx)
	if err != nil || reading.State == "" {
		reading.State = canonicalsource.StateUnavailable
	}
	g.mu.Lock()
	now := g.now()
	g.snapshot.Freshness = reading
	beat := g.heartbeat.IsZero() || now.Sub(g.heartbeat) >= sourceHeartbeatInterval
	if beat {
		g.heartbeat = now
	}
	g.mu.Unlock()
	if beat {
		g.logger.Info("canonical source heartbeat", sourceAttrs(reading, g.config)...)
	}
	if err != nil || reading.State != canonicalsource.StateCurrent {
		return reading, &SourceNotCurrentError{Freshness: reading, Cause: err}
	}
	return reading, nil
}

// Check is the readiness probe: it fails, naming the lag, unless the source
// is current.
func (g *SourceGate) Check(ctx context.Context) error {
	_, err := g.Observe(ctx)
	return err
}

// Snapshot returns the last reading and the last completeness success.
func (g *SourceGate) Snapshot() SourceGateSnapshot {
	g.mu.Lock()
	defer g.mu.Unlock()
	return g.snapshot
}

// hold says, at most once per minute, why a write-side loop did not advance.
func (g *SourceGate) hold(err error) {
	var notCurrent *SourceNotCurrentError
	reading := g.Snapshot().Freshness
	if errors.As(err, &notCurrent) {
		reading = notCurrent.Freshness
	}
	g.mu.Lock()
	now := g.now()
	say := g.heldAt.IsZero() || now.Sub(g.heldAt) >= sourceHeldLogInterval
	if say {
		g.heldAt = now
	}
	g.mu.Unlock()
	if say {
		g.logger.Warn("chart completeness held: canonical source not current", append(sourceAttrs(reading, g.config), slog.Any("err", err))...)
	}
}

func (g *SourceGate) completenessSucceeded() {
	g.mu.Lock()
	defer g.mu.Unlock()
	g.snapshot.CompletenessSuccess = g.now()
}

func sourceAttrs(f canonicalsource.Freshness, cfg canonicalsource.Config) []any {
	return []any{slog.Int64("typed_height", f.TypedHeight), slog.Int64("head_height", f.HeadHeight), slog.Int64("lag_blocks", f.LagBlocks), slog.String("state", string(f.State)), slog.Bool("lease_alive", f.LeaseAlive), slog.Int64("max_lag_blocks", cfg.MaxLagBlocks)}
}

// Metrics appends the canonical source gauges and the completeness success
// timestamp to the service telemetry response.
func (g *SourceGate) Metrics(next http.Handler, service, environment, zone string) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		next.ServeHTTP(w, r)
		if r.Method != http.MethodGet {
			return
		}
		snapshot := g.Snapshot()
		labels := fmt.Sprintf("service=%q,environment=%q,zone=%q", service, environment, zone)
		success := float64(0)
		if !snapshot.CompletenessSuccess.IsZero() {
			success = float64(snapshot.CompletenessSuccess.UnixNano()) / float64(time.Second)
		}
		lines := []struct {
			name, labels string
			value        float64
		}{
			{"canonical_source_typed_height", labels, float64(snapshot.Freshness.TypedHeight)},
			{"canonical_source_head_distance_blocks", labels, float64(snapshot.Freshness.LagBlocks)},
		}
		for _, state := range []canonicalsource.State{canonicalsource.StateCurrent, canonicalsource.StateBehind, canonicalsource.StateUnavailable} {
			active := float64(0)
			if snapshot.Freshness.State == state {
				active = 1
			}
			lines = append(lines, struct {
				name, labels string
				value        float64
			}{"canonical_source_state", labels + fmt.Sprintf(",state=%q", state), active})
		}
		lines = append(lines, struct {
			name, labels string
			value        float64
		}{"chart_completeness_last_success_timestamp_seconds", labels, success})
		for _, line := range lines {
			if _, err := fmt.Fprintf(w, "%s{%s} %g\n", line.name, line.labels, line.value); err != nil {
				return
			}
		}
	})
}

type sourceAuthorityReader interface {
	Watermark(context.Context) (sourceWatermark, error)
	MatchesFill(context.Context, accounting.FillV1, accounting.Digest, []byte) (bool, error)
	MatchesPublication(context.Context, accounting.PublicationV1, []byte, []byte) (bool, error)
	Head(context.Context, string) (int64, error)
	Clock(context.Context, string) (engine.SeriesCheckpoint, error)
	BlockHash(context.Context, int64) (string, error)
}

type sourceAuthority struct {
	reader     sourceAuthorityReader
	rpc        *ethclient.Client
	headers    *checkpointHeaders
	projection string
}

func (a sourceAuthority) watermark(ctx context.Context) (int64, error) {
	w, err := a.reader.Watermark(ctx)
	if errors.Is(err, pgx.ErrNoRows) {
		return 0, ErrAccountingSourceUnavailable
	}
	if err != nil {
		return 0, err
	}
	if w.Raw < 0 || w.Raw != w.Typed || w.Fence <= 0 || w.Owner == "" || !w.Alive {
		return 0, ErrAccountingSourceUnavailable
	}
	// Over the bound the source stays where it is: nothing is authorized or
	// checkpointed against it until the shared definition calls it current.
	if w.Source.State != canonicalsource.StateCurrent {
		return 0, &SourceNotCurrentError{Freshness: w.Source}
	}
	return w.Typed, nil
}

func (a sourceAuthority) authorizeFill(ctx context.Context, fill accounting.FillV1) error {
	if err := accounting.ValidateFillV1(fill); err != nil {
		return fmt.Errorf("%w: %v", ErrAccountingAuthority, err)
	}
	watermark, err := a.watermark(ctx)
	if err != nil {
		return err
	}
	height, err := strconv.ParseInt(fill.Position.Height, 10, 64)
	if err != nil {
		return err
	}
	if height > watermark {
		return ErrAccountingSourceUnavailable
	}
	body, err := json.Marshal(fill)
	if err != nil {
		return err
	}
	digest, err := accounting.FillDigest(fill)
	if err != nil {
		return err
	}
	same, err := a.reader.MatchesFill(ctx, fill, digest, body)
	if errors.Is(err, pgx.ErrNoRows) || err == nil && !same {
		return ErrAccountingAuthority
	}
	return err
}

func (a sourceAuthority) authorizePublication(ctx context.Context, p accounting.PublicationV1) error {
	body, err := accounting.CanonicalPublicationV1(p)
	if err != nil {
		return err
	}
	if len(p.Positions) != 1 || p.Positions[0].ProjectionVersion != a.projection {
		return ErrAccountingAuthority
	}
	position, err := json.Marshal(p.Positions[0])
	if err != nil {
		return err
	}
	same, err := a.reader.MatchesPublication(ctx, p, body, position)
	if errors.Is(err, pgx.ErrNoRows) || err == nil && !same {
		return ErrAccountingAuthority
	}
	return err
}

func (a sourceAuthority) checkpoint(ctx context.Context, p accounting.PublicationV1) (engine.SeriesCheckpoint, error) {
	watermark, err := a.watermark(ctx)
	if err != nil {
		return engine.SeriesCheckpoint{}, err
	}
	head, err := a.reader.Head(ctx, p.Fill.PoolAddress)
	if err != nil {
		return engine.SeriesCheckpoint{}, err
	}
	sequence, err := strconv.ParseInt(p.Positions[0].Sequence, 10, 64)
	if err != nil {
		return engine.SeriesCheckpoint{}, err
	}
	if sequence != head {
		prior, err := a.reader.Clock(ctx, p.Fill.PoolAddress)
		if errors.Is(err, pgx.ErrNoRows) {
			err = nil
		}
		prior.HasGaps = true
		return prior, err
	}
	var header chainread.Block
	if a.headers != nil {
		header, err = a.headers.checkpoint(watermark)
	} else {
		bounded, cancel := context.WithTimeout(ctx, 2*time.Second)
		defer cancel()
		header, err = (chainread.Reader{RPC: a.rpc}).Block(bounded, watermark)
	}
	if err != nil {
		return engine.SeriesCheckpoint{}, err
	}
	expected, err := a.reader.BlockHash(ctx, watermark)
	if err != nil {
		return engine.SeriesCheckpoint{}, err
	}
	if watermark < 0 || header.Hash != expected {
		return engine.SeriesCheckpoint{}, ErrAccountingAuthority
	}
	return engine.SeriesCheckpoint{Height: uint64(watermark), Timestamp: header.Time}, nil
}

type postgresSourceAuthority struct {
	tx      pgx.Tx
	queries sourcebootstrap.Querier
	config  SourceVerifiedAccountingConfig
}

func (r postgresSourceAuthority) queryRow(ctx context.Context, sql string, args ...any) pgx.Row {
	if r.queries != nil {
		return r.queries.QueryRow(ctx, sql, args...)
	}
	return r.tx.QueryRow(ctx, sql, args...)
}

// QueryRow lets the shared freshness reader use the authority's transaction
// or querier, so both readings come from one snapshot where there is one.
func (r postgresSourceAuthority) QueryRow(ctx context.Context, sql string, args ...any) pgx.Row {
	return r.queryRow(ctx, sql, args...)
}

func (r postgresSourceAuthority) Watermark(ctx context.Context) (w sourceWatermark, err error) {
	err = r.queryRow(ctx, `SELECT w.raw_complete_height,w.typed_complete_height,l.fence_token,l.owner_instance,l.expires_at>clock_timestamp() FROM indexer.indexer_ingest_watermarks_v1 w JOIN indexer.indexer_ingest_leases_v1 l USING(chain_id,stream_id) WHERE w.chain_id=125 AND w.stream_id=$1`, r.config.SourceStream).Scan(&w.Raw, &w.Typed, &w.Fence, &w.Owner, &w.Alive)
	if err != nil {
		return
	}
	cfg, err := canonicalSourceConfig()
	if err != nil {
		return w, err
	}
	w.Source, err = canonicalsource.Read(ctx, r, r.config.SourceStream, cfg)
	return
}
func (r postgresSourceAuthority) MatchesFill(ctx context.Context, fill accounting.FillV1, digest accounting.Digest, body []byte) (same bool, err error) {
	height, err := strconv.ParseInt(fill.Position.Height, 10, 64)
	if err != nil {
		return false, err
	}
	transactionIndex, err := strconv.ParseInt(fill.Position.TransactionIndex, 10, 64)
	if err != nil {
		return false, err
	}
	logIndex, err := strconv.ParseInt(fill.Position.LogIndex, 10, 64)
	if err != nil {
		return false, err
	}
	err = r.queryRow(ctx, `SELECT f.source_fact_digest=$2 AND f.payload=$3::jsonb AND f.pool_address=$4 AND r.height=$5 AND r.transaction_index=$6 AND r.block_hash=$7 AND r.emitter=$8 AND c.block_hash=r.block_hash AND c.fetch_complete AND c.required_decode_complete AND EXISTS(WITH bounds AS MATERIALIZED (SELECT r.height::bigint height) SELECT 1 FROM indexer.indexer_ingest_commits_v1 a WHERE a.chain_id=125 AND a.stream_id=$9 AND a.previous_height<(SELECT height FROM bounds) AND a.last_complete_height>=(SELECT height FROM bounds) AND numrange(least(a.previous_height,a.last_complete_height)::numeric,greatest(a.previous_height,a.last_complete_height)::numeric,'[]') @> r.height::numeric) FROM indexer.indexer_accounting_fills_v1 f JOIN indexer.indexer_raw_logs_v1 r ON r.chain_id=f.chain_id AND r.transaction_hash=f.transaction_hash AND r.log_index=f.log_index JOIN indexer.indexer_block_completeness_v1 c ON c.chain_id=r.chain_id AND c.stream_id=$9 AND c.height=r.height WHERE f.source_fill_id=$1 AND f.chain_id=125 AND f.transaction_hash=$10 AND f.log_index=$11`, fill.SourceFillID, string(digest), body, fill.PoolAddress, height, transactionIndex, fill.Position.BlockHash, fill.ActualEmitter, r.config.SourceStream, fill.Position.TransactionHash, logIndex).Scan(&same)
	return
}
func (r postgresSourceAuthority) MatchesPublication(ctx context.Context, p accounting.PublicationV1, body, position []byte) (same bool, err error) {
	sequence, err := strconv.ParseInt(p.Positions[0].Sequence, 10, 64)
	if err != nil {
		return false, err
	}
	q := pgx.Identifier{r.config.SourcePartitionSchema}.Sanitize()
	err = r.queryRow(ctx, `SELECT p.payload=$2::jsonb AND EXISTS(SELECT 1 FROM `+q+`.indexer_market_partition_positions_v1 s WHERE s.projection_version=$3 AND s.partition_kind='market' AND s.partition_key=$4 AND s.sequence=$5 AND s.position=$6) FROM indexer.indexer_accounting_publications_v1 p WHERE p.publication_id=$1`, p.PublicationID, body, p.Positions[0].ProjectionVersion, p.Positions[0].PartitionKey, sequence, position).Scan(&same)
	return
}
func (r postgresSourceAuthority) Head(ctx context.Context, pool string) (head int64, err error) {
	q := pgx.Identifier{r.config.SourcePartitionSchema}.Sanitize()
	err = r.queryRow(ctx, `SELECT COALESCE(max(sequence),0) FROM `+q+`.indexer_market_partition_positions_v1 WHERE projection_version=$1 AND partition_kind='market' AND partition_key=$2`, r.config.ProjectionVersion, "125:"+pool).Scan(&head)
	return
}
func (r postgresSourceAuthority) Clock(ctx context.Context, pool string) (clock engine.SeriesCheckpoint, err error) {
	err = r.queryRow(ctx, `SELECT watermark_height,watermark_timestamp,has_gaps FROM `+r.config.Exact.Schema+`.chart_series_clock WHERE chain_id='125' AND pool=$1`, pool).Scan(&clock.Height, &clock.Timestamp, &clock.HasGaps)
	return
}
func (r postgresSourceAuthority) BlockHash(ctx context.Context, height int64) (hash string, err error) {
	if r.tx != nil && r.queries == nil {
		hash, _, err = engine.CompleteBlock(ctx, r.tx, r.config.SourceStream, height)
		return
	}
	err = r.queryRow(ctx, `SELECT block_hash FROM indexer.indexer_block_completeness_v1 WHERE chain_id=125 AND stream_id=$1 AND height=$2 AND fetch_complete AND required_decode_complete`, r.config.SourceStream, height).Scan(&hash)
	return
}

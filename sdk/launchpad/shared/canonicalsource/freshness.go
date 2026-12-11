// Package canonicalsource is the one shared definition of canonical source
// freshness: whether the indexer's typed height is close enough to the newest
// healthy committed head for a consumer to serve canonical data.
//
// Both heights are read in SQL from rows the indexer already writes, through
// the reviewed read views of the indexer schema, in one statement so they
// come from one snapshot:
//
//   - indexer.indexer_ingest_watermarks_v1: the stream's typed_complete_height;
//   - indexer.indexer_committed_heads_v2: the newest committed head whose
//     integrity is healthy;
//   - indexer.indexer_block_completeness_v1: when the typed height completed;
//   - indexer.indexer_ingest_leases_v1: whether an indexer holds the stream.
//
// No chain node is called: a gate built on Read depends only on the database.
//
// Lag in blocks is the newest healthy head minus the typed height (zero when
// the head has not yet reached the typed height). The state is
//
//   - unavailable when the stream has no typed watermark, there is no healthy
//     committed head, or no unexpired ingest lease exists for the stream;
//   - behind when the lag exceeds CANONICAL_MAX_LAG_BLOCKS, or when the lag
//     exceeds StallLagBlocks and the typed height completed more than
//     CANONICAL_STALL_SECONDS ago (or has no completion row), meaning the
//     indexer has stopped moving;
//   - current otherwise.
//
// Time is the database clock, so consumer clock skew does not move the
// stall window.
package canonicalsource

import (
	"context"
	"errors"
	"fmt"
	"strconv"

	"github.com/jackc/pgx/v5"
)

// ChainID is the chain whose canonical source is read.
const ChainID = 125

// Settings and their defaults.
const (
	// EnvMaxLagBlocks bounds the lag, in blocks, a current source may have.
	EnvMaxLagBlocks = "CANONICAL_MAX_LAG_BLOCKS"
	// EnvStallSeconds is how long the typed height may stay unchanged while
	// the source is more than StallLagBlocks behind.
	EnvStallSeconds = "CANONICAL_STALL_SECONDS"

	// DefaultMaxLagBlocks is about ten minutes of chain time.
	DefaultMaxLagBlocks int64 = 1400
	// DefaultStallSeconds is the default stall window.
	DefaultStallSeconds int64 = 120
	// StallLagBlocks is the lag at or below which an old completion is not
	// treated as a stall (the head may simply not have moved).
	StallLagBlocks int64 = 4
)

// State is the freshness verdict.
type State string

// Freshness states.
const (
	StateCurrent     State = "current"
	StateBehind      State = "behind"
	StateUnavailable State = "unavailable"
)

// Freshness is one reading of the canonical source.
type Freshness struct {
	// TypedHeight is the stream's typed_complete_height (zero without one).
	TypedHeight int64 `json:"typedHeight"`
	// HeadHeight is the newest healthy committed head (zero without one).
	HeadHeight int64 `json:"headHeight"`
	// LagBlocks is HeadHeight minus TypedHeight, never negative, and zero
	// unless both heights exist.
	LagBlocks int64 `json:"lagBlocks"`
	// LeaseAlive reports an unexpired ingest lease for the stream.
	LeaseAlive bool  `json:"leaseAlive"`
	State      State `json:"state"`
}

// Config holds the freshness bounds.
type Config struct {
	MaxLagBlocks int64
	StallSeconds int64
}

// Validate rejects bounds that are not positive.
func (c Config) Validate() error {
	if c.MaxLagBlocks <= 0 {
		return fmt.Errorf("canonicalsource: %s must be a positive integer", EnvMaxLagBlocks)
	}
	if c.StallSeconds <= 0 {
		return fmt.Errorf("canonicalsource: %s must be a positive integer", EnvStallSeconds)
	}
	return nil
}

// ConfigFromEnv reads CANONICAL_MAX_LAG_BLOCKS and CANONICAL_STALL_SECONDS
// through getenv; an unset or empty setting takes its default.
func ConfigFromEnv(getenv func(string) string) (Config, error) {
	cfg := Config{MaxLagBlocks: DefaultMaxLagBlocks, StallSeconds: DefaultStallSeconds}
	for _, setting := range []struct {
		key  string
		into *int64
	}{{EnvMaxLagBlocks, &cfg.MaxLagBlocks}, {EnvStallSeconds, &cfg.StallSeconds}} {
		raw := getenv(setting.key)
		if raw == "" {
			continue
		}
		value, err := strconv.ParseInt(raw, 10, 64)
		if err != nil || value <= 0 {
			return Config{}, fmt.Errorf("canonicalsource: %s must be a positive integer", setting.key)
		}
		*setting.into = value
	}
	return cfg, cfg.Validate()
}

// Querier is the read surface Read needs (a pool, connection or transaction).
type Querier interface {
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
}

// freshnessSQL reads every input in one statement. It always returns one row;
// it names only the view columns every consumer runtime role is granted.
const freshnessSQL = `SELECT
 w.typed_complete_height,
 (SELECT h.height::bigint FROM indexer.indexer_committed_heads_v2 h
   WHERE h.chain_id=$1 AND h.integrity='healthy' ORDER BY h.height DESC LIMIT 1),
 EXISTS(SELECT 1 FROM indexer.indexer_ingest_leases_v1 l
   WHERE l.chain_id=$1 AND l.stream_id=$2 AND l.expires_at>clock_timestamp()),
 COALESCE((SELECT b.completed_at<clock_timestamp()-make_interval(secs=>$3::double precision)
   FROM indexer.indexer_block_completeness_v1 b
   WHERE b.chain_id=$1 AND b.stream_id=$2 AND b.height=w.typed_complete_height), true)
FROM (SELECT 1) AS one
LEFT JOIN indexer.indexer_ingest_watermarks_v1 w ON w.chain_id=$1 AND w.stream_id=$2`

// Read returns the freshness of the canonical source for stream. An error
// (invalid input or a failed query) comes with an unavailable reading, so a
// gate that ignores the error still fails closed.
func Read(ctx context.Context, q Querier, stream string, cfg Config) (Freshness, error) {
	unavailable := Freshness{State: StateUnavailable}
	if err := cfg.Validate(); err != nil {
		return unavailable, err
	}
	if q == nil {
		return unavailable, errors.New("canonicalsource: no database")
	}
	if stream == "" {
		return unavailable, errors.New("canonicalsource: stream is required")
	}
	var (
		typed, head *int64
		leaseAlive  bool
		stale       bool
	)
	if err := q.QueryRow(ctx, freshnessSQL, ChainID, stream, cfg.StallSeconds).Scan(&typed, &head, &leaseAlive, &stale); err != nil {
		return unavailable, fmt.Errorf("canonicalsource: read freshness: %w", err)
	}
	return evaluate(typed, head, leaseAlive, stale, cfg), nil
}

func evaluate(typed, head *int64, leaseAlive, stale bool, cfg Config) Freshness {
	f := Freshness{LeaseAlive: leaseAlive, State: StateUnavailable}
	if typed != nil {
		f.TypedHeight = *typed
	}
	if head != nil {
		f.HeadHeight = *head
	}
	if typed == nil || head == nil {
		return f
	}
	if *head > *typed {
		f.LagBlocks = *head - *typed
	}
	switch {
	case !leaseAlive:
		f.State = StateUnavailable
	case f.LagBlocks > cfg.MaxLagBlocks:
		f.State = StateBehind
	case f.LagBlocks > StallLagBlocks && stale:
		f.State = StateBehind
	default:
		f.State = StateCurrent
	}
	return f
}

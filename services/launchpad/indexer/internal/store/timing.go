package store

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

// CommitStats belongs to a single synchronous canonical commit.
type CommitStats struct {
	FenceWait  time.Duration
	RoundTrips int
}

type commitStatsKey struct{}

func WithCommitStats(ctx context.Context, stats *CommitStats) context.Context {
	return context.WithValue(ctx, commitStatsKey{}, stats)
}

// Count logical statement round trips, including the epoch checks and the
// projection's queries. Transaction control and driver prepares are excluded.
type countingTx struct {
	pgx.Tx
	stats *CommitStats
}

func (t countingTx) Exec(ctx context.Context, sql string, args ...any) (pgconn.CommandTag, error) {
	t.stats.RoundTrips++
	return t.Tx.Exec(ctx, sql, args...)
}
func (t countingTx) Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error) {
	t.stats.RoundTrips++
	return t.Tx.Query(ctx, sql, args...)
}
func (t countingTx) QueryRow(ctx context.Context, sql string, args ...any) pgx.Row {
	t.stats.RoundTrips++
	return t.Tx.QueryRow(ctx, sql, args...)
}

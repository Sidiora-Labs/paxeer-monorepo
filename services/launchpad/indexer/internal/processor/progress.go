package processor

import (
	"log/slog"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/core/indexer/internal/receipt"
)

// progressLogInterval is the shortest time between two progress lines.
const progressLogInterval = 10 * time.Second

// commitProgress gathers committed ranges into at most one info line per
// progressLogInterval, so the ingest rate can be read from the log: the range
// committed since the previous line, its block count and wall milliseconds,
// and the node requests, repeated requests and rate-limit refusals of the
// qualification transport in that time.
type commitProgress struct {
	since    time.Time
	from, to int64
	blocks   int64
	failed   int
	base     receipt.TransportCounters
	now      func() time.Time
	counters func() receipt.TransportCounters
}

func newCommitProgress() *commitProgress {
	c := &commitProgress{now: time.Now, counters: receipt.ReadTransportCounters}
	c.since = c.now()
	c.base = c.counters()
	return c
}

// failedBatch counts a batch that failed since the previous line.
func (c *commitProgress) failedBatch() { c.failed++ }

// committed records the committed range [from, to] and logs when the interval
// has passed since the previous line.
func (c *commitProgress) committed(logger *slog.Logger, from, to int64) {
	if to < from {
		return
	}
	if c.blocks == 0 {
		c.from = from
	}
	c.to = to
	c.blocks += to - from + 1
	now := c.now()
	elapsed := now.Sub(c.since)
	if elapsed < progressLogInterval {
		return
	}
	counters := c.counters()
	if logger != nil {
		logger.Info("canonical range committed",
			slog.Int64("from", c.from), slog.Int64("to", c.to), slog.Int64("blocks", c.blocks),
			slog.Int64("ms", elapsed.Milliseconds()),
			slog.Uint64("requests", counters.Requests-c.base.Requests),
			slog.Uint64("retries", counters.Retries-c.base.Retries),
			slog.Uint64("rateLimited", counters.Throttled-c.base.Throttled),
			slog.Uint64("inconsistentAnswers", counters.Inconsistent-c.base.Inconsistent),
			slog.Int("failedBatches", c.failed))
	}
	c.since, c.base, c.blocks, c.failed = now, counters, 0, 0
}

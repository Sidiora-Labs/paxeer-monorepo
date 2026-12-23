package processor

import (
	"context"
	"log/slog"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/core/indexer/internal/source"
	"github.com/Sidiora-Technologies/KindleLaunch/core/indexer/internal/store"
)

type passKey struct{}

type passParts struct {
	total, head, headWrite, lease, blocksLogs, receipts, commit, publication time.Duration
	roundTrips                                                               int
}

func (p *passParts) add(q passParts) {
	p.total += q.total
	p.head += q.head
	p.headWrite += q.headWrite
	p.lease += q.lease
	p.blocksLogs += q.blocksLogs
	p.receipts += q.receipts
	p.commit += q.commit
	p.publication += q.publication
	p.roundTrips += q.roundTrips
}

func (p passParts) fields() []any {
	other := p.total - p.head - p.lease - p.blocksLogs - p.receipts - p.commit - p.publication
	return []any{
		"passMs", p.total.Milliseconds(), "headMs", p.head.Milliseconds(), "headWriteMs", p.headWrite.Milliseconds(), "leaseMs", p.lease.Milliseconds(),
		"blocksLogsMs", p.blocksLogs.Milliseconds(), "receiptsPinnedMs", p.receipts.Milliseconds(),
		"commitMs", p.commit.Milliseconds(), "commitRoundTrips", p.roundTrips,
		"publicationMs", p.publication.Milliseconds(), "otherMs", other.Milliseconds(),
	}
}

type passSample struct {
	passParts
	from, blocks, waiting   int64
	limitBefore, limitAfter int
}

func (p passSample) fields() []any {
	return append(p.passParts.fields(), "from", p.from, "blocks", p.blocks, "waiting", p.waiting,
		"limitBefore", p.limitBefore, "limitAfter", p.limitAfter)
}

// Run owns one sample at a time. fetchQualifiedWithLease joins the reader
// before the loop inspects its measurements or reuses the sample.
type passTimes struct {
	passSample
	start time.Time
	reads source.LiveReadTimes
	db    store.CommitStats
}

func (t *passTimes) context(ctx context.Context) context.Context {
	ctx = context.WithValue(ctx, passKey{}, t)
	return source.WithLiveReadTimes(ctx, &t.reads)
}

func passFrom(ctx context.Context) *passTimes {
	times, _ := ctx.Value(passKey{}).(*passTimes)
	return times
}

type passWindow struct {
	sum                        passParts
	slowest                    passSample
	passes, batchPasses, limit int
	maxWaiting                 int64
}

// End a pass before any polling or retry sleep. Early exits also reach
// finishPass, so clear start after recording to avoid counting twice.
func (c *commitProgress) record(logger *slog.Logger, t *passTimes, limit int) {
	if t.start.IsZero() {
		return
	}
	now := c.now()
	t.total = now.Sub(t.start)
	t.start = time.Time{}
	t.limitAfter = limit
	t.blocksLogs = t.reads.Blocks
	t.lease += t.db.FenceWait
	t.roundTrips = t.db.RoundTrips
	w := &c.window
	w.passes++
	if t.blocks > 0 {
		w.batchPasses++
	}
	w.sum.add(t.passParts)
	w.limit = limit
	w.maxWaiting = max(w.maxWaiting, t.waiting)
	if t.total > w.slowest.total {
		w.slowest = t.passSample
	}
	if t.total > time.Second && logger != nil && (c.lastWarning.IsZero() || now.Sub(c.lastWarning) >= time.Second) {
		c.lastWarning = now
		logger.Warn("slow canonical pass", t.fields()...)
	}
}

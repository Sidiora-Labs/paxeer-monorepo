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
	total, head, headWrite, lease, blocksLogs, receipts, commit, publication                               time.Duration
	authority, readBatch, recoverMarkets, rehydrate, pinsWall, warmSlots, discover, checks, qualifiedBatch time.Duration
	clientSlotWait, longestRequest                                                                         time.Duration
	nodeRequests, retries                                                                                  int
	longestRequestMethod                                                                                   string
	roundTrips                                                                                             int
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
	p.authority += q.authority
	p.readBatch += q.readBatch
	p.recoverMarkets += q.recoverMarkets
	p.rehydrate += q.rehydrate
	p.pinsWall += q.pinsWall
	p.warmSlots += q.warmSlots
	p.discover += q.discover
	p.checks += q.checks
	p.qualifiedBatch += q.qualifiedBatch
	p.clientSlotWait += q.clientSlotWait
	p.nodeRequests += q.nodeRequests
	p.retries += q.retries
	if q.longestRequest > p.longestRequest {
		p.longestRequest, p.longestRequestMethod = q.longestRequest, q.longestRequestMethod
	}
	p.roundTrips += q.roundTrips
}

func (p passParts) fields() []any {
	other := p.total - p.head - p.lease - p.blocksLogs - p.receipts - p.commit - p.publication
	return []any{
		"passMs", p.total.Milliseconds(), "headMs", p.head.Milliseconds(), "headWriteMs", p.headWrite.Milliseconds(), "leaseMs", p.lease.Milliseconds(),
		"blocksLogsMs", p.blocksLogs.Milliseconds(), "receiptsPinnedMs", p.receipts.Milliseconds(),
		"commitMs", p.commit.Milliseconds(), "commitRoundTrips", p.roundTrips,
		"publicationMs", p.publication.Milliseconds(), "otherMs", other.Milliseconds(),
		"authorityMs", p.authority.Milliseconds(), "readBatchMs", p.readBatch.Milliseconds(), "recoverMarketsMs", p.recoverMarkets.Milliseconds(),
		"rehydrateMs", p.rehydrate.Milliseconds(), "pinsWallMs", p.pinsWall.Milliseconds(), "warmSlotsMs", p.warmSlots.Milliseconds(),
		"discoverMs", p.discover.Milliseconds(), "checksMs", p.checks.Milliseconds(), "qualifiedBatchMs", p.qualifiedBatch.Milliseconds(),
		"nodeRequests", p.nodeRequests, "retries", p.retries, "clientSlotWaitMs", p.clientSlotWait.Milliseconds(),
		"longestRequestMs", p.longestRequest.Milliseconds(), "longestRequestMethod", p.longestRequestMethod,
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
	reads := t.reads.Snapshot()
	t.blocksLogs = reads.Blocks
	t.authority = reads.Authority
	t.readBatch = reads.ReadBatch
	t.recoverMarkets = reads.RecoverMarkets
	t.rehydrate = reads.Rehydrate
	t.pinsWall = reads.PinsWall
	t.warmSlots = reads.WarmSlots
	t.discover = reads.Discover
	t.checks = reads.Checks
	t.qualifiedBatch = reads.QualifiedBatch
	t.clientSlotWait = reads.ClientSlotWait
	t.nodeRequests = reads.NodeRequests
	t.retries = reads.Retries
	t.longestRequest = reads.LongestRequest
	t.longestRequestMethod = reads.LongestRequestMethod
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

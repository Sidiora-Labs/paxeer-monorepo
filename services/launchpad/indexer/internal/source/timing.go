package source

import (
	"context"
	"sync"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/core/indexer/internal/receipt"
)

// LiveReadTimes records block/log wall time, including discovery refetches.
// The processor attributes the remainder to qualification after both views join.
type LiveReadTimes struct {
	mu                                                      sync.Mutex
	Blocks, Authority, ReadBatch, RecoverMarkets, Rehydrate time.Duration
	PinsWall, WarmSlots, Discover, Checks, QualifiedBatch   time.Duration
	ClientSlotWait                                          time.Duration
	NodeRequests, Retries                                   int
	LongestRequest                                          time.Duration
	LongestRequestMethod                                    string
}

type LiveReadSnapshot struct {
	Blocks, Authority, ReadBatch, RecoverMarkets, Rehydrate time.Duration
	PinsWall, WarmSlots, Discover, Checks, QualifiedBatch   time.Duration
	ClientSlotWait                                          time.Duration
	NodeRequests, Retries                                   int
	LongestRequest                                          time.Duration
	LongestRequestMethod                                    string
}

var _ receipt.ReadTiming = (*LiveReadTimes)(nil)

func (t *LiveReadTimes) RecordReadPart(name string, d time.Duration) {
	if t == nil {
		return
	}
	t.mu.Lock()
	defer t.mu.Unlock()
	switch name {
	case "blocksLogs":
		t.Blocks += d
	case "authority":
		t.Authority += d
	case "readBatch":
		t.ReadBatch += d
	case "recoverMarkets":
		t.RecoverMarkets += d
	case "rehydrate":
		t.Rehydrate += d
	case "pinsWall":
		t.PinsWall += d
	case "warmSlots":
		t.WarmSlots += d
	case "discover":
		t.Discover += d
	case "checks":
		t.Checks += d
	case "qualifiedBatch":
		t.QualifiedBatch += d
	}
}

func (t *LiveReadTimes) RecordNodeRequest(method string, d time.Duration) {
	if t == nil {
		return
	}
	t.mu.Lock()
	defer t.mu.Unlock()
	t.NodeRequests++
	if d > t.LongestRequest {
		t.LongestRequest, t.LongestRequestMethod = d, method
	}
}

func (t *LiveReadTimes) RecordRetry() {
	if t == nil {
		return
	}
	t.mu.Lock()
	t.Retries++
	t.mu.Unlock()
}

func (t *LiveReadTimes) RecordClientSlotWait(d time.Duration) {
	if t == nil || d <= 0 {
		return
	}
	t.mu.Lock()
	t.ClientSlotWait += d
	t.mu.Unlock()
}

func (t *LiveReadTimes) Snapshot() LiveReadSnapshot {
	if t == nil {
		return LiveReadSnapshot{}
	}
	t.mu.Lock()
	defer t.mu.Unlock()
	return LiveReadSnapshot{
		Blocks: t.Blocks, Authority: t.Authority, ReadBatch: t.ReadBatch, RecoverMarkets: t.RecoverMarkets,
		Rehydrate: t.Rehydrate, PinsWall: t.PinsWall, WarmSlots: t.WarmSlots, Discover: t.Discover,
		Checks: t.Checks, QualifiedBatch: t.QualifiedBatch, ClientSlotWait: t.ClientSlotWait,
		NodeRequests: t.NodeRequests, Retries: t.Retries, LongestRequest: t.LongestRequest,
		LongestRequestMethod: t.LongestRequestMethod,
	}
}

func RecordReadPart(ctx context.Context, name string, duration time.Duration) {
	if times, _ := ctx.Value(liveTimesKey{}).(*LiveReadTimes); times != nil {
		times.RecordReadPart(name, duration)
	}
}

type liveTimesKey struct{}

type headWriteKey struct{}

func WithLiveReadTimes(ctx context.Context, times *LiveReadTimes) context.Context {
	return receipt.WithReadTiming(context.WithValue(ctx, liveTimesKey{}, times), times)
}

// WithHeadWriteTiming lets a head source attribute its durable-row write to the
// current processor pass without coupling the source and processor packages.
func WithHeadWriteTiming(ctx context.Context, record func(time.Duration)) context.Context {
	return context.WithValue(ctx, headWriteKey{}, record)
}

func RecordHeadWrite(ctx context.Context, duration time.Duration) {
	if record, _ := ctx.Value(headWriteKey{}).(func(time.Duration)); record != nil {
		record(duration)
	}
}

package source

import (
	"context"
	"time"
)

// LiveReadTimes records block/log wall time, including discovery refetches.
// The processor attributes the remainder to qualification after both views join.
type LiveReadTimes struct {
	Blocks time.Duration
}

type liveTimesKey struct{}

type headWriteKey struct{}

func WithLiveReadTimes(ctx context.Context, times *LiveReadTimes) context.Context {
	return context.WithValue(ctx, liveTimesKey{}, times)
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

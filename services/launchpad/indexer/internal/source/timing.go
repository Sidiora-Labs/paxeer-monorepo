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

func WithLiveReadTimes(ctx context.Context, times *LiveReadTimes) context.Context {
	return context.WithValue(ctx, liveTimesKey{}, times)
}

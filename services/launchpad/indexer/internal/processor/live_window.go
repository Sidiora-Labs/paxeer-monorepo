package processor

import (
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/core/indexer/internal/source"
)

// A small head-clipped batch says little about the throughput of a full
// range. Keep retry limits separate from the cost of successful passes.
type liveWindow struct {
	samples [16]passCost
	next    int
}

type passCost struct {
	blocks        int
	elapsed, head time.Duration
}

func (w *liveWindow) completed(blocks, limit int, elapsed, head, budget time.Duration) int {
	if elapsed > budget {
		return max(1, blocks/2)
	}
	w.samples[w.next] = passCost{blocks, elapsed, head}
	w.next = (w.next + 1) % len(w.samples)

	// Fit elapsed = fixed + blocks * marginal by least squares. Head
	// observations are part of elapsed. Only use the header-wave estimate
	// until we have enough variation to separate fixed from marginal cost.
	var n, x, y, xx, xy, heads float64
	largest := 0
	for _, p := range w.samples {
		if p.blocks == 0 {
			continue
		}
		b, t := float64(p.blocks), float64(p.elapsed)
		n++
		x += b
		y += t
		xx += b * b
		xy += b * t
		heads += float64(p.head)
		largest = max(largest, p.blocks)
	}
	limit = min(limit, 64) // PinLive's hard bound
	if n < 4 {
		return limit
	}
	variance := n*xx - x*x
	if variance == 0 {
		return min(limit, max(largest, source.LiveRangeLimit(budget, time.Duration(heads/n))))
	}
	marginal := (n*xy - x*y) / variance
	if marginal <= 0 {
		return limit
	}
	fixed := max(0, (y-marginal*x)/n)
	// A negative intercept means the constrained fit passes through zero.
	if fixed == 0 {
		marginal = xy / xx
	}
	capacity := (float64(budget) - fixed) / marginal
	if capacity >= float64(limit) {
		return limit
	}
	// Never let noise on small samples rule out a demonstrated success.
	return min(limit, max(largest, int(capacity)))
}

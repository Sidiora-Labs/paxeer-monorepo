package processor

import (
	"context"
	"errors"
	"log/slog"
	"sync"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/core/indexer/internal/store"
)

const (
	completenessWarmChunkMin int64 = 32
	completenessWarmChunkMax int64 = 2048
	completenessWarmChunk    int64 = 512
	completenessReadTimeout        = 750 * time.Millisecond
	completenessRetryMax           = 30 * time.Second
	completenessChunkPause         = 20 * time.Millisecond
)

type completeRun struct {
	owner string
	fence int64
	lo    int64
	hi    int64
	valid bool
}

// completenessRuns contains only heights observed in committed rows. It is
// deliberately process-local and is discarded on every lease/fence change.
type completenessRuns struct {
	mu   sync.RWMutex
	runs map[string]completeRun
}

func newCompletenessRuns() *completenessRuns {
	return &completenessRuns{runs: make(map[string]completeRun)}
}

func (r *completenessRuns) reset(stream, owner string, fence int64) {
	r.mu.Lock()
	defer r.mu.Unlock()
	delete(r.runs, stream)
	if stream != "" && owner != "" && fence > 0 {
		r.runs[stream] = completeRun{owner: owner, fence: fence}
	}
}

func (r *completenessRuns) invalidate(stream string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	delete(r.runs, stream)
}

func (r *completenessRuns) snapshot(stream, owner string, fence int64) (completeRun, bool) {
	r.mu.RLock()
	defer r.mu.RUnlock()
	run, ok := r.runs[stream]
	if !ok || !run.valid || run.owner != owner || run.fence != fence {
		return completeRun{}, false
	}
	return run, true
}

func (r *completenessRuns) observe(stream, owner string, fence int64, blocks []store.BlockCompleteness) {
	if stream == "" || owner == "" || fence <= 0 || len(blocks) == 0 {
		return
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	run, ok := r.runs[stream]
	if ok && (run.owner != owner || run.fence != fence) {
		return
	}
	if !ok {
		run = completeRun{owner: owner, fence: fence}
	}
	for _, block := range blocks {
		if !block.FetchComplete || !block.RequiredDecodeComplete || block.Height < 0 {
			continue
		}
		if !run.valid {
			run.lo, run.hi, run.valid = block.Height, block.Height, true
			continue
		}
		if block.Height == run.hi+1 {
			run.hi = block.Height
		} else if block.Height == run.lo-1 {
			run.lo = block.Height
		}
	}
	r.runs[stream] = run
}

func (r *completenessRuns) observeRange(stream, owner string, fence, lo, hi int64) {
	if stream == "" || owner == "" || fence <= 0 || lo < 0 || hi < lo {
		return
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	run, ok := r.runs[stream]
	if ok && (run.owner != owner || run.fence != fence) {
		return
	}
	if !ok {
		run = completeRun{owner: owner, fence: fence}
	}
	if !run.valid {
		run.lo, run.hi, run.valid = lo, hi, true
	} else if (lo <= run.hi && hi >= run.lo) || (lo > run.hi && lo-run.hi == 1) || (hi < run.lo && run.lo-hi == 1) {
		if lo < run.lo {
			run.lo = lo
		}
		if hi > run.hi {
			run.hi = hi
		}
	}
	r.runs[stream] = run
}

func (p *Processor) resetCompletenessRun() {
	if p.completeness != nil {
		p.completeness.reset(p.deps.CanonicalStreamID, p.deps.CanonicalOwner, p.canonicalFence)
	}
}

func (p *Processor) observeCommittedCompleteness(b store.CanonicalBatch) {
	if p.completeness != nil {
		p.completeness.observe(b.StreamID, b.Owner, b.Fence, b.Blocks)
	}
}

func (p *Processor) startCompletenessWarmup(ctx context.Context) {
	reader, ok := p.deps.Store.(interface {
		ReadCompleteHeights(context.Context, int32, string, int64, int64, bool) ([]int64, int64, error)
	})
	if !ok || p.completeness == nil || p.canonicalFence == 0 {
		return
	}
	p.stopCompletenessWarmup()
	workerCtx, cancel := context.WithCancel(ctx)
	done := make(chan struct{})
	p.stopCompleteness = func() { cancel(); <-done }
	stream, owner, fence := p.deps.CanonicalStreamID, p.deps.CanonicalOwner, p.canonicalFence
	go func() {
		defer close(done)
		started := time.Now()
		end, err, watermarkRetries := p.readCompletenessWatermark(workerCtx, stream)
		if err != nil {
			p.logCompletenessFinished(stream, fence, started, end+1, end, 0, 0, "stopped", err)
			return
		}
		chunk := completenessWarmChunk
		chunks, repeated, repeatedTotal := 0, 0, watermarkRetries
		floor := int64(-1)
		reason := "floor"
		rangeLo, rangeHi := end+1, end
		for workerCtx.Err() == nil && end >= 0 {
			if floor >= 0 && end < floor {
				break
			}
			start := end - chunk + 1
			if floor >= 0 && start < floor {
				start = floor
			}
			if start < 0 {
				start = 0
			}
			readStarted := time.Now()
			readCtx, cancelRead := context.WithTimeout(workerCtx, completenessReadTimeout)
			heights, readFloor, readErr := reader.ReadCompleteHeights(readCtx, p.deps.ChainID, stream, start, end, floor < 0)
			cancelRead()
			elapsed := time.Since(readStarted)
			if floor < 0 && readErr == nil {
				floor = readFloor
				if floor < 0 {
					reason = "no-creations"
					break
				}
			}
			if readErr != nil {
				if workerCtx.Err() != nil {
					reason = "stopped"
					break
				}
				repeated++
				repeatedTotal++
				if repeated == 1 {
					p.deps.Logger.Warn("completeness warmup read repeated", slog.String("stream", stream), slog.String("err", readErr.Error()))
				}
				if errors.Is(readErr, context.DeadlineExceeded) || elapsed >= completenessReadTimeout {
					chunk /= 2
					if chunk < completenessWarmChunkMin {
						chunk = completenessWarmChunkMin
					}
				}
				if !waitCompletenessRetry(workerCtx, retryDelay(repeated)) {
					reason = "stopped"
					break
				}
				continue
			}
			repeated = 0
			chunks++
			if elapsed < completenessReadTimeout/2 && chunk < completenessWarmChunkMax {
				chunk *= 2
				if chunk > completenessWarmChunkMax {
					chunk = completenessWarmChunkMax
				}
			}
			lo, hi := contiguousSuffix(heights, end)
			if lo > hi {
				reason = "hole"
				break
			}
			if workerCtx.Err() != nil {
				reason = "stopped"
				break
			}
			p.completeness.observeRange(stream, owner, fence, lo, hi)
			if observed, ok := p.completeness.snapshot(stream, owner, fence); ok {
				if observed.lo < rangeLo {
					rangeLo = observed.lo
				}
				if observed.hi > rangeHi {
					rangeHi = observed.hi
				}
				end = observed.lo - 1
			} else {
				end = lo - 1
			}
			if lo > start {
				reason = "hole"
				break
			}
			if lo <= floor {
				break
			}
			if !waitCompletenessRetry(workerCtx, completenessChunkPause) {
				reason = "stopped"
				break
			}
		}
		if workerCtx.Err() != nil {
			reason = "stopped"
		}
		p.logCompletenessFinished(stream, fence, started, rangeLo, rangeHi, chunks, repeatedTotal, reason, nil)
	}()
}

func (p *Processor) readCompletenessWatermark(ctx context.Context, stream string) (int64, error, int) {
	var repeated int
	for ctx.Err() == nil {
		readCtx, cancel := context.WithTimeout(ctx, completenessReadTimeout)
		watermark, err := p.deps.Store.GetCanonicalWatermark(readCtx, p.deps.ChainID, stream)
		cancel()
		if err == nil {
			return watermark, nil, repeated
		}
		if ctx.Err() != nil {
			return 0, ctx.Err(), repeated
		}
		repeated++
		if repeated == 1 {
			p.deps.Logger.Warn("completeness warmup read repeated", slog.String("stream", stream), slog.String("err", err.Error()))
		}
		if !waitCompletenessRetry(ctx, retryDelay(repeated)) {
			return 0, ctx.Err(), repeated
		}
	}
	return 0, ctx.Err(), repeated
}

func retryDelay(attempt int) time.Duration {
	delay := 100 * time.Millisecond
	for i := 1; i < attempt && delay < completenessRetryMax; i++ {
		delay *= 2
	}
	if delay > completenessRetryMax {
		return completenessRetryMax
	}
	return delay
}

func waitCompletenessRetry(ctx context.Context, delay time.Duration) bool {
	timer := time.NewTimer(delay)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return false
	case <-timer.C:
		return true
	}
}

func (p *Processor) logCompletenessFinished(stream string, fence int64, started time.Time, lo, hi int64, chunks, repeated int, reason string, err error) {
	args := []any{slog.String("stream", stream), slog.Int64("fence", fence), slog.Int64("rangeLo", lo), slog.Int64("rangeHi", hi), slog.Int("chunks", chunks), slog.Int("repeatedReads", repeated), slog.Int64("seconds", int64(time.Since(started).Seconds())), slog.String("reason", reason)}
	if err != nil {
		args = append(args, slog.String("err", err.Error()))
	}
	p.deps.Logger.Info("completeness warmup ended", args...)
}

func contiguousSuffix(heights []int64, end int64) (int64, int64) {
	if len(heights) == 0 {
		return 1, 0
	}
	lo, hi := heights[len(heights)-1], heights[len(heights)-1]
	if hi != end {
		return 1, 0
	}
	for i := len(heights) - 2; i >= 0 && heights[i] == lo-1; i-- {
		lo = heights[i]
	}
	return lo, hi
}

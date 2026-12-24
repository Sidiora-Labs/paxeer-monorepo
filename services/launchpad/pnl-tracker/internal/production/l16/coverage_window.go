package l16

import (
	"context"
	"errors"
	"log/slog"
	"sync"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/shared/delivery"
	"github.com/jackc/pgx/v5"
)

type coverageWindow struct {
	mu           sync.Mutex
	low, high    int64
	previousHigh int64
	recountAt    int64
	lowest       int64
	step         int64
	owner        string
	epoch        int64
	downSuccess  time.Duration
	downRetry    time.Duration
}

const defaultCoverageWindowStep int64 = 200000

func (w *coverageWindow) stepSize() int64 {
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.step <= 0 {
		return defaultCoverageWindowStep
	}
	return w.step
}

func (w *coverageWindow) downwardSuccessPause() time.Duration {
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.downSuccess <= 0 {
		return 2 * time.Second
	}
	return w.downSuccess
}

func (w *coverageWindow) downwardRetryPause() time.Duration {
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.downRetry <= 0 {
		return 30 * time.Second
	}
	return w.downRetry
}

func (w *coverageWindow) snapshot() (int64, int64, string, int64) {
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.low, w.high, w.owner, w.epoch
}

func (w *coverageWindow) set(low, high int64, owner string, epoch int64) {
	w.mu.Lock()
	if high > w.high {
		w.previousHigh = w.high
	}
	w.low, w.high, w.owner, w.epoch = low, high, owner, epoch
	if w.recountAt < low || w.recountAt > high {
		w.recountAt = low
	}
	w.mu.Unlock()
}

func (w *coverageWindow) clear() {
	w.mu.Lock()
	w.low, w.high, w.previousHigh, w.recountAt, w.lowest, w.owner, w.epoch = 0, 0, 0, 0, 0, "", 0
	w.mu.Unlock()
}

func (w *coverageWindow) setLowest(lowest int64) {
	w.mu.Lock()
	w.lowest = lowest
	w.mu.Unlock()
}

func (w *coverageWindow) complete() bool {
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.high > 0 && w.low > 0 && w.low <= w.lowest
}

func (a *BaselineAuthority) coverageWindowStep(ctx context.Context) error {
	step := a.coverageWindow.stepSize()
	_, initialHigh, _, _ := a.coverageWindow.snapshot()
	tx, err := a.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	var lowest, watermark int64
	if initialHigh == 0 {
		if err = tx.QueryRow(ctx, `SELECT COALESCE(min(height),0) FROM indexer.indexer_canonical_creations_v1 WHERE height>0`).Scan(&lowest); err != nil {
			return err
		}
	} else {
		a.coverageWindow.mu.Lock()
		lowest = a.coverageWindow.lowest
		a.coverageWindow.mu.Unlock()
	}
	var owner string
	var epoch int64
	if err = tx.QueryRow(ctx, `SELECT LEAST(w.raw_complete_height,w.typed_complete_height),COALESCE(l.owner_instance,''),COALESCE(l.fence_token,0) FROM indexer.indexer_ingest_watermarks_v1 w LEFT JOIN indexer.indexer_ingest_leases_v1 l ON l.chain_id=w.chain_id AND l.stream_id=w.stream_id AND l.expires_at>clock_timestamp() WHERE w.chain_id=125 AND w.stream_id=$1`, a.sourceStream).Scan(&watermark, &owner, &epoch); err != nil {
		return err
	}
	if lowest > 0 {
		a.coverageWindow.setLowest(lowest)
	}
	if lowest <= 0 || watermark <= 0 || owner == "" {
		return delivery.ErrLease
	}
	low, high, oldOwner, oldEpoch := a.coverageWindow.snapshot()
	if oldOwner != owner || oldEpoch != epoch || high > watermark {
		a.coverageWindow.clear()
		low, high = 0, 0
	}
	if high == 0 {
		from := watermark - step + 1
		if from < lowest {
			from = lowest
		}
		if err = countCoverageRange(ctx, tx, a.sourceStream, from, watermark); err != nil {
			return err
		}
		a.coverageWindow.set(from, watermark, owner, epoch)
		low, high = from, watermark
	} else if high < watermark {
		to := high + step
		if to > watermark {
			to = watermark
		}
		if err = countCoverageRange(ctx, tx, a.sourceStream, high+1, to); err != nil {
			return err
		}
		a.coverageWindow.set(low, to, owner, epoch)
	}
	return tx.Commit(ctx)
}

func (a *BaselineAuthority) coverageRecountStep(ctx context.Context) error {
	if a.coverageWindow == nil {
		return nil
	}
	low, high, owner, epoch := a.coverageWindow.snapshot()
	if high == 0 || low > high {
		return nil
	}
	start := low
	a.coverageWindow.mu.Lock()
	if a.coverageWindow.recountAt >= low && a.coverageWindow.recountAt <= high {
		start = a.coverageWindow.recountAt
	}
	a.coverageWindow.mu.Unlock()
	end := start + a.coverageWindow.stepSize() - 1
	if end > high {
		end = high
	}
	tx, err := a.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	if err = countCoverageRange(ctx, tx, a.sourceStream, start, end); err != nil {
		if errors.Is(err, delivery.ErrGap) {
			a.coverageWindow.clear()
		}
		return err
	}
	a.coverageWindow.mu.Lock()
	if a.coverageWindow.low != low || a.coverageWindow.high != high || a.coverageWindow.owner != owner || a.coverageWindow.epoch != epoch {
		a.coverageWindow.mu.Unlock()
		return nil
	}
	if end >= a.coverageWindow.high {
		a.coverageWindow.recountAt = a.coverageWindow.low
	} else {
		a.coverageWindow.recountAt = end + 1
	}
	a.coverageWindow.mu.Unlock()
	return nil
}

func countCoverageRange(ctx context.Context, tx pgx.Tx, stream string, start, end int64) error {
	if start > end {
		return nil
	}
	var complete int64
	if err := tx.QueryRow(ctx, `SELECT count(*) FROM indexer.indexer_block_completeness_v1 c WHERE c.chain_id=125 AND c.stream_id=$1 AND c.height BETWEEN $2 AND $3 AND c.fetch_complete AND c.required_decode_complete AND c.raw_count=(SELECT count(*) FROM indexer.indexer_raw_logs_v1 r WHERE r.chain_id=125 AND r.height=c.height)`, stream, start, end).Scan(&complete); err != nil {
		return err
	}
	if complete != end-start+1 {
		return delivery.ErrGap
	}
	return nil
}

// RunCoverageWindow maintains the proven completeness watermark until ctx ends.
func (a *BaselineAuthority) RunCoverageWindow(ctx context.Context, logger *slog.Logger) {
	tick := time.NewTicker(100 * time.Millisecond)
	defer tick.Stop()
	recount := time.NewTicker(30 * time.Second)
	defer recount.Stop()
	lastUpErr, lastDownErr, lastRecountErr := "", "", ""
	upAfter, downAfter := time.Time{}, time.Time{}
	completeLogged := false
	logError := func(message string, err error, last *string) {
		if logger != nil && err != nil && err.Error() != *last {
			logger.Error(message, slog.Any("err", err))
			*last = err.Error()
		}
	}
	for {
		select {
		case <-ctx.Done():
			return
		case now := <-tick.C:
			if !now.Before(upAfter) {
				if err := a.coverageWindowStep(ctx); err != nil {
					if !errors.Is(err, context.Canceled) {
						logError("coverage window failed", err, &lastUpErr)
					}
					upAfter = now.Add(2 * time.Second)
				} else {
					lastUpErr = ""
					upAfter = now.Add(2 * time.Second)
				}
			}
			if downAfter.IsZero() {
				downAfter = now
			}
			if !now.Before(downAfter) && !a.coverageWindow.complete() {
				if err := a.coverageWindowStepDown(ctx); err != nil {
					if !errors.Is(err, context.Canceled) {
						logError("coverage window downward step failed", err, &lastDownErr)
					}
					downAfter = now.Add(a.coverageWindow.downwardRetryPause())
				} else {
					lastDownErr = ""
					if a.coverageWindow.complete() {
						downAfter = now.Add(a.coverageWindow.downwardRetryPause())
					} else {
						downAfter = now.Add(a.coverageWindow.downwardSuccessPause())
					}
				}
			} else if !now.Before(downAfter) && a.coverageWindow.complete() {
				downAfter = now.Add(a.coverageWindow.downwardRetryPause())
			}
			if a.coverageWindow.complete() {
				if !completeLogged && logger != nil {
					low, high, _, _ := a.coverageWindow.snapshot()
					logger.Info("coverage window complete", slog.Int64("low", low), slog.Int64("high", high))
					completeLogged = true
				}
			} else {
				completeLogged = false
			}
		case <-recount.C:
			if err := a.coverageRecountStep(ctx); err != nil && !errors.Is(err, context.Canceled) {
				if errors.Is(err, delivery.ErrGap) {
					upAfter = time.Now().Add(30 * time.Second)
				}
				logError("coverage window recount failed", err, &lastRecountErr)
			}
		}
	}
}

func (a *BaselineAuthority) coverageWindowStepDown(ctx context.Context) error {
	low, high, owner, epoch := a.coverageWindow.snapshot()
	step := a.coverageWindow.stepSize()
	if low <= 0 {
		return nil
	}
	var lowest int64
	tx, err := a.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	if err = tx.QueryRow(ctx, `SELECT COALESCE(min(height),0) FROM indexer.indexer_canonical_creations_v1 WHERE height>0`).Scan(&lowest); err != nil {
		return err
	}
	a.coverageWindow.setLowest(lowest)
	if lowest <= 0 || low <= lowest {
		return nil
	}
	from := low - step
	if from < lowest {
		from = lowest
	}
	if err = countCoverageRange(ctx, tx, a.sourceStream, from, low-1); err != nil {
		return err
	}
	a.coverageWindow.set(from, high, owner, epoch)
	return nil
}

package projectionstats

import (
	"context"
	"errors"
	"log/slog"
	"time"

	"github.com/jackc/pgx/v5/pgconn"
)

// MarketChange identifies the pool and token affected by a committed event.
type MarketChange struct{ Pool, Token string }

// CommittedRefreshRound catches up holdings and refreshes the real public
// projector until both sources are current.
func CommittedRefreshRound(ctx context.Context, change MarketChange, publish func(context.Context), catchUp func(context.Context) (bool, error), refresh func(context.Context, string, func(PoolRefreshResult)) (PoolRefreshResult, error)) error {
	deadline := time.Now().Add(8 * time.Second)
	backoff := 50 * time.Millisecond
	for {
		// Start holder catch-up beside the market refresh. It may take a full
		// commit, but only one catch-up runs per round and we always await it.
		catchCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
		catchResult := make(chan struct {
			more bool
			err  error
		}, 1)
		go func() {
			more, err := catchUp(catchCtx)
			catchResult <- struct {
				more bool
				err  error
			}{more, err}
		}()
		result, refreshErr := refresh(ctx, change.Pool, func(committed PoolRefreshResult) {
			if committed.Priced || committed.Appended {
				publish(ctx)
			}
		})
		catch := <-catchResult
		cancel()
		more, batchErr := catch.more, catch.err
		if refreshErr != nil && !RetryablePoolRefresh(refreshErr) {
			return refreshErr
		}
		if batchErr != nil && !retryableCommittedError(batchErr) && !RetryablePoolRefresh(batchErr) {
			if result.Pending {
				return errors.Join(refreshErr, batchErr)
			}
			return refreshErr
		}
		if refreshErr == nil && !result.Pending && batchErr == nil && !more {
			return nil
		}
		if time.Now().After(deadline) {
			return errors.New("committed market refresh retry budget exceeded")
		}
		t := time.NewTimer(backoff)
		select {
		case <-ctx.Done():
			t.Stop()
			return ctx.Err()
		case <-t.C:
		}
		if backoff < 500*time.Millisecond {
			backoff *= 2
			if backoff > 500*time.Millisecond {
				backoff = 500 * time.Millisecond
			}
		}
	}
}

func retryableCommittedError(err error) bool {
	if errors.Is(err, context.DeadlineExceeded) {
		return true
	}
	var pgErr *pgconn.PgError
	return errors.As(err, &pgErr) && (pgErr.Code == "55P03" || pgErr.Code == "40001" || pgErr.Code == "40P01")
}

// RefreshCommitted schedules one refresh per pool, with bounded concurrency.
func RefreshCommitted(ctx context.Context, changes <-chan MarketChange, refresh func(context.Context, MarketChange, func(context.Context)) error, notify func(context.Context), recoverRefresh func()) error {
	pending := make(map[string]MarketChange)
	active := make(map[string]bool)
	done := make(chan struct {
		pool string
		err  error
	}, 8)
	start := func() {
		for len(active) < 8 {
			var next MarketChange
			found := false
			for pool, change := range pending {
				if !active[pool] {
					next, found = change, true
					delete(pending, pool)
					active[pool] = true
					break
				}
			}
			if !found {
				return
			}
			go func(change MarketChange) {
				bounded, cancel := context.WithTimeout(ctx, 20*time.Second)
				err := refresh(bounded, change, notify)
				cancel()
				done <- struct {
					pool string
					err  error
				}{change.Pool, err}
			}(next)
		}
	}
	for {
		select {
		case <-ctx.Done():
			return ctx.Err()
		case change := <-changes:
			pending[change.Pool] = change
			start()
		case result := <-done:
			delete(active, result.pool)
			if result.err != nil {
				slog.WarnContext(ctx, "committed market refresh deferred to recovery", slog.Any("error", result.err), "pool", result.pool)
				recoverRefresh()
			}
			start()
		}
	}
}

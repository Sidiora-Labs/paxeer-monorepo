package l16

import (
	"context"
	"errors"
	"log/slog"
	"sync"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/shared/auth"
	"github.com/jackc/pgx/v5"
)

type enrollment struct {
	principal auth.IdentityPrincipal
	requested time.Time
}

type enrollmentQueue struct {
	mu      sync.Mutex
	pending map[string]enrollment
	wake    chan struct{}
}

// Coalesce reads by wallet. Never keep the HTTP request, bearer or cookies.
// Only the worker touches PostgreSQL, and never while holding the mutex.
func (q *enrollmentQueue) schedule(p auth.IdentityPrincipal) {
	q.mu.Lock()
	defer q.mu.Unlock()
	if q.pending == nil {
		q.pending = make(map[string]enrollment)
	}
	q.pending[p.Wallet] = enrollment{p, time.Now()}
	select {
	case q.wake <- struct{}{}:
	default:
	}
}

func (q *enrollmentQueue) take() map[string]enrollment {
	q.mu.Lock()
	defer q.mu.Unlock()
	batch := q.pending
	q.pending = nil
	return batch
}

// RunEnrollments is independent of the replay loop and its source backoff.
// A failed refresh must not stall new owners behind the busy wallet.
func (w *LiveTransferWorker) RunEnrollments(ctx context.Context) {
	q := &w.enrollments
	var retry <-chan time.Time
	for {
		select {
		case <-ctx.Done():
			return
		case <-q.wake:
		case <-retry:
		}
		retry = nil
		for wallet, item := range q.take() {
			if ctx.Err() != nil {
				return
			}
			attempt, cancel := context.WithTimeout(ctx, time.Second)
			err := w.enqueueOwned(attempt, item.principal, item.requested)
			cancel()
			if err == nil || errors.Is(err, auth.ErrScopeDenied) || !item.principal.AccessExpiresAt.After(time.Now()) {
				continue
			}
			if !errors.Is(err, errEnrollmentLocked) && ctx.Err() == nil {
				slog.WarnContext(ctx, "portfolio enrollment deferred", "err", err)
			}
			q.mu.Lock()
			if q.pending == nil {
				q.pending = make(map[string]enrollment)
			}
			if _, newer := q.pending[wallet]; !newer {
				q.pending[wallet] = item
			}
			q.mu.Unlock()
			if retry == nil {
				retry = time.After(250 * time.Millisecond)
			}
		}
	}
}

var errEnrollmentLocked = errors.New("live owner in use")

// Reserve the owner only if it is immediately available. The plain existence
// check distinguishes a first enrollment from an in-flight replay. Discard
// older requests after an explicit cancellation or a newer session write.
func (a *BaselineAuthority) reserveEnrollment(ctx context.Context, tx pgx.Tx, wallet string, requested time.Time) error {
	var exists bool
	var stale *bool
	err := tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM `+a.table("inventory_l16_live_owners_v1")+` WHERE wallet=$1),
 (SELECT updated_at>$2 OR coalesce(cancelled_at>$2,false) FROM `+a.table("inventory_l16_live_owners_v1")+` WHERE wallet=$1 FOR UPDATE SKIP LOCKED)`, wallet, requested).Scan(&exists, &stale)
	if err != nil {
		return err
	}
	if exists && stale == nil {
		return errEnrollmentLocked
	}
	if stale != nil && *stale {
		return auth.ErrScopeDenied
	}
	return nil
}

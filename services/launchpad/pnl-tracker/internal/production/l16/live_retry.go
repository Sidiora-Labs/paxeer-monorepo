package l16

import (
	"sync"
	"time"
)

// A failed owner must not win the next SKIP LOCKED selection. Keep the
// cooldown local so a failed transaction (including cancellation) never
// needs a second write or holds the owner's lock across retries.
type walletRetries struct {
	mu     sync.Mutex
	failed map[string]walletRetry
}

type walletRetry struct {
	due, expires time.Time
	delay        time.Duration
}

func (r *walletRetries) waiting(now time.Time) []string {
	r.mu.Lock()
	defer r.mu.Unlock()
	skip := make([]string, 0, len(r.failed))
	for wallet, retry := range r.failed {
		if !now.Before(retry.expires) {
			delete(r.failed, wallet)
		} else if now.Before(retry.due) {
			skip = append(skip, wallet)
		}
	}
	return skip
}

func (r *walletRetries) finish(wallet string, now, expires time.Time, err error) time.Duration {
	r.mu.Lock()
	defer r.mu.Unlock()
	if err == nil {
		delete(r.failed, wallet)
		return 0
	}
	if r.failed == nil {
		r.failed = make(map[string]walletRetry)
	}
	delay := min(time.Hour, max(time.Minute, 2*r.failed[wallet].delay))
	r.failed[wallet] = walletRetry{now.Add(delay), expires, delay}
	return delay
}

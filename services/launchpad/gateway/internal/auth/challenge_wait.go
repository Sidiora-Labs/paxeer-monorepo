package auth

import (
	"context"
	"errors"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

// Twenty people at once on a disk that takes 0.15 s a commit need just over 3 s.
const challengeBudget = 6 * time.Second

// Keep only safe, structured diagnostics. Neither the SQL text nor the
// underlying error (which may include parameters) belongs in a response or log.
type challengeFailure struct {
	public       error
	class, state string
	retry        bool
}

func (e *challengeFailure) Error() string { return e.public.Error() }
func (e *challengeFailure) Unwrap() error { return e.public }

func challengeUnavailable(err error, fallback string) *challengeFailure {
	f := &challengeFailure{public: unavailable(), class: fallback}
	var pg *pgconn.PgError
	if errors.As(err, &pg) {
		f.state = pg.Code
		switch pg.Code {
		case "55P03", "40P01":
			f.class = "lock_wait"
		case "57014":
			f.class = "statement_time"
		}
	} else if fallback != "pool" && (errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded)) {
		f.class = "context"
	}
	return f
}

// Only an aborted advisory lock or counter write is safe to replay.
// In particular, never retry a commit whose result may be ambiguous.
func challengeLockFailure(err error) error {
	f := challengeUnavailable(err, "other")
	f.retry = f.class == "lock_wait" || f.class == "statement_time"
	return f
}

// Queue contenders for the same local IP outside the pool. Entries exist
// only while in use. PostgreSQL remains authoritative across gateways.
type challengeQueue struct {
	sync.Mutex
	active map[string]*challengeTurn
}

type challengeTurn struct {
	slot chan struct{}
	refs int
}

func (q *challengeQueue) join(ip string) (*challengeTurn, func()) {
	q.Lock()
	defer q.Unlock()
	if q.active == nil {
		q.active = make(map[string]*challengeTurn)
	}
	turn := q.active[ip]
	if turn == nil {
		turn = &challengeTurn{slot: make(chan struct{}, 1)}
		q.active[ip] = turn
	}
	turn.refs++
	return turn, func() {
		q.Lock()
		defer q.Unlock()
		turn.refs--
		if turn.refs == 0 {
			delete(q.active, ip)
		}
	}
}

// Each attempt owns a whole transaction. Its deferred rollback releases both
// counters and the connection before we queue again. Reserve a pool slot for
// other identity work even if all challenges hit the same counter.
func withChallengeWait[T any](ctx context.Context, s *Identity, ip string, attempt func(context.Context) (T, error)) (T, error) {
	start := time.Now()
	if entry, ok := ctx.Value(challengeLogKey{}).(*challengeLog); ok {
		start = entry.start
	}
	bounded, cancel := context.WithDeadline(ctx, start.Add(challengeBudget))
	defer cancel()
	var zero T
	turn, leave := s.challengeIPs.join(ip)
	defer leave()
	select {
	case turn.slot <- struct{}{}:
		defer func() { <-turn.slot }()
	case <-bounded.Done():
		if ctx.Err() != nil {
			return zero, challengeUnavailable(ctx.Err(), "context")
		}
		return zero, challengeUnavailable(nil, "lock_wait")
	}
	var last *challengeFailure
	for {
		select {
		case s.challengeSlots <- struct{}{}:
		case <-bounded.Done():
			if ctx.Err() != nil {
				return zero, challengeUnavailable(ctx.Err(), "context")
			}
			if last != nil {
				return zero, last
			}
			return zero, challengeUnavailable(nil, "pool")
		}
		result, err := attempt(bounded)
		<-s.challengeSlots
		if err == nil {
			return result, nil
		}
		if ctx.Err() != nil {
			return zero, challengeUnavailable(ctx.Err(), "context")
		}
		if bounded.Err() != nil && last != nil {
			return zero, last
		}
		var failure *challengeFailure
		if !errors.As(err, &failure) || !failure.retry {
			return zero, err
		}
		last = failure
	}
}

// The budget covers waiting. A commit that has been sent is left to finish on
// a slow log disk: ending it would answer 503 for a challenge that is stored.
func commitChallenge(ctx context.Context, tx pgx.Tx) error {
	finish, cancel := context.WithTimeout(context.WithoutCancel(ctx), 10*time.Second)
	defer cancel()
	return tx.Commit(finish)
}

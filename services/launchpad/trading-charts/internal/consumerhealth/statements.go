package consumerhealth

import (
	"context"
	"errors"
	"log/slog"
	"maps"
	"sync"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/core/trading-charts/internal/store"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/delivery"
	"github.com/jackc/pgx/v5/pgconn"
)

// Statements tracks each worker independently. A successful rollup must not
// clear a cancellation still affecting a delivery.
type Statements struct {
	mu       sync.Mutex
	failures map[string]string
}

func (s *Statements) Failures() map[string]string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return maps.Clone(s.failures)
}

func StatementFailure(err error) string {
	var integrity *delivery.IntegrityFailure
	if errors.As(err, &integrity) || errors.Is(err, store.ErrIntegrity) || errors.Is(err, delivery.ErrIntegrity) || errors.Is(err, delivery.ErrAuthorization) || errors.Is(err, delivery.ErrSchema) {
		return ""
	}
	var pg *pgconn.PgError
	if errors.As(err, &pg) && pg.Code == "55P03" {
		return "lock timeout (SQLSTATE 55P03)"
	}
	if errors.As(err, &pg) && pg.Code == "57014" {
		return "statement cancelled (SQLSTATE 57014)"
	}
	if errors.Is(err, context.DeadlineExceeded) || pgconn.Timeout(err) {
		return "statement timeout"
	}
	if errors.Is(err, context.Canceled) {
		return "statement cancelled"
	}
	return ""
}

// Retry reruns a whole rolled-back unit with a fresh statement deadline.
// The caller owns the lifecycle context, which always wins over retry.
func (s *Statements) Retry(ctx context.Context, logger *slog.Logger, job string, run func() error) error {
	for {
		if err := ctx.Err(); err != nil {
			return err
		}
		err := run()
		if ctx.Err() != nil {
			return ctx.Err()
		}
		reason := StatementFailure(err)
		if s != nil {
			s.mu.Lock()
			prior := s.failures[job]
			if reason == "" {
				delete(s.failures, job)
			} else {
				if s.failures == nil {
					s.failures = make(map[string]string)
				}
				s.failures[job] = reason
			}
			s.mu.Unlock()
			if reason != "" && prior != reason {
				logger.Warn("retrying chart statement", "job", job, "reason", reason)
			}
		}
		if reason == "" {
			return err
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(100 * time.Millisecond):
		}
	}
}

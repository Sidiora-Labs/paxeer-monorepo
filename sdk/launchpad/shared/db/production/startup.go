package production

import (
	"context"
	"errors"
	"fmt"
	"net"
	"os"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/shared/db"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
)

type SchemaCheck func(context.Context, *pgxpool.Pool, ExpectedSchema) error

type startupBudget struct{ statement, lock, total time.Duration }

func loadStartupBudget() (startupBudget, error) {
	b := startupBudget{3 * time.Second, time.Second, 15 * time.Second}
	for name, dst := range map[string]*time.Duration{
		"DB_STARTUP_STATEMENT_TIMEOUT": &b.statement,
		"DB_STARTUP_LOCK_TIMEOUT":      &b.lock,
		"DB_STARTUP_TIMEOUT":           &b.total,
	} {
		if raw, ok := os.LookupEnv(name); ok {
			d, err := time.ParseDuration(raw)
			if err != nil || d < time.Millisecond || d%time.Millisecond != 0 || d.Milliseconds() > 2147483647 {
				return b, fmt.Errorf("%s must be a positive duration in whole milliseconds within PostgreSQL's timeout range", name)
			}
			*dst = d
		}
	}
	return b, nil
}

type startupAttempt struct {
	extra            func(context.Context, pgx.Tx) error
	budget           startupBudget
	statement, state string
}

func (a *startupAttempt) mark(ctx context.Context, statement string) {
	if a != nil {
		a.statement = statement
		db.StartupProgress(ctx, statement, a.state)
	}
}

// CheckStartup retries the entire read-only transaction. PostgreSQL aborts
// the transaction on cancellation, so retrying a single query cannot recover.
func CheckStartup(ctx context.Context, pool *pgxpool.Pool, want ExpectedSchema) error {
	return CheckStartupWith(ctx, pool, want, nil)
}

// CheckStartupWith includes a service-specific catalog read in each attempt.
func CheckStartupWith(ctx context.Context, pool *pgxpool.Pool, want ExpectedSchema, extra func(context.Context, pgx.Tx) error) error {
	budget, err := loadStartupBudget()
	if err != nil {
		return err
	}
	a := &startupAttempt{extra: extra, budget: budget, state: "unavailable"}
	bounded, cancel := context.WithTimeout(ctx, budget.total)
	defer cancel()
	defer db.StartupProgress(ctx, "service initialization", "unavailable")
	for backoff := 25 * time.Millisecond; ; backoff = min(2*backoff, 250*time.Millisecond) {
		err = checkSchema(bounded, pool, want, a)
		if err == nil {
			return nil
		}
		var pg *pgconn.PgError
		var network net.Error
		switch {
		case errors.As(err, &pg):
			a.state = pg.Code
			if pg.Code != "57014" && pg.Code != "55P03" && pg.Code != "57P03" {
				return err
			}
		case bounded.Err() != nil:
		case errors.As(err, &network), pgconn.Timeout(err):
			a.state = "unavailable"
		default:
			return err
		}
		db.StartupProgress(ctx, a.statement, a.state)
		select {
		case <-bounded.Done():
			if ctx.Err() != nil {
				return ctx.Err()
			}
			return fmt.Errorf("database startup deadline exceeded: statement=%s SQLSTATE=%s budget=%s statement_timeout=%s lock_timeout=%s: %w", a.statement, a.state, budget.total, budget.statement, budget.lock, context.DeadlineExceeded)
		case <-time.After(backoff):
		}
	}
}

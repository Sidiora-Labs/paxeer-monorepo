// Package dbretry classifies server timeouts for background work.
package dbretry

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5/pgconn"
)

// Timeout follows a single cause only. A joined failure may also carry an
// integrity error. A user cancellation shares the statement timeout code.
func Timeout(err error) bool {
	for ; err != nil; err = errors.Unwrap(err) {
		if pg, ok := err.(*pgconn.PgError); ok {
			return pg.Code == "55P03" || pg.Code == "57014" && pg.Message == "canceling statement due to statement timeout"
		}
	}
	return false
}

func Retry(ctx context.Context, run func() error) error {
	for attempt := 0; ; attempt++ {
		if err := ctx.Err(); err != nil {
			return err
		}
		err := run()
		if attempt == 2 || !Timeout(err) {
			return err
		}
		timer := time.NewTimer(time.Duration(attempt+1) * 25 * time.Millisecond)
		select {
		case <-ctx.Done():
			timer.Stop()
			return ctx.Err()
		case <-timer.C:
		}
	}
}

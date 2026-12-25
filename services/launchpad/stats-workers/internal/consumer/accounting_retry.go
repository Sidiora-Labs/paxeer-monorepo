package consumer

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"net"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/core/stats-workers/internal/dbretry"
	"github.com/Sidiora-Technologies/KindleLaunch/core/stats-workers/internal/projectionstats"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/delivery"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/delivery/natsdriver"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/nats-io/nats.go"
)

// RetryDelivery keeps the current fetch in order. A new Fetch cannot see
// unacknowledged messages again until AckWait expires.
func RetryDelivery(ctx context.Context, job string, first *natsdriver.Message, run func() error) error {
	delays := [...]time.Duration{0, 100 * time.Millisecond, 300 * time.Millisecond, time.Second}
	for attempt := 0; ; attempt++ {
		if err := ctx.Err(); err != nil {
			return err
		}
		err := run()
		if !transientAccountingError(err) {
			return err
		}
		if ctx.Err() != nil {
			return ctx.Err()
		}

		// Transaction-wide errors have no specific effect. Identify the batch by its first delivery.
		var failure *delivery.OrderedBatchFailure
		var eventID string
		if errors.As(err, &failure) {
			eventID = failure.EventID
		} else {
			pos, _ := first.BrokerPosition()
			eventID = pos.EventID
		}
		state := ""
		var pg *pgconn.PgError
		if errors.As(err, &pg) {
			state = pg.Code
		}
		if attempt == len(delays) {
			slog.InfoContext(ctx, "delivery retries exhausted, returning to slow recovery", "job", job, "event_id", eventID, "attempt", attempt, "sqlstate", state)
			return err
		}
		delay := delays[attempt]
		slog.InfoContext(ctx, "retrying delivery", "job", job, "event_id", eventID, "attempt", attempt+1, "wait_ms", delay.Milliseconds(), "sqlstate", state)
		if delay > 0 {
			timer := time.NewTimer(delay)
			select {
			case <-ctx.Done():
				timer.Stop()
				return ctx.Err()
			case <-timer.C:
			}
		}
	}
}

func transientAccountingError(err error) bool {
	var integrity *delivery.IntegrityFailure
	if err == nil || errors.As(err, &integrity) || errors.Is(err, delivery.ErrIntegrity) || errors.Is(err, delivery.ErrAuthorization) || errors.Is(err, delivery.ErrSchema) ||
		errors.Is(err, projectionstats.ErrIntegrity) || errors.Is(err, projectionstats.ErrInvalid) ||
		errors.Is(err, nats.ErrAuthorization) || errors.Is(err, nats.ErrPermissionViolation) ||
		errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded) {
		return false
	}
	var pg *pgconn.PgError
	if errors.As(err, &pg) {
		switch pg.Code {
		case "55P03", "57014":
			return dbretry.Timeout(err)
		case "40001", "40P01", "08000", "08001", "08003", "08006", "08007", "57P01", "57P02", "57P03":
			return true
		}
		return false
	}
	var op *net.OpError
	return errors.As(err, &op) || errors.Is(err, io.EOF) || errors.Is(err, io.ErrUnexpectedEOF) || errors.Is(err, net.ErrClosed) || pgconn.SafeToRetry(err)
}

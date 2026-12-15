package consumer

import (
	"context"
	"errors"
	"io"
	"net"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/shared/delivery"
	"github.com/jackc/pgx/v5/pgconn"
)

// RetryDelivery keeps the fetched deliveries until the transaction succeeds or the short
// retry budget is spent. A fresh Fetch cannot see them until AckWait expires.
func RetryDelivery(ctx context.Context, run func() error) error {
	delays := [...]time.Duration{0, 100 * time.Millisecond, 300 * time.Millisecond, time.Second}
	for attempt := 0; ; attempt++ {
		if err := ctx.Err(); err != nil {
			return err
		}
		err := run()
		if attempt == len(delays) || !transientAccountingError(err) {
			return err
		}
		if delay := delays[attempt]; delay > 0 {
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
	if err == nil || errors.As(err, &integrity) || errors.Is(err, delivery.ErrIntegrity) || errors.Is(err, delivery.ErrAuthorization) || errors.Is(err, delivery.ErrSchema) {
		return false
	}
	var pg *pgconn.PgError
	if errors.As(err, &pg) {
		switch pg.Code {
		case "55P03", "40001", "40P01", "08000", "08001", "08003", "08006", "08007", "57P01", "57P02", "57P03":
			return true
		}
		return false
	}
	var op *net.OpError
	return errors.As(err, &op) || errors.Is(err, io.EOF) || errors.Is(err, io.ErrUnexpectedEOF) || errors.Is(err, net.ErrClosed) || pgconn.SafeToRetry(err)
}

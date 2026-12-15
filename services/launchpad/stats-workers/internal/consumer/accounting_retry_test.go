package consumer

import (
	"context"
	"errors"
	"io"
	"testing"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/shared/delivery"
	"github.com/jackc/pgx/v5/pgconn"
)

func TestRetryAccountingBatch(t *testing.T) {
	lock := &delivery.OrderedBatchFailure{Cause: &pgconn.PgError{Code: "55P03"}}
	transient := []error{lock, &pgconn.PgError{Code: "40001"}, io.ErrUnexpectedEOF, &pgconn.PgError{Code: "08006"}, lock}
	var starts []time.Time
	err := RetryDelivery(t.Context(), func() error {
		starts = append(starts, time.Now())
		return transient[len(starts)-1]
	})
	if err != lock || len(starts) != 5 {
		t.Fatalf("attempts %d: %v", len(starts), err)
	}
	for i, d := range []time.Duration{0, 100 * time.Millisecond, 300 * time.Millisecond, time.Second} {
		if got := starts[i+1].Sub(starts[i]); got < d || got > d+500*time.Millisecond {
			t.Fatalf("retry %d after %s", i, got)
		}
	}
	for _, fatal := range []error{&delivery.IntegrityFailure{Cause: lock}, errors.Join(delivery.ErrSchema, lock), &pgconn.PgError{Code: "23505"}} {
		if transientAccountingError(fatal) {
			t.Fatalf("retrying %v", fatal)
		}
	}
	ctx, cancel := context.WithCancel(t.Context())
	calls := 0
	err = RetryDelivery(ctx, func() error { calls++; cancel(); return lock })
	if !errors.Is(err, context.Canceled) || calls != 1 {
		t.Fatal(err, calls)
	}
}

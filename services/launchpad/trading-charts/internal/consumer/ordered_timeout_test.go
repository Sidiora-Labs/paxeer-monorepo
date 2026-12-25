package consumer

import (
	"context"
	"errors"
	"fmt"
	"testing"

	"github.com/Sidiora-Technologies/KindleLaunch/shared/queue"

	"github.com/jackc/pgx/v5/pgconn"
)

func TestRetryOrderedTimeout(t *testing.T) {
	lock := &pgconn.PgError{Code: "55P03"}
	statement := &pgconn.PgError{Code: "57014", Message: "canceling statement due to statement timeout"}
	guard := func(err error) error { return fmt.Errorf("%w: %w", queue.ErrGuardBusy, err) }
	for _, tc := range []struct {
		name     string
		failures []error
		want     error
	}{
		{"guard deadline", []error{guard(fmt.Errorf("timeout: %w", context.DeadlineExceeded)), nil}, nil},
		{"wrapped guard", []error{fmt.Errorf("guard: %w", guard(statement)), nil}, nil},
		{"epoch", []error{guard(lock), guard(statement), nil}, nil},
		{"commit", []error{lock, nil}, nil},
		{"statement", []error{statement, lock, nil}, nil},
		{"exhaustion", []error{lock, lock, lock}, lock},
	} {
		t.Run(tc.name, func(t *testing.T) {
			calls := 0
			err := retryOrderedTimeout(context.Background(), func() error {
				calls++
				return tc.failures[calls-1]
			})
			if calls != len(tc.failures) || err != tc.want {
				t.Fatalf("got %d attempts and %v", calls, err)
			}
		})
	}
	for _, failure := range []error{nil, context.DeadlineExceeded, guard(&pgconn.PgError{Code: "57014", Message: "canceling statement due to user request"}), errors.Join(guard(lock), errors.New("other")), fmt.Errorf("%w: %w", queue.ErrEpochRefused, lock), errors.Join(lock, errors.New("quarantine")), &pgconn.PgError{Code: "57014", Message: "canceling statement due to user request"}, &pgconn.PgError{Code: "40001"}} {
		calls := 0
		got := retryOrderedTimeout(context.Background(), func() error { calls++; return failure })
		if calls != 1 || got != failure {
			t.Fatalf("%v retried or changed", failure)
		}
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	calls := 0
	err := retryOrderedTimeout(ctx, func() error { calls++; cancel(); return lock })
	if calls != 1 || err != context.Canceled {
		t.Fatalf("cancellation got %d attempts and %v", calls, err)
	}
}

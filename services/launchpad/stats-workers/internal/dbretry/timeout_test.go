package dbretry

import (
	"context"
	"errors"
	"fmt"
	"testing"

	"github.com/jackc/pgx/v5/pgconn"
)

func TestExpiryTimeout(t *testing.T) {
	lock := &pgconn.PgError{Code: "55P03"}
	statement := &pgconn.PgError{Code: "57014", Message: "canceling statement due to statement timeout"}
	for _, tc := range []struct {
		failure  error
		attempts int
	}{
		{lock, 3}, {fmt.Errorf("query: %w", statement), 3},
		{errors.Join(lock, errors.New("integrity")), 1}, {&pgconn.PgError{Code: "57014", Message: "canceling statement due to user request"}, 1},
	} {
		n := 0
		if err := Retry(t.Context(), func() error { n++; return tc.failure }); err != tc.failure || n != tc.attempts {
			t.Fatalf("got %v after %d attempts", err, n)
		}
	}
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	if err := Retry(ctx, func() error { cancel(); return lock }); err != context.Canceled {
		t.Fatal(err)
	}
	calls := 0
	if err := Retry(t.Context(), func() error {
		calls++
		if calls == 1 {
			return lock
		}
		return nil
	}); err != nil || calls != 2 {
		t.Fatal(err, calls)
	}
}

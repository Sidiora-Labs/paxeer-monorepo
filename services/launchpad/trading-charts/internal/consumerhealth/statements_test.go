package consumerhealth

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"testing"

	"github.com/Sidiora-Technologies/KindleLaunch/core/trading-charts/internal/store"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/delivery"
	"github.com/jackc/pgx/v5/pgconn"
)

func TestStatementRetry(t *testing.T) {
	cancel := &pgconn.PgError{Code: "57014"}
	for _, err := range []error{&pgconn.PgError{Code: "55P03"}, fmt.Errorf("query: %w", cancel), context.DeadlineExceeded, context.Canceled} {
		var health Statements
		attempts := 0
		result := health.Retry(t.Context(), slog.Default(), "rollup", func() error {
			attempts++
			if attempts == 1 {
				return err
			}
			if health.Failures()["rollup"] == "" {
				t.Fatal("retry did not degrade readiness")
			}
			return nil
		})
		if result != nil || attempts != 2 || len(health.Failures()) != 0 {
			t.Fatal(result, attempts, health.Failures())
		}
	}
	for _, err := range []error{store.ErrIntegrity, errors.Join(delivery.ErrIntegrity, cancel), &delivery.IntegrityFailure{Class: delivery.Authority, Cause: cancel}, &pgconn.PgError{Code: "23505"}} {
		if StatementFailure(err) != "" {
			t.Fatal("retried permanent failure", err)
		}
	}
	ctx, stop := context.WithCancel(t.Context())
	var s Statements
	if err := s.Retry(ctx, slog.Default(), "rollup", func() error { stop(); return cancel }); !errors.Is(err, context.Canceled) {
		t.Fatal(err)
	}
}

package app

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"log/slog"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgconn"
)

func TestRollupTimeoutStreak(t *testing.T) {
	timeout := fmt.Errorf("rollup: %w", &pgconn.PgError{Code: "57014"})
	lockTimeout := fmt.Errorf("rollup: %w", &pgconn.PgError{Code: "55P03"})
	permanent := &pgconn.PgError{Code: "42P01"}
	for _, tt := range []struct {
		name     string
		passes   []error
		want     error
		warnings int
	}{
		{"next tick succeeds", []error{timeout, nil}, nil, 1},
		{"lock timeout recovers", []error{lockTimeout, nil}, nil, 1},
		{"mixed timeouts reach limit", []error{lockTimeout, timeout, lockTimeout}, lockTimeout, 3},
		{"success resets streak", []error{timeout, timeout, nil, timeout, context.DeadlineExceeded, timeout}, timeout, 5},
		{"other error is fatal", []error{permanent}, permanent, 0},
	} {
		t.Run(tt.name, func(t *testing.T) {
			ctx, cancel := context.WithTimeout(context.Background(), time.Second)
			defer cancel()
			ticks := make(chan time.Time, len(tt.passes))
			for range tt.passes {
				ticks <- time.Now()
			}
			var log bytes.Buffer
			calls := 0
			err := runRollups(ctx, ticks, slog.New(slog.NewTextHandler(&log, nil)), func(pass context.Context) (int, error) {
				if _, ok := pass.Deadline(); !ok {
					t.Fatal("missing deadline")
				}
				calls++
				if calls == len(tt.passes) && tt.want == nil {
					cancel()
				}
				return 0, tt.passes[calls-1]
			})
			if calls != len(tt.passes) || !errors.Is(err, tt.want) || strings.Count(log.String(), "chart rollup timed out") != tt.warnings {
				t.Fatalf("calls=%d err=%v log=%s", calls, err, log.String())
			}
		})
	}
}

func TestRollupPartialCommitResetsTimeoutStreak(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	ticks := make(chan time.Time, 6)
	for range cap(ticks) {
		ticks <- time.Now()
	}
	calls := 0
	err := runRollups(ctx, ticks, slog.Default(), func(context.Context) (int, error) {
		calls++
		if calls == 3 {
			return 1, context.DeadlineExceeded
		}
		return 0, context.DeadlineExceeded
	})
	if calls != 6 || !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("calls=%d err=%v", calls, err)
	}
}

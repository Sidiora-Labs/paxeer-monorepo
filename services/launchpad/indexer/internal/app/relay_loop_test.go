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

	"github.com/Sidiora-Technologies/KindleLaunch/shared/delivery"
	"github.com/jackc/pgx/v5/pgconn"
)

// relayLoopFakeClock advances its own time by every requested wait and fires
// at once, so the loop runs synchronously and deterministically.
type relayLoopFakeClock struct {
	now   time.Time
	waits []time.Duration
}

func (c *relayLoopFakeClock) Now() time.Time { return c.now }

func (c *relayLoopFakeClock) After(d time.Duration) <-chan time.Time {
	c.waits = append(c.waits, d)
	c.now = c.now.Add(d)
	ch := make(chan time.Time, 1)
	ch <- c.now
	return ch
}

// backoffs returns the waits that were not the regular poll interval.
func (c *relayLoopFakeClock) backoffs() []time.Duration {
	var out []time.Duration
	for _, d := range c.waits {
		if d != relayPollInterval {
			out = append(out, d)
		}
	}
	return out
}

// relayLoopFakeRelay returns scripted results, one per RunOnce, and cancels the
// loop context once the script is exhausted.
type relayLoopFakeRelay struct {
	results []error
	calls   int
	cancel  context.CancelFunc
}

func (r *relayLoopFakeRelay) RunOnce(context.Context) error {
	r.calls++
	if r.calls > len(r.results) {
		r.cancel()
		return context.Canceled
	}
	return r.results[r.calls-1]
}

func relayLoopFenceTimeout() error {
	return fmt.Errorf("queue: restoration epoch fence rejected: %w", fmt.Errorf("timeout: %w", context.DeadlineExceeded))
}

func runRelayLoopForTest(t *testing.T, results []error, budget time.Duration) (*relayLoopFakeRelay, *relayLoopFakeClock, error, string) {
	t.Helper()
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	relay := &relayLoopFakeRelay{results: results, cancel: cancel}
	clock := &relayLoopFakeClock{now: time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)}
	var logs bytes.Buffer
	logger := slog.New(slog.NewTextHandler(&logs, nil))
	done := make(chan error, 1)
	go func() { done <- runRelayLoop(ctx, relay, clock, logger, nil) }()
	select {
	case err := <-done:
		return relay, clock, err, logs.String()
	case <-time.After(budget):
		t.Fatalf("relay loop did not return within %s", budget)
		return nil, nil, nil, ""
	}
}

func TestRelayLoopRetriesTransientFailure(t *testing.T) {
	relay, clock, err, logs := runRelayLoopForTest(t, []error{relayLoopFenceTimeout(), nil}, 5*time.Second)
	if err != nil {
		t.Fatalf("a fence timeout reached the fatal path: %v", err)
	}
	if relay.calls < 2 {
		t.Fatalf("RunOnce calls = %d, want another call after the fence timeout", relay.calls)
	}
	if got := clock.backoffs(); len(got) != 1 || got[0] != time.Second {
		t.Fatalf("retry delays = %v, want [1s]", got)
	}
	if !strings.Contains(logs, "durable relay failed") || !strings.Contains(logs, "retryDelay=1s") {
		t.Fatalf("retry was not logged with its delay: %s", logs)
	}
}

func TestRelayLoopBacksOffAndResets(t *testing.T) {
	fail := relayLoopFenceTimeout()
	results := []error{fail, fail, fail, fail, fail, fail, fail, nil, fail, fail}
	relay, clock, err, _ := runRelayLoopForTest(t, results, 5*time.Second)
	if err != nil {
		t.Fatalf("transient failures reached the fatal path: %v", err)
	}
	if relay.calls != len(results)+1 {
		t.Fatalf("RunOnce calls = %d, want %d", relay.calls, len(results)+1)
	}
	want := []time.Duration{
		time.Second, 2 * time.Second, 4 * time.Second, 8 * time.Second, 16 * time.Second, 30 * time.Second, 30 * time.Second,
		time.Second, 2 * time.Second,
	}
	got := clock.backoffs()
	if len(got) != len(want) {
		t.Fatalf("retry delays = %v, want %v", got, want)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("retry delays = %v, want %v", got, want)
		}
	}
}

func TestRelayLoopEndsAfterSustainedFailure(t *testing.T) {
	results := make([]error, 1000)
	for i := range results {
		results[i] = relayLoopFenceTimeout()
	}
	relay, clock, err, logs := runRelayLoopForTest(t, results, 5*time.Second)
	if err == nil {
		t.Fatal("sustained failure did not reach the fatal path")
	}
	if !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("fatal error lost its cause: %v", err)
	}
	start := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC).Add(relayPollInterval)
	elapsed := clock.now.Sub(start)
	if elapsed < 10*time.Minute || elapsed > 10*time.Minute+relayMaxBackoff {
		t.Fatalf("ended after %s of consecutive failure, want 10m", elapsed)
	}
	if relay.calls >= len(results) {
		t.Fatalf("loop never ended: %d calls", relay.calls)
	}
	if !strings.Contains(logs, "durable relay stopped") {
		t.Fatalf("fatal end was not logged: %s", logs)
	}

	// A success inside the window restarts the 10-minute budget.
	fail := relayLoopFenceTimeout()
	mixed := make([]error, 0, 64)
	for range 20 {
		mixed = append(mixed, fail)
	}
	mixed = append(mixed, nil)
	for range 20 {
		mixed = append(mixed, fail)
	}
	if _, _, err, _ = runRelayLoopForTest(t, mixed, 5*time.Second); err != nil {
		t.Fatalf("failures split by a success ended the loop: %v", err)
	}
}

func TestRelayLoopEndsOnNonTransient(t *testing.T) {
	cases := map[string]error{
		"epoch change":        fmt.Errorf("queue: restoration epoch fence rejected: %w", &pgconn.PgError{Code: "55000", Message: "restoration epoch changed"}),
		"unapproved subject":  errors.Join(delivery.ErrAuthorization),
		"insufficient rights": fmt.Errorf("claim: %w", &pgconn.PgError{Code: "42501", Message: "permission denied"}),
		"login rejected":      &pgconn.PgError{Code: "28P01", Message: "password authentication failed"},
		"relay configuration": errors.New("delivery: invalid relay configuration"),
		"lease bounds":        errors.Join(nil, errors.New("delivery: invalid lease bounds")),
	}
	for name, cause := range cases {
		t.Run(name, func(t *testing.T) {
			results := []error{cause, nil, nil}
			relay, clock, err, logs := runRelayLoopForTest(t, results, 5*time.Second)
			if err == nil {
				t.Fatal("non-transient failure was retried")
			}
			if !errors.Is(err, cause) {
				t.Fatalf("fatal error lost its cause: %v", err)
			}
			if relay.calls != 1 {
				t.Fatalf("RunOnce calls = %d, want 1", relay.calls)
			}
			if len(clock.backoffs()) != 0 {
				t.Fatalf("non-transient failure backed off: %v", clock.backoffs())
			}
			if !strings.Contains(logs, "durable relay stopped") {
				t.Fatalf("fatal end was not logged: %s", logs)
			}
		})
	}

	// Cancellation keeps its current meaning: no failure, no retry delay.
	relay, clock, err, _ := runRelayLoopForTest(t, []error{context.Canceled, nil}, 5*time.Second)
	if err != nil || relay.calls != 3 || len(clock.backoffs()) != 0 {
		t.Fatalf("cancellation: err=%v calls=%d backoffs=%v", err, relay.calls, clock.backoffs())
	}
}

type idleRelayClock struct{ systemRelayClock }

func (idleRelayClock) After(time.Duration) <-chan time.Time { return nil }

func TestCommitWakesIdleRelay(t *testing.T) {
	ctx, cancel := context.WithTimeout(t.Context(), time.Second)
	defer cancel()
	wake := make(chan struct{}, 1)
	wake <- struct{}{}
	r := &relayLoopFakeRelay{cancel: cancel}
	if err := runRelayLoop(ctx, r, idleRelayClock{}, slog.Default(), wake); err != nil || r.calls != 1 {
		t.Fatalf("got %d calls, %v", r.calls, err)
	}
}

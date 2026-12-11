package control

import (
	"context"
	"errors"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgconn"
)

type controlRunReport struct {
	worker string
	err    error
}

// controlRunClock records the retry delays and parks every scheduled
// interval wait until the run is canceled.
type controlRunClock struct {
	mu      sync.Mutex
	retries []time.Duration
}

func (c *controlRunClock) wait(ctx context.Context, delay time.Duration) {
	if delay == 30*time.Second {
		<-ctx.Done()
		return
	}
	c.mu.Lock()
	c.retries = append(c.retries, delay)
	c.mu.Unlock()
}

func (c *controlRunClock) delays() []time.Duration {
	c.mu.Lock()
	defer c.mu.Unlock()
	return append([]time.Duration(nil), c.retries...)
}

func TestControlRunRestartsAfterTransientWorkerError(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	timeout := &pgconn.PgError{Code: "57014", Message: "canceling statement due to statement timeout"}
	var incidentCalls, replayCalls int
	workers := []controlWorker{
		{name: "incident", interval: 30 * time.Second, pass: func(context.Context) error {
			incidentCalls++
			if incidentCalls <= 8 {
				return timeout
			}
			return nil
		}},
		{name: "replay", interval: 30 * time.Second, pass: func(context.Context) error {
			replayCalls++
			return nil
		}},
	}
	reports := make(chan controlRunReport, 32)
	done := make(chan error, 1)
	clock := &controlRunClock{}
	go func() {
		done <- superviseControlWorkers(ctx, workers, func(worker string, err error) { reports <- controlRunReport{worker, err} }, clock.wait)
	}()
	var incident []error
	replayPassed := false
	for len(incident) < 9 || !replayPassed {
		select {
		case report := <-reports:
			switch report.worker {
			case "incident":
				incident = append(incident, report.err)
			case "replay":
				if report.err != nil {
					t.Fatalf("healthy worker reported %v", report.err)
				}
				replayPassed = true
			default:
				t.Fatalf("unknown worker %q", report.worker)
			}
		case err := <-done:
			t.Fatalf("control run ended after a transient worker error: %v", err)
		case <-time.After(3 * time.Second):
			t.Fatalf("control run did not restart the worker: reports=%v", incident)
		}
	}
	for i, err := range incident[:8] {
		var failure *WorkerError
		var sqlErr *pgconn.PgError
		if !errors.As(err, &failure) || failure.Worker != "incident" || !errors.As(err, &sqlErr) || sqlErr.Code != "57014" || !Transient(err) {
			t.Fatalf("try %d: report=%v", i+1, err)
		}
	}
	if incident[8] != nil {
		t.Fatalf("good pass reported %v", incident[8])
	}
	want := []time.Duration{time.Second, 2 * time.Second, 4 * time.Second, 8 * time.Second, 16 * time.Second, 32 * time.Second, 60 * time.Second, 60 * time.Second}
	got := clock.delays()
	if len(got) != len(want) {
		t.Fatalf("retry delays=%v, want %v", got, want)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("retry delays=%v, want %v", got, want)
		}
	}
	cancel()
	select {
	case err := <-done:
		if !errors.Is(err, context.Canceled) {
			t.Fatalf("canceled run=%v", err)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("control run did not stop after cancellation")
	}
	if incidentCalls != 9 || replayCalls != 1 {
		t.Fatalf("passes: incident=%d replay=%d", incidentCalls, replayCalls)
	}
}

func TestControlRunStopsOnConfigurationError(t *testing.T) {
	denied := &pgconn.PgError{Code: "42501", Message: "permission denied for table objects"}
	var calls int
	stopped := make(chan struct{})
	workers := []controlWorker{
		{name: "settlement", interval: 30 * time.Second, pass: func(context.Context) error {
			calls++
			return denied
		}},
		{name: "incident", interval: 30 * time.Second, pass: func(context.Context) error { return nil }},
	}
	var mu sync.Mutex
	var reports []controlRunReport
	clock := &controlRunClock{}
	go func() {
		defer close(stopped)
		err := superviseControlWorkers(context.Background(), workers, func(worker string, err error) {
			mu.Lock()
			reports = append(reports, controlRunReport{worker, err})
			mu.Unlock()
		}, clock.wait)
		var failure *WorkerError
		if !errors.As(err, &failure) || failure.Worker != "settlement" || !errors.Is(err, denied) || Transient(err) {
			t.Errorf("configuration error run=%v", err)
		}
	}()
	select {
	case <-stopped:
	case <-time.After(3 * time.Second):
		t.Fatal("configuration error did not end the control run")
	}
	if calls != 1 || len(clock.delays()) != 0 {
		t.Fatalf("configuration error restarted: calls=%d delays=%v", calls, clock.delays())
	}
	mu.Lock()
	defer mu.Unlock()
	found := false
	for _, report := range reports {
		if report.worker == "settlement" && errors.Is(report.err, denied) {
			found = true
		}
	}
	if !found {
		t.Fatalf("failed worker not reported: %v", reports)
	}
}

func TestControlRunClassifiesWorkerErrors(t *testing.T) {
	for _, tc := range []struct {
		name      string
		err       error
		transient bool
	}{
		{"statement timeout", &pgconn.PgError{Code: "57014"}, true},
		{"connection lost", &pgconn.PgError{Code: "08006"}, true},
		{"server shutdown", &pgconn.PgError{Code: "57P01"}, true},
		{"lock timeout", &pgconn.PgError{Code: "55P03"}, true},
		{"deadlock", &pgconn.PgError{Code: "40P01"}, true},
		{"context deadline", context.DeadlineExceeded, true},
		{"unexpected end of stream", errors.New("unexpected EOF"), true},
		{"authority unavailable", Unavailable, true},
		{"named worker timeout", &WorkerError{Worker: "replay", Err: &pgconn.PgError{Code: "57014"}}, true},
		{"insufficient privilege", &pgconn.PgError{Code: "42501"}, false},
		{"undefined table", &pgconn.PgError{Code: "42P01"}, false},
		{"invalid schema", &pgconn.PgError{Code: "3F000"}, false},
		{"authentication", &pgconn.PgError{Code: "28P01"}, false},
		{"invalid configuration", Invalid, false},
		{"denied credential", Denied, false},
		{"named worker configuration", &WorkerError{Worker: "incident", Err: Invalid}, false},
		{"canceled", context.Canceled, true},
		{"none", nil, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if got := Transient(tc.err); got != tc.transient {
				t.Fatalf("Transient(%v)=%v, want %v", tc.err, got, tc.transient)
			}
		})
	}
	failure := &WorkerError{Worker: "reconciliation", Err: Unavailable}
	if failure.Error() != "control worker reconciliation: authority_unavailable" || !errors.Is(failure, Unavailable) {
		t.Fatalf("worker error text=%q", failure.Error())
	}
}

func TestControlRunNamesEveryWorker(t *testing.T) {
	store := &Store{}
	runtime := &Runtime{Store: store, Identity: &PostgresIdentity{}, settlement: &SettlementWorker{store: store}, config: RuntimeConfig{
		Assets: []Asset{usdl}, InventoryCredential: "inventory", IncidentCredential: "incident",
		Replay: &ReplayProvider{}, ReplayCredential: "replay", SettlementCredential: "settlement",
		Observe: func(string, error) {},
	}}
	workers := runtime.workers()
	want := []string{"reconciliation", "incident", "replay", "settlement"}
	if len(workers) != len(want) {
		t.Fatalf("workers=%d, want %d", len(workers), len(want))
	}
	for i, worker := range workers {
		if worker.name != want[i] || worker.interval != 30*time.Second || worker.pass == nil {
			t.Fatalf("worker %d: name=%q interval=%s", i, worker.name, worker.interval)
		}
	}
	if workers := (&Runtime{Store: store, config: RuntimeConfig{Observe: func(string, error) {}}}).workers(); len(workers) != 0 {
		t.Fatalf("unconfigured runtime workers=%d", len(workers))
	}
}

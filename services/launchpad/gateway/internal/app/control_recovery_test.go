package app

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	control "github.com/Sidiora-Technologies/KindleLaunch/security/control"
	sharedhttp "github.com/Sidiora-Technologies/KindleLaunch/shared/http"
	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

type controlRecoveryLog struct {
	mu  sync.Mutex
	buf bytes.Buffer
}

func (l *controlRecoveryLog) Write(p []byte) (int, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.buf.Write(p)
}

func (l *controlRecoveryLog) records(t *testing.T) []map[string]any {
	t.Helper()
	l.mu.Lock()
	defer l.mu.Unlock()
	var out []map[string]any
	for _, line := range strings.Split(strings.TrimSpace(l.buf.String()), "\n") {
		if line == "" {
			continue
		}
		var record map[string]any
		if err := json.Unmarshal([]byte(line), &record); err != nil {
			t.Fatalf("log line %q: %v", line, err)
		}
		out = append(out, record)
	}
	return out
}

func (l *controlRecoveryLog) names(t *testing.T, msg, worker string) bool {
	t.Helper()
	for _, record := range l.records(t) {
		if record["msg"] == msg && record["worker"] == worker {
			return true
		}
	}
	return false
}

// controlRecoveryRuntime runs only the control supervision of a connected
// runtime, with the control run and its retry clock replaced.
func controlRecoveryRuntime(t *testing.T, run func(context.Context, func(string, error)) error) (*gatewayConnectedRuntime, *controlRecoveryLog, chan time.Duration, http.Handler) {
	t.Helper()
	logs := &controlRecoveryLog{}
	ctx, stop := context.WithCancel(context.Background())
	waits := make(chan time.Duration, 16)
	runtime := &gatewayConnectedRuntime{
		ctx: ctx, stop: stop,
		logger:            slog.New(slog.NewJSONHandler(logs, nil)),
		checkDependencies: func(context.Context) error { return nil },
		controlRun:        run,
		controlWait: func(ctx context.Context, delay time.Duration) {
			select {
			case waits <- delay:
			case <-ctx.Done():
			}
		},
	}
	runtime.wg.Add(1)
	go func() { defer runtime.wg.Done(); runtime.superviseControl() }()
	t.Cleanup(func() {
		stop()
		done := make(chan struct{})
		go func() { runtime.wg.Wait(); close(done) }()
		select {
		case <-done:
		case <-time.After(3 * time.Second):
			t.Error("control supervision did not stop")
		}
	})
	router := chi.NewRouter()
	healthy := func(context.Context) error { return nil }
	sharedhttp.RegisterHealth(router, sharedhttp.HealthDeps{DB: healthy, Redis: healthy, Custom: map[string]sharedhttp.Check{"connected_runtime": runtime.ready}, Logger: slog.New(slog.NewJSONHandler(&controlRecoveryLog{}, nil))})
	return runtime, logs, waits, router
}

func controlReadiness(t *testing.T, router http.Handler) string {
	t.Helper()
	w := httptest.NewRecorder()
	router.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/health/ready", nil))
	var body struct {
		Checks map[string]string `json:"checks"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &body); err != nil {
		t.Fatalf("readiness body %q: %v", w.Body.String(), err)
	}
	return body.Checks["connected_runtime"]
}

func waitControlReadiness(t *testing.T, router http.Handler, want string) {
	t.Helper()
	deadline := time.Now().Add(3 * time.Second)
	for {
		got := controlReadiness(t, router)
		if got == want {
			return
		}
		if time.Now().After(deadline) {
			t.Fatalf("connected_runtime readiness=%q, want %q", got, want)
		}
		time.Sleep(5 * time.Millisecond)
	}
}

func TestConnectedRuntimeRecoversAfterTransientWorkerError(t *testing.T) {
	timeout := &control.WorkerError{Worker: "incident", Err: &pgconn.PgError{Code: "57014", Message: "canceling statement due to statement timeout"}}
	failed := make(chan struct{})
	restart := make(chan struct{})
	proceed := make(chan struct{})
	passed := make(chan struct{})
	var mu sync.Mutex
	calls := 0
	runtime, logs, waits, router := controlRecoveryRuntime(t, func(ctx context.Context, report func(string, error)) error {
		mu.Lock()
		calls++
		call := calls
		mu.Unlock()
		switch call {
		case 1:
			report("replay", nil)
			report("incident", timeout)
			close(failed)
			select {
			case <-restart:
			case <-ctx.Done():
				return ctx.Err()
			}
			return timeout
		case 2:
			select {
			case <-proceed:
			case <-ctx.Done():
				return ctx.Err()
			}
			report("incident", nil)
			close(passed)
		}
		<-ctx.Done()
		return ctx.Err()
	})
	<-failed
	waitControlReadiness(t, router, "failed")
	if got := runtime.ready(context.Background()); !errors.Is(got, timeout) {
		t.Fatalf("ready during worker failure=%v", got)
	}
	close(restart)
	select {
	case delay := <-waits:
		if delay != time.Second {
			t.Fatalf("first restart delay=%s", delay)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("control run was not restarted after a transient error")
	}
	if got := controlReadiness(t, router); got != "failed" {
		t.Fatalf("readiness before the next good pass=%q", got)
	}
	close(proceed)
	select {
	case <-passed:
	case <-time.After(3 * time.Second):
		t.Fatal("restarted control run did not pass")
	}
	waitControlReadiness(t, router, "ok")
	if runtime.failure.Load() != nil {
		t.Fatalf("transient worker error kept a permanent failure: %v", *runtime.failure.Load())
	}
	if !logs.names(t, "control worker failed", "incident") {
		t.Fatalf("failed worker not named in log: %v", logs.records(t))
	}
	if !logs.names(t, "control worker recovered", "incident") {
		t.Fatalf("recovered worker not named in log: %v", logs.records(t))
	}
	if logs.names(t, "control worker failed", "replay") {
		t.Fatal("healthy worker logged as failed")
	}
}

func TestConnectedRuntimeBacksOffControlRestarts(t *testing.T) {
	unavailable := control.Unavailable
	var mu sync.Mutex
	calls := 0
	_, _, waits, router := controlRecoveryRuntime(t, func(ctx context.Context, report func(string, error)) error {
		mu.Lock()
		calls++
		call := calls
		mu.Unlock()
		if call == 10 {
			report("incident", nil)
			<-ctx.Done()
			return ctx.Err()
		}
		return unavailable
	})
	want := []time.Duration{time.Second, 2 * time.Second, 4 * time.Second, 8 * time.Second, 16 * time.Second, 32 * time.Second, 60 * time.Second, 60 * time.Second, 60 * time.Second}
	for i, delay := range want {
		select {
		case got := <-waits:
			if got != delay {
				t.Fatalf("restart %d delay=%s, want %s", i+1, got, delay)
			}
		case <-time.After(3 * time.Second):
			t.Fatalf("restart %d not scheduled", i+1)
		}
	}
	waitControlReadiness(t, router, "ok")
}

func TestConnectedRuntimeStaysFailedOnConfigurationError(t *testing.T) {
	denied := &control.WorkerError{Worker: "replay", Err: &pgconn.PgError{Code: "42501", Message: "permission denied for table objects"}}
	var mu sync.Mutex
	calls := 0
	returned := make(chan struct{})
	runtime, logs, waits, router := controlRecoveryRuntime(t, func(ctx context.Context, report func(string, error)) error {
		mu.Lock()
		calls++
		mu.Unlock()
		report("incident", nil)
		report("replay", denied)
		close(returned)
		return denied
	})
	<-returned
	waitControlReadiness(t, router, "failed")
	select {
	case delay := <-waits:
		t.Fatalf("configuration error restarted the control run after %s", delay)
	case <-time.After(100 * time.Millisecond):
	}
	mu.Lock()
	if calls != 1 {
		t.Fatalf("control run calls=%d", calls)
	}
	mu.Unlock()
	runtime.reportControl("incident", nil)
	if got := runtime.ready(context.Background()); !errors.Is(got, denied) {
		t.Fatalf("ready after configuration error=%v", got)
	}
	if got := controlReadiness(t, router); got != "failed" {
		t.Fatalf("readiness after configuration error=%q", got)
	}
	if runtime.failure.Load() == nil || !errors.Is(*runtime.failure.Load(), denied) {
		t.Fatal("configuration error was not kept as a permanent failure")
	}
	if !logs.names(t, "control worker failed", "replay") {
		t.Fatalf("failed worker not named in log: %v", logs.records(t))
	}
}

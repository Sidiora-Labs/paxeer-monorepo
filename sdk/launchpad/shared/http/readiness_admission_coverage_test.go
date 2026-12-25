package http

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"
)

func TestReadinessRejectsInvalidRegistrationsAndPanics(t *testing.T) {
	healthy := func(context.Context) error { return nil }
	for _, custom := range []map[string]Check{
		{"database": healthy}, {"lifecycle": healthy}, {"invalid check": healthy}, {"missing": nil}, {"probe": func(context.Context) error { panic("probe failed") }},
	} {
		var logs bytes.Buffer
		response := httptest.NewRecorder()
		readyHandler(HealthDeps{DB: healthy, Redis: healthy, Custom: custom, State: healthy, Logger: slog.New(slog.NewJSONHandler(&logs, &slog.HandlerOptions{Level: slog.LevelError}))})(response, httptest.NewRequest("GET", "/health/ready", nil))
		if response.Code != 503 || !strings.Contains(response.Body.String(), `"status":"degraded"`) {
			t.Fatalf("invalid readiness admitted: %d %s", response.Code, response.Body.String())
		}
		var entry map[string]any
		err := json.Unmarshal(bytes.TrimSpace(logs.Bytes()), &entry)
		name, named := entry["check"].(string)
		status, classified := entry["status"].(string)
		cause, diagnosed := entry["err"].(string)
		if err != nil || !named || name == "" || !classified || status == "" || !diagnosed || cause == "" || entry["msg"] != "readiness check failed" || entry["level"] != "ERROR" {
			t.Fatalf("readiness diagnostic: %s (%v)", logs.Bytes(), err)
		}
		if _, panics := custom["probe"]; panics && (entry["err"] != "readiness_check_panicked: probe failed" || strings.Contains(response.Body.String(), "probe failed")) {
			t.Fatalf("panic diagnostic: log=%s response=%s", logs.Bytes(), response.Body.String())
		}
	}
	synctest.Test(t, func(t *testing.T) {
		release := make(chan struct{})
		var calls atomic.Int32
		handler := readyHandler(HealthDeps{DB: func(context.Context) error {
			calls.Add(1)
			<-release
			return nil
		}, Redis: healthy})
		responses := joinedProbes(t, handler, 11, release)
		if calls.Load() != 1 {
			t.Fatalf("shared check calls = %d, want 1", calls.Load())
		}
		for i, response := range responses {
			if response.Code != http.StatusOK || strings.Contains(response.Body.String(), `"busy"`) {
				t.Fatalf("joined readiness %d: %d %s", i, response.Code, response.Body.String())
			}
		}
	})
}

// The held check is the only work that can still block a probe after Wait.
func joinedProbes(t *testing.T, handler http.HandlerFunc, n int, release chan struct{}) []*httptest.ResponseRecorder {
	t.Helper()
	responses := make([]*httptest.ResponseRecorder, n)
	done := make(chan struct{}, n)
	for i := range responses {
		responses[i] = httptest.NewRecorder()
		go func() {
			handler(responses[i], httptest.NewRequest("GET", "/health/ready", nil))
			done <- struct{}{}
		}()
	}
	synctest.Wait()
	early := len(done)
	close(release)
	for range responses {
		<-done
	}
	if early != 0 {
		t.Fatalf("%d probes returned before the shared check", early)
	}
	return responses
}

func TestReadinessJoinedFailureHealsForNextRun(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		release := make(chan struct{})
		var calls atomic.Int32
		handler := readyHandler(HealthDeps{DB: func(context.Context) error {
			<-release
			if calls.Add(1) == 1 {
				return fmt.Errorf("database down")
			}
			return nil
		}, Redis: func(context.Context) error { return nil }})
		for i, response := range joinedProbes(t, handler, 11, release) {
			if response.Code != http.StatusServiceUnavailable || !strings.Contains(response.Body.String(), `"database":"failed"`) {
				t.Fatalf("joined failure %d: %d %s", i, response.Code, response.Body.String())
			}
		}
		response := httptest.NewRecorder()
		handler(response, httptest.NewRequest("GET", "/health/ready", nil))
		if response.Code != http.StatusOK || calls.Load() != 2 {
			t.Fatalf("healed readiness: calls=%d %d %s", calls.Load(), response.Code, response.Body.String())
		}
	})
}

func TestReadinessFirstCallerCancellationDoesNotCancelSharedRun(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		release := make(chan struct{})
		var calls atomic.Int32
		entered := make(chan context.Context, 1)
		handler := readyHandler(HealthDeps{DB: func(ctx context.Context) error {
			if calls.Add(1) == 1 {
				entered <- ctx
			}
			<-release
			return ctx.Err()
		}, Redis: func(context.Context) error { return nil }})
		type key struct{}
		firstCtx, cancel := context.WithCancel(context.WithValue(t.Context(), key{}, "first"))
		first, second := httptest.NewRecorder(), httptest.NewRecorder()
		firstDone, secondDone := make(chan struct{}), make(chan struct{})
		go func() {
			handler(first, httptest.NewRequest("GET", "/health/ready", nil).WithContext(firstCtx))
			close(firstDone)
		}()
		runCtx := <-entered
		go func() {
			handler(second, httptest.NewRequest("GET", "/health/ready", nil))
			close(secondDone)
		}()
		synctest.Wait()
		cancel()
		synctest.Wait()
		select {
		case <-firstDone:
			if first.Code != http.StatusServiceUnavailable || !strings.Contains(first.Body.String(), `"database":"timeout"`) {
				t.Errorf("cancelled caller: %d %s", first.Code, first.Body.String())
			}
		default:
			t.Error("cancelled caller did not return")
		}
		select {
		case <-secondDone:
			t.Error("joined caller returned before release")
		default:
		}
		if runCtx.Err() != nil || runCtx.Value(key{}) != "first" {
			t.Errorf("shared context after first caller left: err=%v value=%v", runCtx.Err(), runCtx.Value(key{}))
		}
		close(release)
		<-secondDone
		if second.Code != http.StatusOK || calls.Load() != 1 {
			t.Fatalf("joined caller: calls=%d %d %s", calls.Load(), second.Code, second.Body.String())
		}
	})
}

func TestReadinessDatabaseTimeoutDoesNotHideQuickRedis(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		release := make(chan struct{})
		defer close(release)
		handler := readyHandler(HealthDeps{
			DB:    func(context.Context) error { <-release; return nil },
			Redis: func(context.Context) error { return nil },
		})
		start := time.Now()
		code, body, raw := probeReady(t, handler)
		if time.Since(start) != ReadinessTimeout || code != http.StatusServiceUnavailable || body.Checks["database"] != "timeout" || body.Checks["redis"] != "ok" {
			t.Fatalf("mixed timeout response after %v: %d %s", time.Since(start), code, raw)
		}
	})
}

func TestReadinessHungCheckTimesOutWithoutStartingAgain(t *testing.T) {
	healthy := func(context.Context) error { return nil }
	entered, release := make(chan struct{}), make(chan struct{})
	var once sync.Once
	var calls atomic.Int32
	handler := readyHandler(HealthDeps{DB: func(context.Context) error {
		calls.Add(1)
		once.Do(func() { close(entered) })
		<-release
		return nil
	}, Redis: healthy})
	probe := func() *httptest.ResponseRecorder {
		response := httptest.NewRecorder()
		handler(response, httptest.NewRequest("GET", "/health/ready", nil))
		return response
	}
	first := make([]*httptest.ResponseRecorder, 5)
	done := make(chan struct{}, len(first))
	for i := range first {
		go func(i int) { first[i] = probe(); done <- struct{}{} }(i)
	}
	<-entered
	for range first {
		select {
		case <-done:
		case <-time.After(ReadinessTimeout + 500*time.Millisecond):
			t.Fatal("hung readiness did not time out")
		}
	}
	for i, response := range first {
		if response.Code != http.StatusServiceUnavailable || !strings.Contains(response.Body.String(), `"database":"timeout"`) {
			t.Fatalf("first timeout %d: %d %s", i, response.Code, response.Body.String())
		}
	}
	second := make([]*httptest.ResponseRecorder, 5)
	for i := range second {
		go func(i int) { second[i] = probe(); done <- struct{}{} }(i)
	}
	for range second {
		select {
		case <-done:
		case <-time.After(time.Second):
			t.Fatal("joined timeout did not return promptly")
		}
	}
	if calls.Load() != 1 {
		t.Fatalf("hung check calls = %d, want 1", calls.Load())
	}
	close(release)
	deadline := time.Now().Add(time.Second)
	for {
		response := probe()
		if response.Code == http.StatusOK && calls.Load() == 2 {
			break
		}
		if time.Now().After(deadline) {
			t.Fatalf("post-release readiness: calls=%d code=%d body=%s", calls.Load(), response.Code, response.Body.String())
		}
		time.Sleep(time.Millisecond)
	}
}

func TestReadinessJoinedAdvisoryUsesSharedResult(t *testing.T) {
	ok := func(context.Context) error { return nil }
	for name, advisoryErr := range map[string]error{"healthy": nil, "failed": fmt.Errorf("source unavailable")} {
		t.Run(name, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				release := make(chan struct{})
				var calls atomic.Int32
				handler := readyHandler(HealthDeps{DB: ok, Redis: ok, Advisory: map[string]Check{"source": func(context.Context) error {
					calls.Add(1)
					<-release
					return advisoryErr
				}}})
				responses := joinedProbes(t, handler, 3, release)
				if calls.Load() != 1 {
					t.Fatalf("advisory calls = %d, want 1", calls.Load())
				}
				for i, response := range responses {
					if response.Code != http.StatusOK {
						t.Fatalf("advisory %d: %d %s", i, response.Code, response.Body.String())
					}
					if advisoryErr == nil && strings.Contains(response.Body.String(), "advisories") {
						t.Fatalf("healthy advisory listed: %s", response.Body.String())
					}
					if advisoryErr != nil && !strings.Contains(response.Body.String(), `"source":{"status":"unavailable"}`) {
						t.Fatalf("failed advisory missing: %s", response.Body.String())
					}
				}
			})
		})
	}
}

func TestReadinessJoinedPanicDoesNotCrashAndNextRunStarts(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		ok := func(context.Context) error { return nil }
		release := make(chan struct{})
		var calls atomic.Int32
		handler := readyHandler(HealthDeps{DB: func(context.Context) error {
			calls.Add(1)
			<-release
			panic("probe failed")
		}, Redis: ok})
		responses := joinedProbes(t, handler, 3, release)
		for i, response := range responses {
			if response.Code != http.StatusServiceUnavailable || !strings.Contains(response.Body.String(), `"database":"failed"`) || strings.Contains(response.Body.String(), "probe failed") {
				t.Fatalf("panic response %d: %d %s", i, response.Code, response.Body.String())
			}
		}
		if calls.Load() != 1 {
			t.Fatalf("panic check calls = %d, want 1", calls.Load())
		}
		response := httptest.NewRecorder()
		handler(response, httptest.NewRequest("GET", "/health/ready", nil))
		if response.Code != http.StatusServiceUnavailable || calls.Load() != 2 {
			t.Fatalf("panic next run: calls=%d code=%d body=%s", calls.Load(), response.Code, response.Body.String())
		}
	})
}

func TestLocalRequestBudgetBoundsMemoryAndExpiresEntries(t *testing.T) {
	store := newMemStore()
	store.lastSweep = time.Now().Add(-2 * time.Minute)
	store.entries["expired"] = memEntry{count: 2, resetAt: time.Now().Add(-time.Second)}
	store.entries["live"] = memEntry{count: 1, resetAt: time.Now().Add(time.Minute)}
	if ok, remaining := store.check("live", 2, time.Minute); !ok || remaining != 0 {
		t.Fatalf("live allowance %t %d", ok, remaining)
	}
	if _, exists := store.entries["expired"]; exists {
		t.Fatal("expired request budget retained")
	}
	if ok, _ := store.check(strings.Repeat("x", 513), 2, time.Minute); ok {
		t.Fatal("unbounded budget identity admitted")
	}
	for i := len(store.entries); i < 10000; i++ {
		store.entries[fmt.Sprint(i)] = memEntry{resetAt: time.Now().Add(time.Minute)}
	}
	if ok, _ := store.check("new-identity", 2, time.Minute); ok {
		t.Fatal("unbounded budget cardinality admitted")
	}
	store.entries["renew"] = memEntry{count: 10, resetAt: time.Now().Add(-time.Second)}
	if ok, remaining := store.check("renew", 2, time.Minute); !ok || remaining != 1 {
		t.Fatalf("expired allowance %t %d", ok, remaining)
	}
	middleware, err := APIKeyAuth(APIKeyOptions{APIKey: "private-fixture-key", RoutePrefix: "/admin"})
	if err != nil {
		t.Fatal(err)
	}
	called := 0
	handler := middleware(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { called++; w.WriteHeader(204) }))
	for _, tc := range []struct {
		path, key string
		status    int
	}{{"/public", "", 204}, {"/admin", "", 401}, {"/admin", strings.Repeat("x", 4097), 401}, {"/admin", "private-fixture-key", 204}} {
		request := httptest.NewRequest("GET", tc.path, nil)
		request.Header.Set("X-API-Key", tc.key)
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, request)
		if response.Code != tc.status {
			t.Fatalf("API key boundary %d", response.Code)
		}
	}
	if called != 2 {
		t.Fatalf("protected handler invoked %d times", called)
	}
	response := httptest.NewRecorder()
	WriteRateLimited(response, 0, "budget exhausted")
	var body map[string]any
	if response.Code != 429 || response.Header().Get("Retry-After") != "1" || json.Unmarshal(response.Body.Bytes(), &body) != nil {
		t.Fatalf("minimum retry %d %s", response.Code, response.Body.String())
	}
	if itoa(0) != "0" {
		t.Fatal("zero memory counter changed")
	}
}

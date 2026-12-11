package http

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"
)

type advisoryBody struct {
	Status     string                    `json:"status"`
	Checks     map[string]string         `json:"checks"`
	Advisories map[string]map[string]any `json:"advisories"`
}

func probeReady(t *testing.T, handler http.Handler) (int, advisoryBody, string) {
	t.Helper()
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/health/ready", nil))
	var body advisoryBody
	if err := json.Unmarshal(response.Body.Bytes(), &body); err != nil {
		t.Fatalf("readiness body: %v: %s", err, response.Body.String())
	}
	return response.Code, body, response.Body.String()
}

type switchableCheck struct {
	mu  sync.Mutex
	err error
}

func (s *switchableCheck) set(err error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.err = err
}

func (s *switchableCheck) check(context.Context) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.err
}

type lockedBuffer struct {
	mu  sync.Mutex
	buf bytes.Buffer
}

func (b *lockedBuffer) Write(p []byte) (int, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.buf.Write(p)
}

func (b *lockedBuffer) lines() []map[string]any {
	b.mu.Lock()
	defer b.mu.Unlock()
	var out []map[string]any
	for _, line := range bytes.Split(bytes.TrimSpace(b.buf.Bytes()), []byte("\n")) {
		if len(line) == 0 {
			continue
		}
		var entry map[string]any
		if err := json.Unmarshal(line, &entry); err == nil {
			out = append(out, entry)
		}
	}
	return out
}

// TestAdvisoryCheckDoesNotFailReadiness: a failing, panicking or slow advisory
// check leaves the status and the HTTP code alone, while the existing checks
// still fail readiness exactly as before.
func TestAdvisoryCheckDoesNotFailReadiness(t *testing.T) {
	ok := func(context.Context) error { return nil }
	down := func(context.Context) error { return errors.New("down") }
	for name, advisory := range map[string]Check{
		"failing":   down,
		"behind":    func(context.Context) error { return AdvisoryBehind(250, errors.New("lag 250 blocks")) },
		"panicking": func(context.Context) error { panic("source probe") },
		"slow": func(ctx context.Context) error {
			<-ctx.Done()
			return ctx.Err()
		},
	} {
		t.Run(name, func(t *testing.T) {
			router := NewRouter(ServerOptions{Health: HealthDeps{DB: ok, Redis: ok, Custom: map[string]Check{"upstream": ok}, Advisory: map[string]Check{"source": advisory}, Logger: slog.New(slog.NewJSONHandler(&lockedBuffer{}, nil))}})
			code, body, raw := probeReady(t, router)
			if code != http.StatusOK || body.Status != "ok" {
				t.Fatalf("advisory failure changed readiness: %d %s", code, raw)
			}
			if _, listed := body.Checks["source"]; listed {
				t.Fatalf("advisory listed among the checks: %s", raw)
			}
			if body.Checks["database"] != "ok" || body.Checks["upstream"] != "ok" {
				t.Fatalf("checks: %s", raw)
			}
		})
	}
	// The existing checks keep failing readiness, whatever the advisory says.
	for name, deps := range map[string]HealthDeps{
		"database down": {DB: down, Redis: ok, Advisory: map[string]Check{"source": ok}},
		"custom down":   {DB: ok, Redis: ok, Custom: map[string]Check{"upstream": down}, Advisory: map[string]Check{"source": down}},
		"collision":     {DB: ok, Redis: ok, Custom: map[string]Check{"source": ok}, Advisory: map[string]Check{"source": ok}},
		"reserved":      {DB: ok, Redis: ok, Advisory: map[string]Check{"database": ok}},
		"invalid name":  {DB: ok, Redis: ok, Advisory: map[string]Check{"Bad Name": ok}},
		"nil advisory":  {DB: ok, Redis: ok, Advisory: map[string]Check{"source": nil}},
	} {
		deps.Logger = slog.New(slog.NewJSONHandler(&lockedBuffer{}, nil))
		code, body, raw := probeReady(t, NewRouter(ServerOptions{Health: deps}))
		if code != http.StatusServiceUnavailable || body.Status != "degraded" {
			t.Fatalf("%s: readiness %d %s", name, code, raw)
		}
	}
	// With no advisory registered the body is the one it always was.
	code, _, raw := probeReady(t, NewRouter(ServerOptions{Health: HealthDeps{DB: ok, Redis: ok}}))
	if code != http.StatusOK || strings.Contains(raw, "advisories") {
		t.Fatalf("plain readiness: %d %s", code, raw)
	}
}

// TestAdvisoryCheckIsListedWithItsWord: a failing advisory is listed under
// "advisories" with "behind" and the lag, or with "unavailable"; a passing
// advisory is not listed.
func TestAdvisoryCheckIsListedWithItsWord(t *testing.T) {
	ok := func(context.Context) error { return nil }
	source := &switchableCheck{}
	router := NewRouter(ServerOptions{Health: HealthDeps{DB: ok, Redis: ok, Advisory: map[string]Check{"source": source.check}, Logger: slog.New(slog.NewJSONHandler(&lockedBuffer{}, nil))}})

	code, body, raw := probeReady(t, router)
	if code != http.StatusOK || len(body.Advisories) != 0 || strings.Contains(raw, "advisories") {
		t.Fatalf("current source listed: %d %s", code, raw)
	}

	source.set(fmt.Errorf("canonical source: %w", AdvisoryBehind(1401, errors.New("lag 1401 blocks"))))
	code, body, raw = probeReady(t, router)
	if code != http.StatusOK || body.Status != "ok" || body.Advisories["source"]["status"] != AdvisoryStatusBehind || body.Advisories["source"]["lag_blocks"] != float64(1401) {
		t.Fatalf("behind source: %d %s", code, raw)
	}

	source.set(errors.New("no lease"))
	code, body, raw = probeReady(t, router)
	if code != http.StatusOK || body.Advisories["source"]["status"] != AdvisoryStatusUnavailable {
		t.Fatalf("unavailable source: %d %s", code, raw)
	}
	if _, lag := body.Advisories["source"]["lag_blocks"]; lag {
		t.Fatalf("unavailable source carries a lag: %s", raw)
	}
	if strings.Contains(raw, "no lease") {
		t.Fatalf("advisory cause leaked into the body: %s", raw)
	}

	// A database that is down is the database check's failure; the advisory
	// that cannot read through it adds no second failure.
	failingDB := func(context.Context) error { return errors.New("connection refused") }
	code, body, raw = probeReady(t, NewRouter(ServerOptions{Health: HealthDeps{DB: failingDB, Redis: ok, Advisory: map[string]Check{"source": failingDB}, Logger: slog.New(slog.NewJSONHandler(&lockedBuffer{}, nil))}}))
	if code != http.StatusServiceUnavailable || body.Checks["database"] != "failed" || body.Advisories["source"]["status"] != AdvisoryStatusUnavailable {
		t.Fatalf("database down: %d %s", code, raw)
	}
	for name, status := range body.Checks {
		if name != "database" && name != "memory_alloc_mb" && status != "ok" {
			t.Fatalf("second failure %s=%s: %s", name, status, raw)
		}
	}

	source.set(nil)
	code, body, raw = probeReady(t, router)
	if code != http.StatusOK || len(body.Advisories) != 0 {
		t.Fatalf("recovered source still listed: %d %s", code, raw)
	}
}

// TestAdvisoryCheckLogsOnChangeAndOncePerMinute: a failing advisory is logged
// when its word changes and at most once a minute otherwise.
func TestAdvisoryCheckLogsOnChangeAndOncePerMinute(t *testing.T) {
	ok := func(context.Context) error { return nil }
	source := &switchableCheck{}
	logs := &lockedBuffer{}
	var clockMu sync.Mutex
	now := time.Date(2026, time.December, 11, 12, 0, 0, 0, time.UTC)
	clock := func() time.Time {
		clockMu.Lock()
		defer clockMu.Unlock()
		return now
	}
	advance := func(d time.Duration) {
		clockMu.Lock()
		defer clockMu.Unlock()
		now = now.Add(d)
	}
	router := NewRouter(ServerOptions{Health: HealthDeps{DB: ok, Redis: ok, Advisory: map[string]Check{"source": source.check}, Now: clock, Logger: slog.New(slog.NewJSONHandler(logs, nil))}})
	advisoryLines := func() []map[string]any {
		var out []map[string]any
		for _, entry := range logs.lines() {
			if entry["check"] == "source" {
				out = append(out, entry)
			}
		}
		return out
	}
	probe := func() {
		t.Helper()
		if code, _, raw := probeReady(t, router); code != http.StatusOK {
			t.Fatalf("readiness %d %s", code, raw)
		}
	}

	probe()
	if got := advisoryLines(); len(got) != 0 {
		t.Fatalf("passing advisory logged: %v", got)
	}
	source.set(AdvisoryBehind(1500, errors.New("lag 1500 blocks")))
	for i := 0; i < 5; i++ {
		probe()
		advance(10 * time.Second)
	}
	got := advisoryLines()
	if len(got) != 1 || got[0]["status"] != AdvisoryStatusBehind || got[0]["lag_blocks"] != float64(1500) || !strings.Contains(fmt.Sprint(got[0]["err"]), "lag 1500 blocks") {
		t.Fatalf("five probes within a minute: %v", got)
	}
	advance(10 * time.Second) // a minute after the first line
	probe()
	probe()
	if got = advisoryLines(); len(got) != 2 {
		t.Fatalf("once a minute: %v", got)
	}
	source.set(errors.New("no lease"))
	probe()
	probe()
	if got = advisoryLines(); len(got) != 3 || got[2]["status"] != AdvisoryStatusUnavailable {
		t.Fatalf("word change: %v", got)
	}
	source.set(nil)
	probe()
	probe()
	if got = advisoryLines(); len(got) != 4 || got[3]["status"] != "ok" {
		t.Fatalf("recovery: %v", got)
	}
	source.set(AdvisoryBehind(10, errors.New("lag 10 blocks")))
	probe()
	if got = advisoryLines(); len(got) != 5 || got[4]["status"] != AdvisoryStatusBehind {
		t.Fatalf("failure after recovery: %v", got)
	}
	for _, entry := range advisoryLines() {
		if entry["msg"] == "readiness check failed" {
			t.Fatalf("advisory logged as a failed readiness check: %v", entry)
		}
	}
}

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

	"github.com/Sidiora-Technologies/KindleLaunch/core/trading-charts/internal/consumer"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/canonicalsource"
	sharedhttp "github.com/Sidiora-Technologies/KindleLaunch/shared/http"
)

type sourceGateReadings struct {
	mu      sync.Mutex
	reading canonicalsource.Freshness
	err     error
}

func (s *sourceGateReadings) set(f canonicalsource.Freshness, err error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.reading, s.err = f, err
}
func (s *sourceGateReadings) read(context.Context) (canonicalsource.Freshness, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.reading, s.err
}

// The readiness route reports the canonical source as a "source" check that
// fails, with the lag in its stated cause, while the source is not current.
func TestSourceGateReadinessReportsLag(t *testing.T) {
	source := &sourceGateReadings{}
	source.set(canonicalsource.Freshness{TypedHeight: 1000, HeadHeight: 1003, LagBlocks: 3, LeaseAlive: true, State: canonicalsource.StateCurrent}, nil)
	cfg, err := canonicalsource.ConfigFromEnv(func(string) string { return "" })
	if err != nil {
		t.Fatal(err)
	}
	var gateLog bytes.Buffer
	gate, err := consumer.NewSourceGate(source.read, cfg, slog.New(slog.NewTextHandler(&gateLog, nil)), time.Now)
	if err != nil {
		t.Fatal(err)
	}
	checks := map[string]sharedhttp.Check{}
	registerSourceReadiness(checks, gate)
	if _, ok := checks[sourceReadinessCheck]; !ok || sourceReadinessCheck != "source" {
		t.Fatalf("source readiness check not registered: %v", checks)
	}
	var output bytes.Buffer
	ok := func(context.Context) error { return nil }
	router := sharedhttp.NewRouter(sharedhttp.ServerOptions{Health: sharedhttp.HealthDeps{DB: ok, Redis: ok, Custom: checks, Logger: slog.New(slog.NewTextHandler(&output, nil))}})
	ready := func(want int) map[string]string {
		t.Helper()
		response := httptest.NewRecorder()
		router.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/health/ready", nil))
		if response.Code != want {
			t.Fatalf("readiness %d, want %d: %s", response.Code, want, response.Body.String())
		}
		var body struct {
			Checks map[string]string `json:"checks"`
		}
		if err := json.Unmarshal(response.Body.Bytes(), &body); err != nil {
			t.Fatal(err)
		}
		return body.Checks
	}
	if got := ready(http.StatusOK); got["source"] != "ok" {
		t.Fatalf("current source: %v", got)
	}
	source.set(canonicalsource.Freshness{TypedHeight: 1000, HeadHeight: 2401, LagBlocks: 1401, LeaseAlive: true, State: canonicalsource.StateBehind}, nil)
	if got := ready(http.StatusServiceUnavailable); got["source"] != "failed" || got["database"] != "ok" {
		t.Fatalf("behind source: %v", got)
	}
	for _, cause := range []string{"check=source", "status=failed", "behind", "lag 1401 blocks", "typed height 1000", "head height 2401"} {
		if !strings.Contains(output.String(), cause) {
			t.Fatalf("readiness cause lacks %q: %s", cause, output.String())
		}
	}
	source.set(canonicalsource.Freshness{State: canonicalsource.StateUnavailable}, errors.New("read freshness: connection refused"))
	if got := ready(http.StatusServiceUnavailable); got["source"] != "failed" {
		t.Fatalf("unreadable source: %v", got)
	}
	source.set(canonicalsource.Freshness{TypedHeight: 2400, HeadHeight: 2401, LagBlocks: 1, LeaseAlive: true, State: canonicalsource.StateCurrent}, nil)
	if got := ready(http.StatusOK); got["source"] != "ok" {
		t.Fatalf("recovered source: %v", got)
	}
}

// A gate is refused without a reader or with bounds that are not positive.
func TestSourceGateRejectsIncompleteConfiguration(t *testing.T) {
	source := &sourceGateReadings{}
	good := canonicalsource.Config{MaxLagBlocks: 1400, StallSeconds: 120}
	if _, err := consumer.NewSourceGate(nil, good, nil, nil); err == nil {
		t.Fatal("gate without a reader")
	}
	if _, err := consumer.NewSourceGate(source.read, canonicalsource.Config{}, nil, nil); err == nil {
		t.Fatal("gate without bounds")
	}
	if _, err := consumer.NewCanonicalSourceGate(nil, "canonical", good, nil); err == nil {
		t.Fatal("gate without a database")
	}
	t.Setenv(canonicalsource.EnvMaxLagBlocks, "0")
	if _, err := sourceGateConfig(); err == nil {
		t.Fatal("non-positive CANONICAL_MAX_LAG_BLOCKS admitted")
	}
	t.Setenv(canonicalsource.EnvMaxLagBlocks, "")
	t.Setenv(canonicalsource.EnvStallSeconds, "30")
	if cfg, err := sourceGateConfig(); err != nil || cfg.MaxLagBlocks != canonicalsource.DefaultMaxLagBlocks || cfg.StallSeconds != 30 {
		t.Fatalf("settings: %+v, %v", cfg, err)
	}
}

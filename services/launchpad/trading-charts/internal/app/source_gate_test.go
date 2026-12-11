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

// The readiness route reports the canonical source as a "source" advisory,
// with the lag in its stated cause, while the source is not current; the
// advisory does not fail readiness.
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
	advisories := map[string]sharedhttp.Check{}
	registerSourceReadiness(advisories, gate)
	if _, ok := advisories[sourceReadinessCheck]; !ok || sourceReadinessCheck != "source" {
		t.Fatalf("source readiness advisory not registered: %v", advisories)
	}
	var output bytes.Buffer
	ok := func(context.Context) error { return nil }
	router := sharedhttp.NewRouter(sharedhttp.ServerOptions{Health: sharedhttp.HealthDeps{DB: ok, Redis: ok, Advisory: advisories, Logger: slog.New(slog.NewTextHandler(&output, nil))}})
	ready := func(want int) map[string]string {
		t.Helper()
		response := httptest.NewRecorder()
		router.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/health/ready", nil))
		if response.Code != want {
			t.Fatalf("readiness %d, want %d: %s", response.Code, want, response.Body.String())
		}
		var body struct {
			Checks     map[string]string         `json:"checks"`
			Advisories map[string]map[string]any `json:"advisories"`
		}
		if err := json.Unmarshal(response.Body.Bytes(), &body); err != nil {
			t.Fatal(err)
		}
		got := map[string]string{"database": body.Checks["database"], "source": "ok"}
		if advisory, listed := body.Advisories["source"]; listed {
			got["source"], _ = advisory["status"].(string)
		}
		return got
	}
	if got := ready(http.StatusOK); got["source"] != "ok" {
		t.Fatalf("current source: %v", got)
	}
	source.set(canonicalsource.Freshness{TypedHeight: 1000, HeadHeight: 2401, LagBlocks: 1401, LeaseAlive: true, State: canonicalsource.StateBehind}, nil)
	if got := ready(http.StatusOK); got["source"] != "behind" || got["database"] != "ok" {
		t.Fatalf("behind source: %v", got)
	}
	for _, cause := range []string{"check=source", "status=behind", "behind", "lag 1401 blocks", "typed height 1000", "head height 2401"} {
		if !strings.Contains(output.String(), cause) {
			t.Fatalf("readiness cause lacks %q: %s", cause, output.String())
		}
	}
	source.set(canonicalsource.Freshness{State: canonicalsource.StateUnavailable}, errors.New("read freshness: connection refused"))
	if got := ready(http.StatusOK); got["source"] != "unavailable" {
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

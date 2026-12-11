package app

import (
	"bytes"
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/core/trading-charts/internal/consumer"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/canonicalsource"
	sharedhttp "github.com/Sidiora-Technologies/KindleLaunch/shared/http"
)

// TestSourceBehindIsAdvisory: while the canonical source is behind the ready
// answer is 200 with "source" listed as an advisory with its lag; once the
// source is current it is 200 without the advisory.
func TestSourceBehindIsAdvisory(t *testing.T) {
	source := &sourceGateReadings{}
	cfg, err := canonicalsource.ConfigFromEnv(func(string) string { return "" })
	if err != nil {
		t.Fatal(err)
	}
	gate, err := consumer.NewSourceGate(source.read, cfg, slog.New(slog.NewTextHandler(&bytes.Buffer{}, nil)), time.Now)
	if err != nil {
		t.Fatal(err)
	}
	advisories := map[string]sharedhttp.Check{}
	registerSourceReadiness(advisories, gate)
	ok := func(context.Context) error { return nil }
	router := sharedhttp.NewRouter(sharedhttp.ServerOptions{Health: sharedhttp.HealthDeps{DB: ok, Redis: ok, Custom: map[string]sharedhttp.Check{}, Advisory: advisories, Logger: slog.New(slog.NewTextHandler(&bytes.Buffer{}, nil))}})
	ready := func() (int, map[string]map[string]any, map[string]string) {
		t.Helper()
		response := httptest.NewRecorder()
		router.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/health/ready", nil))
		var body struct {
			Checks     map[string]string         `json:"checks"`
			Advisories map[string]map[string]any `json:"advisories"`
		}
		if err := json.Unmarshal(response.Body.Bytes(), &body); err != nil {
			t.Fatal(err)
		}
		return response.Code, body.Advisories, body.Checks
	}
	source.set(canonicalsource.Freshness{TypedHeight: 1000, HeadHeight: 2401, LagBlocks: 1401, LeaseAlive: true, State: canonicalsource.StateBehind}, nil)
	code, advisories2, checks := ready()
	if code != http.StatusOK || advisories2["source"]["status"] != "behind" || advisories2["source"]["lag_blocks"] != float64(1401) {
		t.Fatalf("behind source: %d %v %v", code, advisories2, checks)
	}
	if _, listed := checks["source"]; listed {
		t.Fatalf("source still a readiness check: %v", checks)
	}
	source.set(canonicalsource.Freshness{LeaseAlive: false, State: canonicalsource.StateUnavailable}, nil)
	if code, advisories2, _ = ready(); code != http.StatusOK || advisories2["source"]["status"] != "unavailable" {
		t.Fatalf("source without a lease: %d %v", code, advisories2)
	}
	source.set(canonicalsource.Freshness{TypedHeight: 2400, HeadHeight: 2401, LagBlocks: 1, LeaseAlive: true, State: canonicalsource.StateCurrent}, nil)
	if code, advisories2, _ = ready(); code != http.StatusOK || len(advisories2) != 0 {
		t.Fatalf("current source: %d %v", code, advisories2)
	}
}

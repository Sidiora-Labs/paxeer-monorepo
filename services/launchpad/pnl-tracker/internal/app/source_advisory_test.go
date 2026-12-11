package app

import (
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/core/pnl-tracker/internal/consumerhealth"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/canonicalsource"
	sharedhttp "github.com/Sidiora-Technologies/KindleLaunch/shared/http"
)

// TestSourceBehindIsAdvisory: while the canonical source of a consumer is
// behind the ready answer is 200 with the consumer listed as an advisory with
// its lag; once the source is current it is 200 without the advisory.
func TestSourceBehindIsAdvisory(t *testing.T) {
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	inventory := consumerhealth.New("inventory_consumer", time.Minute, logger, time.Now)
	live := consumerhealth.New("live_wallet_consumer", time.Minute, logger, time.Now)
	advisories := map[string]sharedhttp.Check{}
	registerConsumerAdvisory(advisories, "inventory_consumer", inventory)
	registerConsumerAdvisory(advisories, "live_wallet_consumer", live)
	ok := func(context.Context) error { return nil }
	router := sharedhttp.NewRouter(sharedhttp.ServerOptions{Health: sharedhttp.HealthDeps{DB: ok, Redis: ok, Custom: map[string]sharedhttp.Check{}, Advisory: advisories, Logger: logger}})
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
	inventory.RecordSource(canonicalsource.Freshness{TypedHeight: 100, HeadHeight: 2100, LagBlocks: 2000, LeaseAlive: true, State: canonicalsource.StateBehind})
	live.RecordSource(canonicalsource.Freshness{TypedHeight: 100, HeadHeight: 101, LagBlocks: 1, LeaseAlive: false, State: canonicalsource.StateUnavailable})
	code, listed, checks := ready()
	if code != http.StatusOK || listed["inventory_consumer"]["status"] != "behind" || listed["inventory_consumer"]["lag_blocks"] != float64(2000) || listed["live_wallet_consumer"]["status"] != "unavailable" {
		t.Fatalf("source not current: %d %v %v", code, listed, checks)
	}
	for _, name := range []string{"inventory_consumer", "live_wallet_consumer"} {
		if _, found := checks[name]; found {
			t.Fatalf("%s still a readiness check: %v", name, checks)
		}
	}
	current := canonicalsource.Freshness{TypedHeight: 2100, HeadHeight: 2101, LagBlocks: 1, LeaseAlive: true, State: canonicalsource.StateCurrent}
	inventory.RecordSource(current)
	live.RecordSource(current)
	if code, listed, _ = ready(); code != http.StatusOK || len(listed) != 0 {
		t.Fatalf("current source: %d %v", code, listed)
	}
}

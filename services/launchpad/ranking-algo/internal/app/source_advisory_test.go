package app

import (
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"

	sharedhttp "github.com/Sidiora-Technologies/KindleLaunch/shared/http"
)

// TestSourceBehindIsAdvisory: while the canonical source is behind the ready
// answer is 200 with canonical_source listed as an advisory with its lag;
// once the source is current it is 200 without the advisory.
func TestSourceBehindIsAdvisory(t *testing.T) {
	monitor, querier, _, logs := newSourceMonitorFixture(t)
	advisories := map[string]sharedhttp.Check{}
	registerSourceAdvisory(advisories, monitor)
	ok := func(context.Context) error { return nil }
	router := sharedhttp.NewRouter(sharedhttp.ServerOptions{Health: sharedhttp.HealthDeps{DB: ok, Redis: ok, Custom: map[string]sharedhttp.Check{"ranking": ok}, Advisory: advisories, Logger: slog.New(slog.NewTextHandler(logs, nil))}})
	ready := func() (int, map[string]map[string]any, map[string]string) {
		t.Helper()
		response := httptest.NewRecorder()
		router.ServeHTTP(response, httptest.NewRequest(http.MethodGet, healthReadyPath, nil))
		var body struct {
			Checks     map[string]string         `json:"checks"`
			Advisories map[string]map[string]any `json:"advisories"`
		}
		if err := json.Unmarshal(response.Body.Bytes(), &body); err != nil {
			t.Fatal(err)
		}
		return response.Code, body.Advisories, body.Checks
	}
	querier.set(sourceRow{typed: height(1000), head: height(2500), lease: true})
	code, advisories2, checks := ready()
	if code != http.StatusOK || advisories2["canonical_source"]["status"] != "behind" || advisories2["canonical_source"]["lag_blocks"] != float64(1500) {
		t.Fatalf("behind source: %d %v %v", code, advisories2, checks)
	}
	if _, listed := checks["canonical_source"]; listed {
		t.Fatalf("canonical_source still a readiness check: %v", checks)
	}
	querier.set(sourceRow{typed: height(1000), head: height(1001), lease: false})
	if code, advisories2, _ = ready(); code != http.StatusOK || advisories2["canonical_source"]["status"] != "unavailable" {
		t.Fatalf("leaseless source: %d %v", code, advisories2)
	}
	querier.set(sourceRow{typed: height(1000), head: height(1003), lease: true})
	if code, advisories2, _ = ready(); code != http.StatusOK || len(advisories2) != 0 {
		t.Fatalf("current source: %d %v", code, advisories2)
	}
}

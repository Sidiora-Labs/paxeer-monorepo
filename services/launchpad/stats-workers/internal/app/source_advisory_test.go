package app

import (
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"

	sharedhttp "github.com/Sidiora-Technologies/KindleLaunch/shared/http"
)

// TestSourceBehindIsAdvisory: while the canonical source is behind the ready
// answer is 200 with "source" listed as an advisory with its lag; once the
// source is current it is 200 without the advisory.
func TestSourceBehindIsAdvisory(t *testing.T) {
	f := newAppGateFixture(t)
	advisories := statsSourceAdvisories(f.runtime, appGateStream, f.gate)
	ok := func(context.Context) error { return nil }
	router := sharedhttp.NewRouter(sharedhttp.ServerOptions{Health: sharedhttp.HealthDeps{DB: ok, Redis: ok, Custom: map[string]sharedhttp.Check{"projections": ok}, Advisory: advisories, Logger: slog.New(slog.NewTextHandler(io.Discard, nil))}})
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
	f.seed(t, 1000, 1250)
	code, listed, checks := ready()
	if code != http.StatusOK || listed["source"]["status"] != "behind" || listed["source"]["lag_blocks"] != float64(250) {
		t.Fatalf("behind source: %d %v %v", code, listed, checks)
	}
	if _, found := checks["source"]; found {
		t.Fatalf("source still a readiness check: %v", checks)
	}
	if _, err := f.admin.Exec(context.Background(), `TRUNCATE indexer.indexer_ingest_leases`); err != nil {
		t.Fatal(err)
	}
	if code, listed, _ = ready(); code != http.StatusOK || listed["source"]["status"] != "unavailable" {
		t.Fatalf("source without a lease: %d %v", code, listed)
	}
	f.seed(t, 1000, 1001)
	if code, listed, _ = ready(); code != http.StatusOK || len(listed) != 0 {
		t.Fatalf("current source: %d %v", code, listed)
	}
}

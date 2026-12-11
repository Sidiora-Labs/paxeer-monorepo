package app

import (
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"

	"github.com/jackc/pgx/v5"

	"github.com/Sidiora-Technologies/KindleLaunch/shared/canonicalsource"
	sharedhttp "github.com/Sidiora-Technologies/KindleLaunch/shared/http"
)

// advisorySourceRow answers the shared freshness statement with fixed rows.
type advisorySourceRow struct {
	typed, head int64
	lease       bool
}

func (r advisorySourceRow) Scan(dest ...any) error {
	typed, head := r.typed, r.head
	*dest[0].(**int64) = &typed
	*dest[1].(**int64) = &head
	*dest[2].(*bool) = r.lease
	*dest[3].(*bool) = false
	return nil
}

type advisorySourceQuerier struct {
	mu  sync.Mutex
	row advisorySourceRow
}

func (q *advisorySourceQuerier) set(row advisorySourceRow) {
	q.mu.Lock()
	defer q.mu.Unlock()
	q.row = row
}

func (q *advisorySourceQuerier) QueryRow(context.Context, string, ...any) pgx.Row {
	q.mu.Lock()
	defer q.mu.Unlock()
	return q.row
}

// TestSourceBehindIsAdvisory: while the canonical source is behind the ready
// answer is 200 with indexer_lag listed as an advisory with its lag; once the
// source is current it is 200 without the advisory.
func TestSourceBehindIsAdvisory(t *testing.T) {
	querier := &advisorySourceQuerier{}
	source, err := newSourceFreshness(querier, "chain125-canonical", canonicalsource.Config{MaxLagBlocks: 100, StallSeconds: 120})
	if err != nil {
		t.Fatal(err)
	}
	source.maxAge = 0
	advisories := map[string]sharedhttp.Check{}
	registerIndexerLagAdvisory(advisories, source)
	ok := func(context.Context) error { return nil }
	router := sharedhttp.NewRouter(sharedhttp.ServerOptions{Health: sharedhttp.HealthDeps{DB: ok, Redis: ok, Custom: map[string]sharedhttp.Check{}, Advisory: advisories, Logger: slog.New(slog.NewTextHandler(io.Discard, nil))}})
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
	querier.set(advisorySourceRow{typed: 1000, head: 1500, lease: true})
	code, listed, checks := ready()
	if code != http.StatusOK || listed["indexer_lag"]["status"] != "behind" || listed["indexer_lag"]["lag_blocks"] != float64(500) {
		t.Fatalf("behind source: %d %v %v", code, listed, checks)
	}
	if _, found := checks["indexer_lag"]; found {
		t.Fatalf("indexer_lag still a readiness check: %v", checks)
	}
	querier.set(advisorySourceRow{typed: 1000, head: 1001, lease: false})
	if code, listed, _ = ready(); code != http.StatusOK || listed["indexer_lag"]["status"] != "unavailable" {
		t.Fatalf("source without a lease: %d %v", code, listed)
	}
	querier.set(advisorySourceRow{typed: 1000, head: 1003, lease: true})
	if code, listed, _ = ready(); code != http.StatusOK || len(listed) != 0 {
		t.Fatalf("current source: %d %v", code, listed)
	}
}

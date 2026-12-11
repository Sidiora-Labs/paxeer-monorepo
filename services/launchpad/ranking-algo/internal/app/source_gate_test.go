package app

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

	"github.com/jackc/pgx/v5"

	"github.com/Sidiora-Technologies/KindleLaunch/core/ranking-algo/internal/ranker"
	"github.com/Sidiora-Technologies/KindleLaunch/core/ranking-algo/internal/store"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/canonicalsource"
	sharedhttp "github.com/Sidiora-Technologies/KindleLaunch/shared/http"
)

// sourceRow answers the shared freshness statement with fixed indexer rows.
type sourceRow struct {
	typed, head *int64
	lease       bool
	stale       bool
	err         error
}

func (r sourceRow) Scan(dest ...any) error {
	if r.err != nil {
		return r.err
	}
	if len(dest) != 4 {
		return fmt.Errorf("unexpected scan of %d columns", len(dest))
	}
	*dest[0].(**int64) = r.typed
	*dest[1].(**int64) = r.head
	*dest[2].(*bool) = r.lease
	*dest[3].(*bool) = r.stale
	return nil
}

type sourceQuerier struct {
	mu  sync.Mutex
	row sourceRow
}

func (q *sourceQuerier) set(row sourceRow) {
	q.mu.Lock()
	defer q.mu.Unlock()
	q.row = row
}

func (q *sourceQuerier) QueryRow(context.Context, string, ...any) pgx.Row {
	q.mu.Lock()
	defer q.mu.Unlock()
	return q.row
}

func height(value int64) *int64 { return &value }

type sourceClock struct {
	mu  sync.Mutex
	now time.Time
}

func (c *sourceClock) Now() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.now
}

func (c *sourceClock) advance(d time.Duration) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.now = c.now.Add(d)
}

type sourceLogs struct {
	mu  sync.Mutex
	buf bytes.Buffer
}

func (l *sourceLogs) Write(p []byte) (int, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.buf.Write(p)
}

func (l *sourceLogs) count(message string) int {
	l.mu.Lock()
	defer l.mu.Unlock()
	return strings.Count(l.buf.String(), "msg=\""+message+"\"")
}

func (l *sourceLogs) String() string {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.buf.String()
}

func newSourceMonitorFixture(t *testing.T) (*canonicalSourceMonitor, *sourceQuerier, *sourceClock, *sourceLogs) {
	t.Helper()
	cfg, err := canonicalsource.ConfigFromEnv(func(string) string { return "" })
	if err != nil {
		t.Fatal(err)
	}
	querier := &sourceQuerier{}
	clock := &sourceClock{now: time.Date(2026, time.December, 11, 12, 0, 0, 0, time.UTC)}
	logs := &sourceLogs{}
	monitor := newCanonicalSourceMonitor(querier, "chain125-canonical", cfg, slog.New(slog.NewTextHandler(logs, nil)), clock.Now)
	return monitor, querier, clock, logs
}

// TestSourceGateReadinessReportsTheSourceFailedWithTheLag: readiness reads
// the shared definition and reports the canonical_source advisory, with the
// lag, whenever the source is behind or unavailable, without failing
// readiness.
func TestSourceGateReadinessReportsTheSourceFailedWithTheLag(t *testing.T) {
	monitor, querier, _, logs := newSourceMonitorFixture(t)
	router := sharedhttp.NewRouter(sharedhttp.ServerOptions{Health: sharedhttp.HealthDeps{
		DB:       func(context.Context) error { return nil },
		Redis:    func(context.Context) error { return nil },
		Advisory: map[string]sharedhttp.Check{"canonical_source": monitor.ready},
		Logger:   slog.New(slog.NewTextHandler(logs, nil)),
	}})
	status := func() (int, string) {
		t.Helper()
		response := httptest.NewRecorder()
		router.ServeHTTP(response, httptest.NewRequest(http.MethodGet, healthReadyPath, nil))
		var body struct {
			Advisories map[string]map[string]any `json:"advisories"`
		}
		if err := json.Unmarshal(response.Body.Bytes(), &body); err != nil {
			t.Fatal(err)
		}
		advisory, listed := body.Advisories["canonical_source"]
		if !listed {
			return response.Code, "ok"
		}
		state, _ := advisory["status"].(string)
		return response.Code, state
	}
	querier.set(sourceRow{typed: height(1000), head: height(1003), lease: true})
	if code, state := status(); code != http.StatusOK || state != "ok" {
		t.Fatalf("current source readiness = %d %s", code, state)
	}
	querier.set(sourceRow{typed: height(1000), head: height(2500), lease: true})
	if code, state := status(); code != http.StatusOK || state != "behind" {
		t.Fatalf("behind source readiness = %d %s", code, state)
	}
	if !strings.Contains(logs.String(), "check=canonical_source") || !strings.Contains(logs.String(), "lagBlocks=1500") || !strings.Contains(logs.String(), "state=behind") {
		t.Fatalf("readiness failure does not carry the lag: %s", logs.String())
	}
	querier.set(sourceRow{typed: height(1000), head: height(1001), lease: false})
	if code, state := status(); code != http.StatusOK || state != "unavailable" {
		t.Fatalf("leaseless source readiness = %d %s", code, state)
	}
	querier.set(sourceRow{err: errors.New("connection refused")})
	if code, state := status(); code != http.StatusOK || state != "unavailable" {
		t.Fatalf("unreadable source readiness = %d %s", code, state)
	}
}

// TestSourceGateMetricsAndHeartbeatCarryTheSameNumbers: /metrics is served
// even without the request telemetry, and its three gauges and the five-minute
// info heartbeat carry the reading the gate last observed.
func TestSourceGateMetricsAndHeartbeatCarryTheSameNumbers(t *testing.T) {
	monitor, _, clock, logs := newSourceMonitorFixture(t)
	handler := newRankingMetricsHandler(nil, &openFillMetrics{}, monitor)
	scrape := func() string {
		t.Helper()
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, httptest.NewRequest(http.MethodGet, metricsPath, nil))
		if response.Code != http.StatusOK {
			t.Fatalf("metrics status = %d", response.Code)
		}
		return response.Body.String()
	}
	before := scrape()
	for _, want := range []string{
		"canonical_source_typed_height{service=\"rankingd\",stream=\"chain125-canonical\"} 0\n",
		"canonical_source_state{service=\"rankingd\",stream=\"chain125-canonical\",state=\"unavailable\"} 1\n",
		"ranking_open_fill_pools{run=\"all\"} 0\n",
	} {
		if !strings.Contains(before, want) {
			t.Fatalf("metrics before a reading lack %q:\n%s", want, before)
		}
	}
	monitor.observe(canonicalsource.Freshness{TypedHeight: 1000, HeadHeight: 2500, LagBlocks: 1500, LeaseAlive: true, State: canonicalsource.StateBehind})
	body := scrape()
	for _, want := range []string{
		"# TYPE canonical_source_typed_height gauge\n",
		"canonical_source_typed_height{service=\"rankingd\",stream=\"chain125-canonical\"} 1000\n",
		"# TYPE canonical_source_head_distance_blocks gauge\n",
		"canonical_source_head_distance_blocks{service=\"rankingd\",stream=\"chain125-canonical\"} 1500\n",
		"# TYPE canonical_source_state gauge\n",
		"canonical_source_state{service=\"rankingd\",stream=\"chain125-canonical\",state=\"current\"} 0\n",
		"canonical_source_state{service=\"rankingd\",stream=\"chain125-canonical\",state=\"behind\"} 1\n",
		"canonical_source_state{service=\"rankingd\",stream=\"chain125-canonical\",state=\"unavailable\"} 0\n",
	} {
		if !strings.Contains(body, want) {
			t.Fatalf("metrics lack %q:\n%s", want, body)
		}
	}
	if logs.count("canonical source heartbeat") != 1 || !strings.Contains(logs.String(), "level=INFO msg=\"canonical source heartbeat\" stream=chain125-canonical typedHeight=1000 headHeight=2500 lagBlocks=1500 leaseAlive=true state=behind") {
		t.Fatalf("first heartbeat: %s", logs.String())
	}
	for i := 0; i < 29; i++ {
		clock.advance(10 * time.Second)
		monitor.observe(canonicalsource.Freshness{TypedHeight: 1000, HeadHeight: 2500, LagBlocks: 1500, LeaseAlive: true, State: canonicalsource.StateBehind})
	}
	if logs.count("canonical source heartbeat") != 1 {
		t.Fatalf("heartbeat repeated within five minutes: %s", logs.String())
	}
	clock.advance(10 * time.Second)
	monitor.observe(canonicalsource.Freshness{TypedHeight: 1001, HeadHeight: 1001, LeaseAlive: true, State: canonicalsource.StateCurrent})
	if logs.count("canonical source heartbeat") != 2 || !strings.Contains(logs.String(), "typedHeight=1001 headHeight=1001 lagBlocks=0 leaseAlive=true state=current") {
		t.Fatalf("five-minute heartbeat: %s", logs.String())
	}
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, httptest.NewRequest(http.MethodPost, metricsPath, nil))
	if response.Code != http.StatusMethodNotAllowed {
		t.Fatalf("metrics POST = %d", response.Code)
	}
}

// TestSourceGateRefusalSaysWhyOncePerMinute: while the source is not current
// the write side stops advancing and logs the refusal with the reading once
// per minute per run kind, then logs the recovery.
func TestSourceGateRefusalSaysWhyOncePerMinute(t *testing.T) {
	monitor, _, clock, logs := newSourceMonitorFixture(t)
	runtime := &nativeRankingRuntime{logger: slog.New(slog.NewTextHandler(logs, nil)), source: monitor, now: clock.Now}
	reading := canonicalsource.Freshness{TypedHeight: 1000, HeadHeight: 2500, LagBlocks: 1500, LeaseAlive: true, State: canonicalsource.StateBehind}
	refusal := ranker.NewRefreshRefusal("source", string(reading.State), &store.SourceNotCurrent{Reading: reading})
	for i := 0; i < 6; i++ {
		runtime.reportRefresh(true, refusal)
		clock.advance(10 * time.Second)
	}
	if got := logs.count("ranking refresh refused"); got != 1 {
		t.Fatalf("refusals logged in the first minute = %d: %s", got, logs.String())
	}
	if !strings.Contains(logs.String(), "run=new step=source class=behind typedHeight=1000 headHeight=2500 lagBlocks=1500 leaseAlive=true state=behind") {
		t.Fatalf("refusal does not say why: %s", logs.String())
	}
	runtime.reportRefresh(true, refusal)
	runtime.reportRefresh(false, refusal)
	if got := logs.count("ranking refresh refused"); got != 3 {
		t.Fatalf("refusals logged after a minute = %d: %s", got, logs.String())
	}
	runtime.reportRefresh(true, nil)
	if !strings.Contains(logs.String(), "msg=\"ranking refresh recovered\" run=new") {
		t.Fatalf("recovery not logged: %s", logs.String())
	}
}

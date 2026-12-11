package projectionstats_test

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/Sidiora-Technologies/KindleLaunch/core/stats-workers/internal/projectionstats"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/canonicalsource"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/db/production/coordinatortest"
)

const gateStream = "chain125-canonical"

// gateFixture is a coordinator-bootstrapped database: the administrator seeds
// the indexer rows and the stats runtime role reads them.
type gateFixture struct {
	admin, runtime *pgxpool.Pool
}

func openGateFixture(t *testing.T) gateFixture {
	t.Helper()
	db := coordinatortest.Bootstrap(t, os.Getenv("COORDINATOR_TEST_POSTGRES_DSN"), "stats_runtime")
	open := func(dsn string) *pgxpool.Pool {
		pool, err := pgxpool.New(context.Background(), dsn)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(pool.Close)
		return pool
	}
	return gateFixture{admin: open(db.AdminDSN), runtime: open(db.Runtimes["stats_runtime"].DSN)}
}

func (f gateFixture) exec(t *testing.T, sql string, args ...any) {
	t.Helper()
	if _, err := f.admin.Exec(context.Background(), sql, args...); err != nil {
		t.Fatalf("%s: %v", sql, err)
	}
}

func gateHash(height int64) string { return fmt.Sprintf("0x%064x", height) }

// seed writes one source: the typed watermark completed completedAgo ago, a
// healthy committed head and, when lease is set, an unexpired ingest lease.
func (f gateFixture) seed(t *testing.T, typed, head int64, completedAgo time.Duration, lease bool) {
	t.Helper()
	f.exec(t, `TRUNCATE indexer.indexer_ingest_watermarks, indexer.indexer_ingest_leases, indexer.indexer_block_completeness, indexer.indexer_committed_heads`)
	f.exec(t, `INSERT INTO indexer.indexer_ingest_watermarks(chain_id,stream_id,raw_complete_height,typed_complete_height) VALUES(125,$1,$2,$2)`, gateStream, typed)
	f.exec(t, `INSERT INTO indexer.indexer_block_completeness(chain_id,stream_id,height,block_hash,raw_count,fetch_complete,required_decode_complete,completed_at) VALUES(125,$1,$2,$3,0,true,true,clock_timestamp()-make_interval(secs=>$4))`, gateStream, typed, gateHash(typed), completedAgo.Seconds())
	f.exec(t, `INSERT INTO indexer.indexer_committed_heads(chain_id,stream_id,height,block_hash,integrity,source_id) VALUES(125,$1,$2,$3,'healthy','primary')`, gateStream, head, gateHash(head))
	if lease {
		f.exec(t, `INSERT INTO indexer.indexer_ingest_leases(chain_id,stream_id,owner_instance,fence_token,expires_at) VALUES(125,$1,'indexer-0',1,clock_timestamp()+interval '1 minute')`, gateStream)
	}
}

// recordingHandler keeps every log record for assertions.
type recordingHandler struct {
	mu      sync.Mutex
	records []slog.Record
}

func (h *recordingHandler) Enabled(context.Context, slog.Level) bool { return true }
func (h *recordingHandler) Handle(_ context.Context, r slog.Record) error {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.records = append(h.records, r.Clone())
	return nil
}
func (h *recordingHandler) WithAttrs([]slog.Attr) slog.Handler { return h }
func (h *recordingHandler) WithGroup(string) slog.Handler      { return h }
func (h *recordingHandler) count(level slog.Level, message string) int {
	h.mu.Lock()
	defer h.mu.Unlock()
	n := 0
	for _, r := range h.records {
		if r.Level == level && strings.Contains(r.Message, message) {
			n++
		}
	}
	return n
}

type fakeClock struct {
	mu  sync.Mutex
	now time.Time
}

func (c *fakeClock) Now() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.now
}
func (c *fakeClock) Advance(d time.Duration) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.now = c.now.Add(d)
}

func gateConfig(t *testing.T) canonicalsource.Config {
	t.Helper()
	cfg, err := canonicalsource.ConfigFromEnv(envMap{canonicalsource.EnvMaxLagBlocks: "100", canonicalsource.EnvStallSeconds: "60"}.Get)
	if err != nil {
		t.Fatal(err)
	}
	return cfg
}

type envMap map[string]string

func (m envMap) Get(key string) string { return m[key] }

// TestSourceGateSharedDefinition: the stats gate returns the shared reading,
// refuses every state but current, says why once per minute per loop and
// writes one heartbeat every five minutes and the three gauges.
func TestSourceGateSharedDefinition(t *testing.T) {
	ctx := context.Background()
	f := openGateFixture(t)
	cfg := gateConfig(t)
	logs := &recordingHandler{}
	clock := &fakeClock{now: time.Unix(1_800_000_000, 0)}
	gate, err := projectionstats.NewSourceGate(gateStream, cfg, slog.New(logs), clock.Now)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := projectionstats.NewSourceGate("", cfg, slog.New(logs), clock.Now); err == nil {
		t.Fatal("gate without a stream accepted")
	}

	f.seed(t, 1000, 1003, time.Second, true)
	reading, err := gate.Check(ctx, f.runtime, "legacy read model")
	if err != nil {
		t.Fatalf("current source refused: %v", err)
	}
	shared, err := canonicalsource.Read(ctx, f.runtime, gateStream, cfg)
	if err != nil || reading != shared || reading.State != canonicalsource.StateCurrent || reading.LagBlocks != 3 {
		t.Fatalf("gate reading %+v differs from the shared definition %+v (%v)", reading, shared, err)
	}
	if logs.count(slog.LevelInfo, "canonical source") != 1 {
		t.Fatal("first reading wrote no heartbeat")
	}

	// Over the bound: behind, refused, with the lag in the error.
	f.seed(t, 1000, 1500, time.Second, true)
	reading, err = gate.Check(ctx, f.runtime, "legacy read model")
	var refused *projectionstats.SourceError
	if !errors.Is(err, projectionstats.ErrSourceNotCurrent) || !errors.As(err, &refused) || refused.Reading != reading || reading.State != canonicalsource.StateBehind || reading.LagBlocks != 500 {
		t.Fatalf("behind source: reading %+v err %v", reading, err)
	}
	if !strings.Contains(err.Error(), "behind") || !strings.Contains(err.Error(), "lag 500 blocks") {
		t.Fatalf("refusal does not say why: %v", err)
	}
	// Refusals of one loop are logged once per minute; another loop says why
	// on its own; a read (no loop) does not log a refusal.
	for i := 0; i < 5; i++ {
		clock.Advance(5 * time.Second)
		if _, err := gate.Check(ctx, f.runtime, "legacy read model"); err == nil {
			t.Fatal("behind source accepted")
		}
		if _, err := gate.Check(ctx, f.runtime, ""); err == nil {
			t.Fatal("behind source accepted for a read")
		}
	}
	if n := logs.count(slog.LevelWarn, "stopped advancing"); n != 1 {
		t.Fatalf("refusal logged %d times within a minute, want 1", n)
	}
	if _, err := gate.Check(ctx, f.runtime, "transfer holders"); err == nil {
		t.Fatal("behind source accepted")
	}
	if n := logs.count(slog.LevelWarn, "stopped advancing"); n != 2 {
		t.Fatalf("second loop refusal logged %d times, want 2 in all", n)
	}
	clock.Advance(time.Minute)
	if _, err := gate.Check(ctx, f.runtime, "legacy read model"); err == nil {
		t.Fatal("behind source accepted")
	}
	if n := logs.count(slog.LevelWarn, "stopped advancing"); n != 3 {
		t.Fatalf("refusal after a minute logged %d times, want 3 in all", n)
	}

	// No lease: unavailable.
	f.seed(t, 1000, 1001, time.Second, false)
	if reading, err = gate.Check(ctx, f.runtime, ""); !errors.Is(err, projectionstats.ErrSourceNotCurrent) || reading.State != canonicalsource.StateUnavailable {
		t.Fatalf("source without a lease: reading %+v err %v", reading, err)
	}
	// Stalled: the typed height has not moved for longer than the stall window.
	f.seed(t, 1000, 1050, time.Hour, true)
	if reading, err = gate.Check(ctx, f.runtime, ""); !errors.Is(err, projectionstats.ErrSourceNotCurrent) || reading.State != canonicalsource.StateBehind {
		t.Fatalf("stalled source: reading %+v err %v", reading, err)
	}

	// Heartbeat: one every five minutes, carrying the reading.
	beats := logs.count(slog.LevelInfo, "canonical source")
	clock.Advance(5 * time.Minute)
	_, _ = gate.Check(ctx, f.runtime, "")
	_, _ = gate.Check(ctx, f.runtime, "")
	if n := logs.count(slog.LevelInfo, "canonical source"); n != beats+1 {
		t.Fatalf("heartbeats = %d, want %d", n, beats+1)
	}

	var gauges bytes.Buffer
	if err := gate.WriteGauges(&gauges, `service="statsd"`); err != nil {
		t.Fatal(err)
	}
	for _, line := range []string{
		`canonical_source_typed_height{service="statsd",stream="chain125-canonical"} 1000`,
		`canonical_source_head_distance_blocks{service="statsd",stream="chain125-canonical"} 50`,
		`canonical_source_state{service="statsd",stream="chain125-canonical",state="behind"} 1`,
		`canonical_source_state{service="statsd",stream="chain125-canonical",state="current"} 0`,
		`canonical_source_state{service="statsd",stream="chain125-canonical",state="unavailable"} 0`,
	} {
		if !strings.Contains(gauges.String(), line+"\n") {
			t.Fatalf("gauges lack %q:\n%s", line, gauges.String())
		}
	}

	// A failed read fails closed.
	cancelled, cancel := context.WithCancel(ctx)
	cancel()
	if _, err := gate.Check(cancelled, f.runtime, ""); !errors.Is(err, projectionstats.ErrSourceNotCurrent) {
		t.Fatalf("failed read accepted: %v", err)
	}
}

// TestSourceGateReadServiceServesLastGoodStale: a coherent read refuses a
// source over the bound, and the public window keeps serving the last good
// document marked stale.
func TestSourceGateReadServiceServesLastGoodStale(t *testing.T) {
	ctx := context.Background()
	f := openGateFixture(t)
	gate, err := projectionstats.NewSourceGate(gateStream, gateConfig(t), slog.New(&recordingHandler{}), time.Now)
	if err != nil {
		t.Fatal(err)
	}
	repository, err := projectionstats.NewRepository(f.runtime, "stats")
	if err != nil {
		t.Fatal(err)
	}
	reads, err := projectionstats.NewReadService(repository, projectionstats.ReadConfig{SourceSchema: "indexer", SourceStream: gateStream, ProjectionVersion: "accounting-market-v1", CursorKey: bytes.Repeat([]byte{7}, 32), CursorTTL: time.Minute, Source: gate})
	if err != nil {
		t.Fatal(err)
	}
	router := chi.NewRouter()
	now := time.Now().Unix()
	(projectionstats.PublicHandlers{Service: reads, Clock: func() time.Time { return time.Unix(now, 0) }}).Register(router)
	get := func() (int, projectionstats.WindowSnapshot) {
		t.Helper()
		recorder := httptest.NewRecorder()
		router.ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, "/v2/stats/platform?windowSeconds=3600", nil))
		var out projectionstats.WindowSnapshot
		if recorder.Code == http.StatusOK {
			if err := json.Unmarshal(recorder.Body.Bytes(), &out); err != nil {
				t.Fatal(err)
			}
		}
		return recorder.Code, out
	}

	f.seed(t, 1000, 1002, time.Second, true)
	code, good := get()
	if code != http.StatusOK || good.Stale || good.Watermark.Height != "1000" || good.Watermark.BlockHash != gateHash(1000) {
		t.Fatalf("current source: %d %+v", code, good)
	}

	f.seed(t, 1000, 1500, time.Second, true)
	if _, err := reads.Window(ctx, "", 3600, now); !errors.Is(err, projectionstats.ErrUnavailable) || !errors.Is(err, projectionstats.ErrSourceNotCurrent) {
		t.Fatalf("window over a behind source: %v", err)
	}
	code, stale := get()
	if code != http.StatusOK || !stale.Stale || stale.Watermark != good.Watermark || stale.WindowEnd != good.WindowEnd {
		t.Fatalf("behind source did not serve the last good document marked stale: %d %+v", code, stale)
	}
}

package app

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/Sidiora-Technologies/KindleLaunch/core/stats-workers/internal/consumer"
	"github.com/Sidiora-Technologies/KindleLaunch/core/stats-workers/internal/holdings"
	"github.com/Sidiora-Technologies/KindleLaunch/core/stats-workers/internal/projectionstats"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/canonicalsource"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/db/production/coordinatortest"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/queue"
)

const appGateStream = "chain125-canonical"

type appGateFixture struct {
	admin, runtime *pgxpool.Pool
	gate           *projectionstats.SourceGate
}

func newAppGateFixture(t *testing.T) appGateFixture {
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
	gate, err := projectionstats.NewSourceGate(appGateStream, canonicalsource.Config{MaxLagBlocks: 100, StallSeconds: 60}, slog.New(slog.NewTextHandler(io.Discard, nil)), time.Now)
	if err != nil {
		t.Fatal(err)
	}
	return appGateFixture{admin: open(db.AdminDSN), runtime: open(db.Runtimes["stats_runtime"].DSN), gate: gate}
}

func (f appGateFixture) seed(t *testing.T, typed, head int64) {
	t.Helper()
	hash := func(h int64) string { return fmt.Sprintf("0x%064x", h) }
	for _, statement := range []struct {
		sql  string
		args []any
	}{
		{`TRUNCATE indexer.indexer_ingest_watermarks, indexer.indexer_ingest_leases, indexer.indexer_block_completeness, indexer.indexer_committed_heads`, nil},
		{`INSERT INTO indexer.indexer_ingest_watermarks(chain_id,stream_id,raw_complete_height,typed_complete_height) VALUES(125,$1,$2,$2)`, []any{appGateStream, typed}},
		{`INSERT INTO indexer.indexer_block_completeness(chain_id,stream_id,height,block_hash,raw_count,fetch_complete,required_decode_complete) VALUES(125,$1,$2,$3,0,true,true)`, []any{appGateStream, typed, hash(typed)}},
		{`INSERT INTO indexer.indexer_committed_heads(chain_id,stream_id,height,block_hash,integrity,source_id) VALUES(125,$1,$2,$3,'healthy','primary')`, []any{appGateStream, head, hash(head)}},
		{`INSERT INTO indexer.indexer_ingest_leases(chain_id,stream_id,owner_instance,fence_token,expires_at) VALUES(125,$1,'indexer-0',1,clock_timestamp()+interval '1 minute')`, []any{appGateStream}},
	} {
		if _, err := f.admin.Exec(context.Background(), statement.sql, statement.args...); err != nil {
			t.Fatalf("%s: %v", statement.sql, err)
		}
	}
}

// TestSourceGateWriteLoopsStopAdvancing: the canonical multihop projection and
// the transfer holder catchup stop before reading source rows while the
// shared definition holds the source behind, and run once it is current.
func TestSourceGateWriteLoopsStopAdvancing(t *testing.T) {
	ctx := context.Background()
	f := newAppGateFixture(t)
	guard, err := queue.NewEpochGuard("recovery", coordinatortest.Epoch, coordinatortest.Region)
	if err != nil {
		t.Fatal(err)
	}
	multihop := &canonicalMultihopProjection{pool: f.runtime, stream: appGateStream, router: "0x" + strings.Repeat("1", 40), emitter: "0x" + strings.Repeat("2", 40), batch: 10, guard: guard, logger: slog.New(slog.NewTextHandler(io.Discard, nil)), gate: f.gate}
	holders, err := holdings.NewRepository(f.runtime, "stats_transfer_holdings")
	if err != nil {
		t.Fatal(err)
	}

	f.seed(t, 1000, 1500)
	if n, err := multihop.RunOnce(ctx); !errors.Is(err, consumer.ErrAccountingSourceUnavailable) || !errors.Is(err, projectionstats.ErrSourceNotCurrent) || n != 0 {
		t.Fatalf("multihop over a behind source: %d %v", n, err)
	}
	cursor := statsHolderCursor{after: "0xprevious"}
	if err := catchUpStatsHolders(ctx, f.runtime, holders, appGateStream, f.gate, 10, 10, &cursor); !errors.Is(err, consumer.ErrAccountingSourceUnavailable) || !errors.Is(err, projectionstats.ErrSourceNotCurrent) || cursor.after != "0xprevious" {
		t.Fatalf("holder catchup over a behind source: %v cursor %q", err, cursor.after)
	}

	f.seed(t, 1000, 1001)
	if n, err := multihop.RunOnce(ctx); err != nil || n != 0 {
		t.Fatalf("multihop over a current source: %d %v", n, err)
	}
	if _, err := f.gate.Check(ctx, f.runtime, ""); err != nil {
		t.Fatalf("current source refused: %v", err)
	}
}

// TestSourceGateReadinessReportsLag: readiness fails the source check with the
// state and the lag, and passes it when the source is current.
func TestSourceGateReadinessReportsLag(t *testing.T) {
	ctx := context.Background()
	f := newAppGateFixture(t)
	check := statsSourceReadiness(f.runtime, appGateStream, f.gate)
	f.seed(t, 1000, 1001)
	if err := check(ctx); err != nil {
		t.Fatalf("current source failed readiness: %v", err)
	}
	f.seed(t, 1000, 1250)
	err := check(ctx)
	if !errors.Is(err, projectionstats.ErrSourceNotCurrent) || !strings.Contains(err.Error(), "behind") || !strings.Contains(err.Error(), "lag 250 blocks") {
		t.Fatalf("behind source readiness: %v", err)
	}
}

// TestSourceGateJobLoopSaysWhyOncePerMinute: the job loop leaves a source
// refusal to the gate's once-per-minute report instead of logging it on every
// pass, still marks the projection unready, and the metrics carry the gauges
// and the last success of each projection.
func TestSourceGateJobLoopSaysWhyOncePerMinute(t *testing.T) {
	var output bytes.Buffer
	previous := slog.Default()
	slog.SetDefault(slog.New(slog.NewJSONHandler(&output, nil)))
	defer slog.SetDefault(previous)
	health := &statsRuntimeHealth{failures: map[string]error{}}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	refusal := &projectionstats.SourceError{Reading: canonicalsource.Freshness{TypedHeight: 1000, HeadHeight: 1500, LagBlocks: 500, LeaseAlive: true, State: canonicalsource.StateBehind}}
	calls := 0
	started := time.Now()
	err := retryStatsJob(ctx, time.Millisecond, health, "legacy read model", func(ctx context.Context) error {
		calls++
		if calls < 5 {
			return fmt.Errorf("%w: %w", consumer.ErrAccountingSourceUnavailable, refusal)
		}
		if err := health.check(ctx); !errors.Is(err, projectionstats.ErrSourceNotCurrent) {
			t.Fatalf("refusing projection reported ready: %v", err)
		}
		cancel()
		return nil
	})
	if !errors.Is(err, context.Canceled) || calls != 5 || health.check(context.Background()) != nil {
		t.Fatalf("job loop: calls %d err %v", calls, err)
	}
	if strings.Contains(output.String(), "statistics projection refresh failed") {
		t.Fatalf("source refusal logged on every pass: %s", output.String())
	}
	success := health.lastSuccess("legacy read model")
	if success.Before(started) {
		t.Fatalf("last success %v not recorded", success)
	}

	gate, err := projectionstats.NewSourceGate(appGateStream, canonicalsource.Config{MaxLagBlocks: 100, StallSeconds: 60}, slog.New(slog.NewTextHandler(io.Discard, nil)), time.Now)
	if err != nil {
		t.Fatal(err)
	}
	next := http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = io.WriteString(w, "consumer_consecutive_failures 0\n")
	})
	recorder := httptest.NewRecorder()
	statsSourceMetrics(next, gate, health, "statsd", "qualification", "zone-a").ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, "/metrics", nil))
	body := recorder.Body.String()
	labels := `service="statsd",environment="qualification",zone="zone-a"`
	for _, want := range []string{
		"consumer_consecutive_failures 0\n",
		"canonical_source_typed_height{" + labels + `,stream="chain125-canonical"} 0` + "\n",
		"canonical_source_head_distance_blocks{" + labels + `,stream="chain125-canonical"} 0` + "\n",
		"canonical_source_state{" + labels + `,stream="chain125-canonical",state="unavailable"} 1` + "\n",
		fmt.Sprintf("projection_last_success_timestamp_seconds{%s,projection=%q} %d\n", labels, "legacy read model", success.Unix()),
	} {
		if !strings.Contains(body, want) {
			t.Fatalf("metrics lack %q:\n%s", want, body)
		}
	}
}

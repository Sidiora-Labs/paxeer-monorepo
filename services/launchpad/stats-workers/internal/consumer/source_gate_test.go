package consumer

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"os"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/Sidiora-Technologies/KindleLaunch/core/stats-workers/internal/projectionstats"
	"github.com/Sidiora-Technologies/KindleLaunch/core/stats-workers/internal/store"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/canonicalsource"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/db/production/coordinatortest"
)

const sourceGateStream = "chain125-canonical"

type sourceGateFixture struct {
	admin, runtime *pgxpool.Pool
	gate           *projectionstats.SourceGate
}

func newSourceGateFixture(t *testing.T) sourceGateFixture {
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
	gate, err := projectionstats.NewSourceGate(sourceGateStream, canonicalsource.Config{MaxLagBlocks: 100, StallSeconds: 60}, slog.New(slog.NewTextHandler(io.Discard, nil)), time.Now)
	if err != nil {
		t.Fatal(err)
	}
	return sourceGateFixture{admin: open(db.AdminDSN), runtime: open(db.Runtimes["stats_runtime"].DSN), gate: gate}
}

// seed writes a source whose typed height is typed and whose newest healthy
// committed head is head, with a live lease.
func (f sourceGateFixture) seed(t *testing.T, typed, head int64) {
	t.Helper()
	hash := func(h int64) string { return fmt.Sprintf("0x%064x", h) }
	for _, statement := range []struct {
		sql  string
		args []any
	}{
		{`TRUNCATE indexer.indexer_ingest_watermarks, indexer.indexer_ingest_leases, indexer.indexer_block_completeness, indexer.indexer_committed_heads`, nil},
		{`INSERT INTO indexer.indexer_ingest_watermarks(chain_id,stream_id,raw_complete_height,typed_complete_height) VALUES(125,$1,$2,$2)`, []any{sourceGateStream, typed}},
		{`INSERT INTO indexer.indexer_block_completeness(chain_id,stream_id,height,block_hash,raw_count,fetch_complete,required_decode_complete) VALUES(125,$1,$2,$3,0,true,true)`, []any{sourceGateStream, typed, hash(typed)}},
		{`INSERT INTO indexer.indexer_committed_heads(chain_id,stream_id,height,block_hash,integrity,source_id) VALUES(125,$1,$2,$3,'healthy','primary')`, []any{sourceGateStream, head, hash(head)}},
		{`INSERT INTO indexer.indexer_ingest_leases(chain_id,stream_id,owner_instance,fence_token,expires_at) VALUES(125,$1,'indexer-0',1,clock_timestamp()+interval '1 minute')`, []any{sourceGateStream}},
	} {
		if _, err := f.admin.Exec(context.Background(), statement.sql, statement.args...); err != nil {
			t.Fatalf("%s: %v", statement.sql, err)
		}
	}
}

// TestSourceGateAccountingSourceHeight: the source-verified accounting
// consumer takes no fill while the shared definition holds the source behind.
func TestSourceGateAccountingSourceHeight(t *testing.T) {
	ctx := context.Background()
	f := newSourceGateFixture(t)
	f.seed(t, 1000, 1002)
	if height, err := verifiedSourceHeight(ctx, f.runtime, sourceGateStream, f.gate); err != nil || height != 1000 {
		t.Fatalf("current source: height %d err %v", height, err)
	}
	f.seed(t, 1000, 1200)
	height, err := verifiedSourceHeight(ctx, f.runtime, sourceGateStream, f.gate)
	if !errors.Is(err, ErrAccountingSourceUnavailable) || !errors.Is(err, projectionstats.ErrSourceNotCurrent) || height != 0 {
		t.Fatalf("behind source: height %d err %v", height, err)
	}
	if reading := f.gate.Reading(); reading.State != canonicalsource.StateBehind || reading.LagBlocks != 200 {
		t.Fatalf("gate reading %+v", reading)
	}
}

// TestSourceGateLegacyBridgeStopsAdvancing: the legacy read model bridge
// stops before any projection while the source is behind, and advances again
// once it is current.
func TestSourceGateLegacyBridgeStopsAdvancing(t *testing.T) {
	ctx := context.Background()
	f := newSourceGateFixture(t)
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	st := store.New(f.runtime)
	market, err := NewMarketConsumer(st, logger)
	if err != nil {
		t.Fatal(err)
	}
	bridge := &CanonicalLegacyBridge{Pool: f.runtime, ProjectionSchema: "stats", SourceSchema: "indexer", SourceStream: sourceGateStream, ProjectionVersion: "accounting-market-v1", Market: market, Swap: NewSwapConsumer(st, nil, logger), Holder: NewHolderTracker(st, nil, logger, 0), Batch: 10, SourceGate: f.gate}
	f.seed(t, 1000, 1500)
	applied, err := bridge.RunOnce(ctx)
	if !errors.Is(err, ErrAccountingSourceUnavailable) || !errors.Is(err, projectionstats.ErrSourceNotCurrent) || applied != 0 {
		t.Fatalf("behind source: applied %d err %v", applied, err)
	}
	f.seed(t, 1000, 1001)
	if applied, err = bridge.RunOnce(ctx); err != nil || applied != 0 {
		t.Fatalf("current source: applied %d err %v", applied, err)
	}
}

package app

import (
	"context"
	"fmt"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/shared/canonicalsource"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/db/production/coordinatortest"
	"github.com/jackc/pgx/v5/pgxpool"
)

// TestIndexerLagReadiness reads the canonical source as the API's REST
// runtime role, with the rights grants.json gives it, and holds the
// indexer_lag readiness check to the shared definition of a current source.
// The check is its own readiness entry: the network authority (attestation
// and pre-flight against the chain head) does not depend on it.
func TestIndexerLagReadiness(t *testing.T) {
	if indexerLagCheck != "indexer_lag" {
		t.Fatalf("readiness check name %q", indexerLagCheck)
	}
	const stream = "chain125-canonical"
	db := coordinatortest.Bootstrap(t, os.Getenv("COORDINATOR_TEST_POSTGRES_DSN"), "api_rest_runtime")
	open := func(dsn string) *pgxpool.Pool {
		pool, err := pgxpool.New(context.Background(), dsn)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(pool.Close)
		return pool
	}
	admin, runtime := open(db.AdminDSN), open(db.Runtimes["api_rest_runtime"].DSN)
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := admin.Exec(context.Background(), sql, args...); err != nil {
			t.Fatalf("%s: %v", sql, err)
		}
	}
	seed := func(typed, head int64, completedAgo time.Duration, lease bool) {
		t.Helper()
		exec(`TRUNCATE indexer.indexer_ingest_watermarks, indexer.indexer_ingest_leases, indexer.indexer_block_completeness, indexer.indexer_committed_heads`)
		exec(`INSERT INTO indexer.indexer_ingest_watermarks(chain_id,stream_id,raw_complete_height,typed_complete_height) VALUES(125,$1,$2,$2)`, stream, typed)
		exec(`INSERT INTO indexer.indexer_block_completeness(chain_id,stream_id,height,block_hash,raw_count,fetch_complete,required_decode_complete,completed_at) VALUES(125,$1,$2,$3,0,true,true,clock_timestamp()-make_interval(secs=>$4))`, stream, typed, fmt.Sprintf("0x%064x", typed), completedAgo.Seconds())
		exec(`INSERT INTO indexer.indexer_committed_heads(chain_id,stream_id,height,block_hash,integrity,source_id) VALUES(125,$1,$2,$3,'healthy','primary')`, stream, head, fmt.Sprintf("0x%064x", head))
		if lease {
			exec(`INSERT INTO indexer.indexer_ingest_leases(chain_id,stream_id,owner_instance,fence_token,expires_at) VALUES(125,$1,'indexer-0',1,clock_timestamp()+interval '1 minute')`, stream)
		}
	}
	cfg := canonicalsource.Config{MaxLagBlocks: 100, StallSeconds: 120}
	source, err := newSourceFreshness(runtime, stream, cfg)
	if err != nil {
		t.Fatal(err)
	}
	source.maxAge = 0
	ctx := context.Background()

	seed(1000, 1003, time.Second, true)
	if err := source.Ready(ctx); err != nil {
		t.Fatalf("current source not ready: %v", err)
	}
	if source.Behind(ctx) {
		t.Fatal("current source reported behind")
	}

	seed(1000, 1500, time.Second, true)
	err = source.Ready(ctx)
	if err == nil || !strings.Contains(err.Error(), "behind") || !strings.Contains(err.Error(), "lag_blocks=500") {
		t.Fatalf("source 500 blocks behind: %v", err)
	}
	if !source.Behind(ctx) {
		t.Fatal("lagging source not reported behind")
	}

	// A stalled indexer: a few blocks behind and not moving.
	seed(1000, 1010, time.Hour, true)
	if err := source.Ready(ctx); err == nil {
		t.Fatal("stalled source ready")
	}

	// No indexer holds the stream.
	seed(1000, 1001, time.Second, false)
	if err := source.Ready(ctx); err == nil || !strings.Contains(err.Error(), "unavailable") {
		t.Fatalf("source without a lease: %v", err)
	}
	if !source.Behind(ctx) {
		t.Fatal("unavailable source not reported behind")
	}

	// A reading is reused within its age bound.
	seed(1000, 1001, time.Second, true)
	source.maxAge, source.readAt = time.Minute, time.Time{}
	if err := source.Ready(ctx); err != nil {
		t.Fatal(err)
	}
	seed(1000, 1500, time.Second, true)
	if err := source.Ready(ctx); err != nil {
		t.Fatalf("reading within its age bound re-read: %v", err)
	}

	// The network authority's own readiness is separate: a lagging indexer
	// does not enter it, and an absent authority does not enter indexer_lag.
	if err := (&networkAuthority{}).Ready(ctx); err == nil || strings.Contains(err.Error(), "lag") {
		t.Fatalf("network authority readiness: %v", err)
	}
	if _, err := newSourceFreshness(nil, stream, cfg); err == nil {
		t.Fatal("source reading without a database accepted")
	}
	if _, err := newSourceFreshness(runtime, "", cfg); err == nil {
		t.Fatal("source reading without a stream accepted")
	}
}

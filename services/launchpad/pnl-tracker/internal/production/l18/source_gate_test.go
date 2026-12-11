package l18

import (
	"bytes"
	"context"
	"errors"
	"log/slog"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/shared/canonicalsource"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/db/production/coordinatortest"
	"github.com/jackc/pgx/v5/pgxpool"
)

// TestSourceGateIndexedCheckpoint reads the creator checkpoint as the pnl
// runtime role over the registered indexer views: it is served only while
// the canonical source is current.
func TestSourceGateIndexedCheckpoint(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()
	database := coordinatortest.Bootstrap(t, os.Getenv("PNL_TEST_POSTGRES_DSN"), "pnl_runtime")
	admin, err := pgxpool.New(ctx, database.AdminDSN)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(admin.Close)
	runtime, err := pgxpool.New(ctx, database.Runtimes["pnl_runtime"].DSN)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(runtime.Close)
	exec := func(t *testing.T, sql string, args ...any) {
		t.Helper()
		if _, err := admin.Exec(ctx, sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	const stream = "canonical-primary"
	blockHash := "0x" + strings.Repeat("a", 64)
	exec(t, `INSERT INTO indexer.indexer_ingest_watermarks(chain_id,stream_id,raw_complete_height,typed_complete_height) VALUES(125,$1,42,42)`, stream)
	exec(t, `INSERT INTO indexer.indexer_block_completeness(chain_id,stream_id,height,block_hash,raw_count,fetch_complete,required_decode_complete) VALUES(125,$1,42,$2,0,true,true)`, stream, blockHash)
	exec(t, `INSERT INTO indexer.indexer_committed_heads(chain_id,stream_id,height,block_hash,integrity,source_id) VALUES(125,$1,42,$2,'healthy','canonical-node')`, stream, blockHash)
	exec(t, `INSERT INTO indexer.indexer_ingest_leases(chain_id,stream_id,owner_instance,fence_token,expires_at) VALUES(125,$1,'indexer-a',1,clock_timestamp()+interval '1 hour')`, stream)

	var output bytes.Buffer
	now := time.Unix(1700000000, 0).UTC()
	committed := indexedCheckpoint(runtime, stream, canonicalsource.Config{MaxLagBlocks: 1400, StallSeconds: 120}, slog.New(slog.NewJSONHandler(&output, nil)), func() time.Time { return now })
	if got, err := committed(ctx); err != nil || got != (Checkpoint{42, blockHash}) {
		t.Fatalf("current source checkpoint = (%+v, %v)", got, err)
	}

	exec(t, `INSERT INTO indexer.indexer_committed_heads(chain_id,stream_id,height,block_hash,integrity,source_id) VALUES(125,$1,5042,$2,'healthy','canonical-node')`, stream, "0x"+strings.Repeat("b", 64))
	for range 3 {
		got, err := committed(ctx)
		if !errors.Is(err, ErrUnavailable) || got != (Checkpoint{}) || !strings.Contains(err.Error(), "state=behind") || !strings.Contains(err.Error(), "lag_blocks=5000") {
			t.Fatalf("behind source checkpoint = (%+v, %v)", got, err)
		}
		now = now.Add(time.Second)
	}
	if got := strings.Count(output.String(), sourceGateStoppedMessage); got != 1 {
		t.Fatalf("stop reason logged %d times in three reads, want 1: %s", got, output.String())
	}
	now = now.Add(time.Minute)
	if _, err := committed(ctx); !errors.Is(err, ErrUnavailable) {
		t.Fatal(err)
	}
	if got := strings.Count(output.String(), sourceGateStoppedMessage); got != 2 {
		t.Fatalf("stop reason logged %d times after a minute, want 2: %s", got, output.String())
	}

	exec(t, `DELETE FROM indexer.indexer_committed_heads WHERE stream_id=$1 AND height=5042`, stream)
	exec(t, `UPDATE indexer.indexer_ingest_leases SET expires_at=clock_timestamp()-interval '1 second' WHERE stream_id=$1`, stream)
	if got, err := committed(ctx); !errors.Is(err, ErrUnavailable) || got != (Checkpoint{}) || !strings.Contains(err.Error(), "state=unavailable") {
		t.Fatalf("unavailable source checkpoint = (%+v, %v)", got, err)
	}

	exec(t, `UPDATE indexer.indexer_ingest_leases SET expires_at=clock_timestamp()+interval '1 hour' WHERE stream_id=$1`, stream)
	if got, err := committed(ctx); err != nil || got != (Checkpoint{42, blockHash}) {
		t.Fatalf("recovered source checkpoint = (%+v, %v)", got, err)
	}
}

func TestSourceGateIndexedCreatorReadsItsBounds(t *testing.T) {
	t.Setenv(canonicalsource.EnvMaxLagBlocks, "0")
	if _, err := NewIndexedCreator(context.Background(), nil, nil, "canonical-primary", time.Now, ManifestDigest, nil); err == nil || !strings.Contains(err.Error(), canonicalsource.EnvMaxLagBlocks) {
		t.Fatalf("an invalid canonical lag bound: %v", err)
	}
}

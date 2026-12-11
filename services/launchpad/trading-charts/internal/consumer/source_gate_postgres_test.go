package consumer

import (
	"context"
	"errors"
	"fmt"
	"os"
	"testing"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/core/trading-charts/internal/internaltest"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/canonicalsource"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/db/production/coordinatortest"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// The source authority and the readiness gate read the canonical source as
// the charts runtime role, through the reviewed indexer views, in the
// completeness transaction's isolation.
func TestSourceGatePostgresRuntimeRole(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()
	database := coordinatortest.Bootstrap(t, os.Getenv(internaltest.PostgresEnv), "candles_runtime")
	open := func(dsn string) *pgxpool.Pool {
		pool, err := pgxpool.New(ctx, dsn)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(pool.Close)
		return pool
	}
	admin, runtime := open(database.AdminDSN), open(database.Runtimes["candles_runtime"].DSN)
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := admin.Exec(ctx, sql, args...); err != nil {
			t.Fatalf("%s: %v", sql, err)
		}
	}
	const stream = "canonical-primary"
	hash := func(height int64) string { return fmt.Sprintf("0x%064x", height) }
	exec(`INSERT INTO indexer.indexer_ingest_watermarks(chain_id,stream_id,raw_complete_height,typed_complete_height) VALUES(125,$1,1000,1000)`, stream)
	exec(`INSERT INTO indexer.indexer_block_completeness(chain_id,stream_id,height,block_hash,raw_count,fetch_complete,required_decode_complete,completed_at) VALUES(125,$1,1000,$2,0,true,true,clock_timestamp())`, stream, hash(1000))
	exec(`INSERT INTO indexer.indexer_ingest_leases(chain_id,stream_id,owner_instance,fence_token,expires_at) VALUES(125,$1,'indexer-0',1,clock_timestamp()+interval '1 minute')`, stream)
	head := func(height int64) {
		t.Helper()
		exec(`INSERT INTO indexer.indexer_committed_heads(chain_id,stream_id,height,block_hash,integrity,source_id) VALUES(125,$1,$2,$3,'healthy','primary')`, stream, height, hash(height))
	}
	head(1002)
	cfg := canonicalsource.Config{MaxLagBlocks: canonicalsource.DefaultMaxLagBlocks, StallSeconds: canonicalsource.DefaultStallSeconds}
	authority := func() (int64, sourceWatermark, error) {
		t.Helper()
		tx, err := runtime.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead})
		if err != nil {
			t.Fatal(err)
		}
		defer func() { _ = tx.Rollback(ctx) }()
		reader := postgresSourceAuthority{tx: tx, config: SourceVerifiedAccountingConfig{SourceStream: stream}}
		w, err := reader.Watermark(ctx)
		if err != nil {
			return 0, w, err
		}
		height, err := sourceAuthority{reader: reader}.watermark(ctx)
		return height, w, err
	}
	gate, err := NewCanonicalSourceGate(runtime, stream, cfg, nil)
	if err != nil {
		t.Fatal(err)
	}

	height, w, err := authority()
	if err != nil || height != 1000 || w.Source != (canonicalsource.Freshness{TypedHeight: 1000, HeadHeight: 1002, LagBlocks: 2, LeaseAlive: true, State: canonicalsource.StateCurrent}) {
		t.Fatalf("current source as runtime role: %d %+v %v", height, w, err)
	}
	if err = gate.Check(ctx); err != nil {
		t.Fatalf("current source not ready: %v", err)
	}

	// The head moves past the bound while the typed height stands still.
	head(1000 + canonicalsource.DefaultMaxLagBlocks + 1)
	_, w, err = authority()
	var notCurrent *SourceNotCurrentError
	if !errors.Is(err, ErrAccountingSourceUnavailable) || !errors.As(err, &notCurrent) || w.Source.State != canonicalsource.StateBehind || notCurrent.Freshness.LagBlocks != canonicalsource.DefaultMaxLagBlocks+1 {
		t.Fatalf("behind source served as runtime role: %+v %v", w, err)
	}
	if err = gate.Check(ctx); !errors.As(err, &notCurrent) || notCurrent.Freshness.State != canonicalsource.StateBehind {
		t.Fatalf("behind source ready: %v", err)
	}

	// The indexer is down: its lease has expired.
	exec(`UPDATE indexer.indexer_ingest_leases SET expires_at=clock_timestamp()-interval '1 second' WHERE stream_id=$1`, stream)
	if _, _, err = authority(); !errors.Is(err, ErrAccountingSourceUnavailable) {
		t.Fatalf("expired lease served: %v", err)
	}
	if reading, err := gate.Observe(ctx); err == nil || reading.State != canonicalsource.StateUnavailable {
		t.Fatalf("expired lease observed: %+v %v", reading, err)
	}
}

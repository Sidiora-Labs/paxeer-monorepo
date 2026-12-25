package l16

import (
	"context"
	"fmt"
	"os"
	"sort"
	"testing"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/shared/db/production/coordinatortest"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type coverageFixture struct {
	ctx            context.Context
	admin, runtime *pgxpool.Pool
	a              *BaselineAuthority
	tip            int64
}

func TestCoverageWindowStepSize(t *testing.T) {
	if got := (&coverageWindow{}).stepSize(); got != defaultCoverageWindowStep {
		t.Fatalf("default step = %d, want %d", got, defaultCoverageWindowStep)
	}
	if got := (&coverageWindow{step: 100}).stepSize(); got != 100 {
		t.Fatalf("configured step = %d, want 100", got)
	}
}

func newCoverageFixture(t *testing.T, blocks int64) coverageFixture {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Minute)
	t.Cleanup(cancel)
	db := coordinatortest.Bootstrap(t, os.Getenv("PNL_TEST_POSTGRES_DSN"), "pnl_runtime")
	admin, err := pgxpool.New(ctx, db.AdminDSN)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(admin.Close)
	runtime, err := pgxpool.New(ctx, db.Runtimes["pnl_runtime"].DSN)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(runtime.Close)
	tx, err := admin.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(ctx)
	if _, err = tx.Exec(ctx, `SET LOCAL session_replication_role=replica; ALTER TABLE indexer.indexer_block_completeness DISABLE TRIGGER USER`); err != nil {
		t.Fatal(err)
	}
	if _, err = tx.Exec(ctx, `INSERT INTO indexer.indexer_canonical_creations(token,pool,creator,factory,optical,nft_id,height,block_hash,transaction_hash,transaction_index,log_index,block_timestamp,provenance,payload) VALUES('0x'||repeat('1',40),'0x'||repeat('2',40),'0x'||repeat('3',40),'0x'||repeat('4',40),'0x'||repeat('5',40),1,100,'0x'||repeat('0',64),'0x'||repeat('0',64),0,0,1,'{}','{}') ON CONFLICT DO NOTHING`); err != nil {
		t.Fatal(err)
	}
	if _, err = tx.Exec(ctx, `INSERT INTO indexer.indexer_ingest_leases(chain_id,stream_id,owner_instance,fence_token,expires_at) VALUES(125,'canonical','coverage-test',1,clock_timestamp()+interval '1 hour') ON CONFLICT (chain_id,stream_id) DO UPDATE SET owner_instance='coverage-test',fence_token=1,expires_at=EXCLUDED.expires_at`); err != nil {
		t.Fatal(err)
	}
	if _, err = tx.Exec(ctx, `INSERT INTO indexer.indexer_ingest_watermarks(chain_id,stream_id,raw_complete_height,typed_complete_height) VALUES(125,'canonical',$1,$1) ON CONFLICT (chain_id,stream_id) DO UPDATE SET raw_complete_height=EXCLUDED.raw_complete_height,typed_complete_height=EXCLUDED.typed_complete_height`, blocks); err != nil {
		t.Fatal(err)
	}
	if _, err = tx.Exec(ctx, `INSERT INTO indexer.indexer_block_completeness(chain_id,stream_id,height,block_hash,raw_count,fetch_complete,required_decode_complete) SELECT 125,'canonical',h,'0x'||lpad(to_hex(h),64,'0'),CASE WHEN h%10=0 THEN 1 ELSE 0 END,true,true FROM generate_series(1,$1::bigint) h`, blocks); err != nil {
		t.Fatal(err)
	}
	if _, err = tx.Exec(ctx, `INSERT INTO indexer.indexer_raw_logs(chain_id,transaction_hash,log_index,height,transaction_index,block_hash,emitter,topics,data) SELECT 125,'0x'||lpad(to_hex(h),64,'0'),0,h,0,'0x'||lpad(to_hex(h),64,'0'),'0x'||repeat('6',40),'[]','\\x'::bytea FROM generate_series(1,$1::bigint) h WHERE h%10=0`, blocks); err != nil {
		t.Fatal(err)
	}
	if _, err = tx.Exec(ctx, `ALTER TABLE indexer.indexer_block_completeness ENABLE TRIGGER USER`); err != nil {
		t.Fatal(err)
	}
	if _, err = tx.Exec(ctx, `ANALYZE indexer.indexer_block_completeness; ANALYZE indexer.indexer_raw_logs`); err != nil {
		t.Fatal(err)
	}
	if err = tx.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	return coverageFixture{ctx: ctx, admin: admin, runtime: runtime, tip: blocks, a: &BaselineAuthority{pool: runtime, schema: `"pnl"`, sourceStream: "canonical", coverageWindow: &coverageWindow{}}}
}

func TestCoverageWindowTimes(t *testing.T) {
	parallelDatabaseTest(t)
	f := newCoverageFixture(t, 450_000)
	starts := []int64{f.tip - 20_000, f.tip - 100_000, f.tip - 200_000, f.tip - 1}
	for _, mode := range []string{"A", "B", "C"} {
		var a *BaselineAuthority
		steps := 0
		if mode == "A" {
			a = &BaselineAuthority{pool: f.runtime, schema: `"pnl"`, sourceStream: "canonical"}
		} else {
			a = f.a
		}
		if mode == "C" {
			if err := a.coverageWindowStep(f.ctx); err != nil {
				t.Fatal(err)
			}
			steps++
		}
		for _, start := range starts {
			var samples []time.Duration
			for i := 0; i < 10; i++ {
				tx, err := f.runtime.Begin(f.ctx)
				if err != nil {
					t.Fatal(err)
				}
				recent := f.tip - 7
				if recent < start {
					recent = start
				}
				beg := time.Now()
				_, err = a.coverage(f.ctx, tx, start, f.tip, recent)
				elapsed := time.Since(beg)
				_ = tx.Rollback(f.ctx)
				if err != nil {
					t.Fatal(mode, start, err)
				}
				samples = append(samples, elapsed)
			}
			var total time.Duration
			longest := time.Duration(0)
			sort.Slice(samples, func(i, j int) bool { return samples[i] < samples[j] })
			for _, d := range samples {
				total += d
				if d > longest {
					longest = d
				}
			}
			fmt.Printf("coverage mode=%s start=%d median_ms=%.3f longest_ms=%.3f steps=%d\n", mode, start, float64(samples[4]+samples[5])/2e6, float64(longest)/1e6, steps)
		}
	}
}

var _ pgx.Tx

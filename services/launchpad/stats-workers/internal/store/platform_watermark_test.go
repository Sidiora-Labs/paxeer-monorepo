package store_test

import (
	"context"
	"fmt"
	"os"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/Sidiora-Technologies/KindleLaunch/core/stats-workers/internal/store"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/db/production/coordinatortest"
)

const platformStream = "chain125-canonical"

// TestPlatformMetricsCarryWatermark: the platform figures carry the source
// watermark (height and block hash) and their 24 h window ends at the source
// block's time, not at the wall clock.
func TestPlatformMetricsCarryWatermark(t *testing.T) {
	ctx := context.Background()
	db := coordinatortest.Bootstrap(t, os.Getenv("COORDINATOR_TEST_POSTGRES_DSN"), "stats_runtime")
	open := func(dsn string) *pgxpool.Pool {
		pool, err := pgxpool.New(ctx, dsn)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(pool.Close)
		return pool
	}
	admin, runtime := open(db.AdminDSN), open(db.Runtimes["stats_runtime"].DSN)
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := admin.Exec(ctx, sql, args...); err != nil {
			t.Fatalf("%s: %v", sql, err)
		}
	}
	hash := fmt.Sprintf("0x%064x", 1000)
	// The source block completed twenty minutes ago and the source stands
	// there; the wall clock has moved on.
	exec(`INSERT INTO indexer.indexer_ingest_watermarks(chain_id,stream_id,raw_complete_height,typed_complete_height) VALUES(125,$1,1000,1000)`, platformStream)
	exec(`INSERT INTO indexer.indexer_block_completeness(chain_id,stream_id,height,block_hash,raw_count,fetch_complete,required_decode_complete,completed_at) VALUES(125,$1,1000,$2,0,true,true,clock_timestamp()-interval '20 minutes')`, platformStream, hash)
	exec(`INSERT INTO indexer.indexer_block_completeness(chain_id,stream_id,height,block_hash,raw_count,fetch_complete,required_decode_complete) VALUES(125,$1,1001,$2,0,true,false)`, platformStream, fmt.Sprintf("0x%064x", 1001))
	var sourceTime int64
	if err := admin.QueryRow(ctx, `SELECT floor(extract(epoch FROM completed_at))::bigint FROM indexer.indexer_block_completeness WHERE height=1000`).Scan(&sourceTime); err != nil {
		t.Fatal(err)
	}
	seedPool := func(address string, created int64) {
		exec(`INSERT INTO stats.pool_stats(pool_address,token_address,created_at,updated_at) VALUES($1,$2,$3,$3)`, address, address+"-token", created)
	}
	seedPool("0xinside", sourceTime-60)       // inside the window ending at the source block
	seedPool("0xafter", sourceTime+60)        // after the source block, before the wall clock
	seedPool("0xbefore", sourceTime-86400-60) // before the window
	exec(`INSERT INTO stats.cross_token_swaps(id,sender,token_in,token_out,pool_in,pool_out,amount_in,intermediate_usdl,amount_out,fee_in,fee_out,block_timestamp,tx_hash) VALUES('s1','0xt','0xa','0xb','0xp','0xq','1','1','1','0','0',$1,'0x01'),('s2','0xt','0xa','0xb','0xp','0xq','1','1','1','0','0',$2,'0x02')`, sourceTime-60, sourceTime+60)

	st := store.New(runtime)
	if err := st.SetAccountingProjection("accounting-market-v1"); err != nil {
		t.Fatal(err)
	}
	watermark, err := st.PlatformSource(ctx, platformStream, 1000)
	if err != nil {
		t.Fatal(err)
	}
	if watermark.ChainID != "125" || watermark.SourceStream != platformStream || watermark.Height != "1000" || watermark.BlockHash != hash || watermark.BlockTime != sourceTime {
		t.Fatalf("watermark = %+v", watermark)
	}
	if _, err := st.PlatformSource(ctx, platformStream, 1001); err == nil {
		t.Fatal("incomplete source block accepted as a watermark")
	}
	if _, err := st.PlatformSource(ctx, platformStream, 999); err == nil {
		t.Fatal("unknown source block accepted as a watermark")
	}

	m, err := st.PlatformMetricsAt(ctx, watermark)
	if err != nil {
		t.Fatal(err)
	}
	if m.Watermark == nil || *m.Watermark != watermark || m.Stale {
		t.Fatalf("metrics watermark = %+v stale %v", m.Watermark, m.Stale)
	}
	if m.WindowEnd != sourceTime || m.UpdatedAt != sourceTime {
		t.Fatalf("window ends at %d (updated %d), want the source block time %d", m.WindowEnd, m.UpdatedAt, sourceTime)
	}
	if m.NewTokens24h != 1 || m.CrossTokenSwaps24h != 1 || m.TotalTokensLaunched != 3 {
		t.Fatalf("figures not bounded by the source block: %+v", m)
	}
	if time.Now().Unix()-m.WindowEnd < 15*60 {
		t.Fatal("window end follows the wall clock")
	}
	if _, err := st.PlatformMetricsAt(ctx, store.PlatformWatermark{}); err == nil {
		t.Fatal("metrics without a watermark accepted")
	}
}

package canonicalsource_test

import (
	"context"
	"fmt"
	"os"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/Sidiora-Technologies/KindleLaunch/shared/canonicalsource"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/db/production/coordinatortest"
)

const testStream = "canonical-primary"

// consumerRoles are the reviewed runtime roles of the services that gate on
// canonical source freshness: charts, stats, ranking and accounts.
var consumerRoles = []string{"candles_runtime", "stats_runtime", "ranking_runtime", "pnl_runtime"}

// fixture is a coordinator-bootstrapped database: the administrator seeds the
// indexer rows and every consumer runtime login reads them.
type fixture struct {
	admin    *pgxpool.Pool
	runtimes map[string]*pgxpool.Pool
}

func openFixture(t *testing.T) *fixture {
	t.Helper()
	db := coordinatortest.Bootstrap(t, os.Getenv("COORDINATOR_TEST_POSTGRES_DSN"), consumerRoles...)
	open := func(dsn string) *pgxpool.Pool {
		pool, err := pgxpool.New(context.Background(), dsn)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(pool.Close)
		return pool
	}
	f := &fixture{admin: open(db.AdminDSN), runtimes: map[string]*pgxpool.Pool{}}
	for _, role := range consumerRoles {
		f.runtimes[role] = open(db.Runtimes[role].DSN)
	}
	return f
}

func (f *fixture) exec(t *testing.T, sql string, args ...any) {
	t.Helper()
	if _, err := f.admin.Exec(context.Background(), sql, args...); err != nil {
		t.Fatalf("%s: %v", sql, err)
	}
}

func blockHash(height int64) string {
	return fmt.Sprintf("0x%064x", height)
}

// source describes the indexer rows one scenario seeds.
type source struct {
	typed        int64         // watermark typed_complete_height; negative: no watermark row
	completedAgo time.Duration // age of the typed height's completeness row; negative: no row
	heads        map[int64]string
	leaseIn      time.Duration // lease expiry relative to now; zero: no lease row
}

func (f *fixture) seed(t *testing.T, s source) {
	t.Helper()
	f.exec(t, `TRUNCATE indexer.indexer_ingest_watermarks, indexer.indexer_ingest_leases, indexer.indexer_block_completeness, indexer.indexer_committed_heads`)
	if s.typed >= 0 {
		f.exec(t, `INSERT INTO indexer.indexer_ingest_watermarks(chain_id,stream_id,raw_complete_height,typed_complete_height) VALUES(125,$1,$2,$2)`, testStream, s.typed)
	}
	if s.typed >= 0 && s.completedAgo >= 0 {
		f.exec(t, `INSERT INTO indexer.indexer_block_completeness(chain_id,stream_id,height,block_hash,raw_count,fetch_complete,required_decode_complete,completed_at) VALUES(125,$1,$2,$3,0,true,true,clock_timestamp()-make_interval(secs=>$4))`, testStream, s.typed, blockHash(s.typed), s.completedAgo.Seconds())
	}
	for height, integrity := range s.heads {
		f.exec(t, `INSERT INTO indexer.indexer_committed_heads(chain_id,stream_id,height,block_hash,integrity,source_id) VALUES(125,$1,$2,$3,$4,'primary')`, testStream, height, blockHash(height), integrity)
	}
	if s.leaseIn != 0 {
		f.exec(t, `INSERT INTO indexer.indexer_ingest_leases(chain_id,stream_id,owner_instance,fence_token,expires_at) VALUES(125,$1,'indexer-0',1,clock_timestamp()+make_interval(secs=>$2))`, testStream, s.leaseIn.Seconds())
	}
}

// expect reads freshness as every consumer runtime role and compares it.
func (f *fixture) expect(t *testing.T, cfg canonicalsource.Config, want canonicalsource.Freshness) {
	t.Helper()
	for _, role := range consumerRoles {
		got, err := canonicalsource.Read(context.Background(), f.runtimes[role], testStream, cfg)
		if err != nil {
			t.Fatalf("%s: read freshness: %v", role, err)
		}
		if got != want {
			t.Fatalf("%s: freshness = %+v, want %+v", role, got, want)
		}
	}
}

func defaults(t *testing.T) canonicalsource.Config {
	t.Helper()
	cfg, err := canonicalsource.ConfigFromEnv(func(string) string { return "" })
	if err != nil {
		t.Fatal(err)
	}
	return cfg
}

func healthyHeads(from, to int64) map[int64]string {
	heads := map[int64]string{}
	for h := from; h <= to; h++ {
		heads[h] = "healthy"
	}
	return heads
}

func TestFreshnessCurrent(t *testing.T) {
	f := openFixture(t)
	cfg := defaults(t)

	// The typed height trails the newest healthy head by a few blocks.
	f.seed(t, source{typed: 1000, completedAgo: time.Second, heads: healthyHeads(998, 1003), leaseIn: time.Minute})
	f.expect(t, cfg, canonicalsource.Freshness{TypedHeight: 1000, HeadHeight: 1003, LagBlocks: 3, LeaseAlive: true, State: canonicalsource.StateCurrent})

	// A newer quarantined head is not the head: the newest healthy one is.
	heads := healthyHeads(1000, 1002)
	heads[1010] = "quarantined"
	f.seed(t, source{typed: 1000, completedAgo: time.Second, heads: heads, leaseIn: time.Minute})
	f.expect(t, cfg, canonicalsource.Freshness{TypedHeight: 1000, HeadHeight: 1002, LagBlocks: 2, LeaseAlive: true, State: canonicalsource.StateCurrent})

	// Exactly the bound behind, still moving: current.
	f.seed(t, source{typed: 1000, completedAgo: time.Second, heads: map[int64]string{2400: "healthy"}, leaseIn: time.Minute})
	f.expect(t, cfg, canonicalsource.Freshness{TypedHeight: 1000, HeadHeight: 2400, LagBlocks: 1400, LeaseAlive: true, State: canonicalsource.StateCurrent})

	// Within the stall slack (lag of 4) an old completion is not a stall.
	f.seed(t, source{typed: 1000, completedAgo: time.Hour, heads: map[int64]string{1004: "healthy"}, leaseIn: time.Minute})
	f.expect(t, cfg, canonicalsource.Freshness{TypedHeight: 1000, HeadHeight: 1004, LagBlocks: 4, LeaseAlive: true, State: canonicalsource.StateCurrent})

	// A head that has not yet caught up with the typed height is no lag.
	f.seed(t, source{typed: 1000, completedAgo: time.Hour, heads: map[int64]string{990: "healthy"}, leaseIn: time.Minute})
	f.expect(t, cfg, canonicalsource.Freshness{TypedHeight: 1000, HeadHeight: 990, LagBlocks: 0, LeaseAlive: true, State: canonicalsource.StateCurrent})
}

func TestFreshnessBehindWhenLagOverBound(t *testing.T) {
	f := openFixture(t)
	cfg := defaults(t)

	f.seed(t, source{typed: 1000, completedAgo: time.Second, heads: map[int64]string{2401: "healthy"}, leaseIn: time.Minute})
	f.expect(t, cfg, canonicalsource.Freshness{TypedHeight: 1000, HeadHeight: 2401, LagBlocks: 1401, LeaseAlive: true, State: canonicalsource.StateBehind})

	// The bound comes from CANONICAL_MAX_LAG_BLOCKS.
	tight, err := canonicalsource.ConfigFromEnv(func(key string) string {
		if key == canonicalsource.EnvMaxLagBlocks {
			return "10"
		}
		return ""
	})
	if err != nil {
		t.Fatal(err)
	}
	f.seed(t, source{typed: 1000, completedAgo: time.Second, heads: map[int64]string{1011: "healthy"}, leaseIn: time.Minute})
	f.expect(t, tight, canonicalsource.Freshness{TypedHeight: 1000, HeadHeight: 1011, LagBlocks: 11, LeaseAlive: true, State: canonicalsource.StateBehind})
	f.expect(t, cfg, canonicalsource.Freshness{TypedHeight: 1000, HeadHeight: 1011, LagBlocks: 11, LeaseAlive: true, State: canonicalsource.StateCurrent})
}

func TestFreshnessBehindWhenStalled(t *testing.T) {
	f := openFixture(t)
	cfg := defaults(t)

	// Five blocks behind and the typed height completed over 120 s ago.
	f.seed(t, source{typed: 1000, completedAgo: 121 * time.Second, heads: map[int64]string{1005: "healthy"}, leaseIn: time.Minute})
	f.expect(t, cfg, canonicalsource.Freshness{TypedHeight: 1000, HeadHeight: 1005, LagBlocks: 5, LeaseAlive: true, State: canonicalsource.StateBehind})

	// Same lag, recently completed: still moving.
	f.seed(t, source{typed: 1000, completedAgo: 30 * time.Second, heads: map[int64]string{1005: "healthy"}, leaseIn: time.Minute})
	f.expect(t, cfg, canonicalsource.Freshness{TypedHeight: 1000, HeadHeight: 1005, LagBlocks: 5, LeaseAlive: true, State: canonicalsource.StateCurrent})

	// The window comes from CANONICAL_STALL_SECONDS.
	short, err := canonicalsource.ConfigFromEnv(func(key string) string {
		if key == canonicalsource.EnvStallSeconds {
			return "10"
		}
		return ""
	})
	if err != nil {
		t.Fatal(err)
	}
	f.expect(t, short, canonicalsource.Freshness{TypedHeight: 1000, HeadHeight: 1005, LagBlocks: 5, LeaseAlive: true, State: canonicalsource.StateBehind})

	// No completion row for the typed height gives no evidence of movement.
	f.seed(t, source{typed: 1000, completedAgo: -1, heads: map[int64]string{1005: "healthy"}, leaseIn: time.Minute})
	f.expect(t, cfg, canonicalsource.Freshness{TypedHeight: 1000, HeadHeight: 1005, LagBlocks: 5, LeaseAlive: true, State: canonicalsource.StateBehind})
}

func TestFreshnessUnavailableWhenLeaseExpired(t *testing.T) {
	f := openFixture(t)
	cfg := defaults(t)

	f.seed(t, source{typed: 1000, completedAgo: time.Second, heads: map[int64]string{1001: "healthy"}, leaseIn: -time.Second})
	f.expect(t, cfg, canonicalsource.Freshness{TypedHeight: 1000, HeadHeight: 1001, LagBlocks: 1, LeaseAlive: false, State: canonicalsource.StateUnavailable})

	// No lease row at all.
	f.seed(t, source{typed: 1000, completedAgo: time.Second, heads: map[int64]string{1001: "healthy"}})
	f.expect(t, cfg, canonicalsource.Freshness{TypedHeight: 1000, HeadHeight: 1001, LagBlocks: 1, LeaseAlive: false, State: canonicalsource.StateUnavailable})

	// No typed watermark for the stream.
	f.seed(t, source{typed: -1, heads: map[int64]string{1001: "healthy"}, leaseIn: time.Minute})
	f.expect(t, cfg, canonicalsource.Freshness{HeadHeight: 1001, LeaseAlive: true, State: canonicalsource.StateUnavailable})

	// No healthy committed head.
	f.seed(t, source{typed: 1000, completedAgo: time.Second, heads: map[int64]string{1001: "quarantined"}, leaseIn: time.Minute})
	f.expect(t, cfg, canonicalsource.Freshness{TypedHeight: 1000, LeaseAlive: true, State: canonicalsource.StateUnavailable})
}

func TestFreshnessConfigFromEnv(t *testing.T) {
	t.Parallel()
	cfg, err := canonicalsource.ConfigFromEnv(func(string) string { return "" })
	if err != nil || cfg.MaxLagBlocks != 1400 || cfg.StallSeconds != 120 {
		t.Fatalf("defaults = %+v, %v", cfg, err)
	}
	env := map[string]string{canonicalsource.EnvMaxLagBlocks: "250", canonicalsource.EnvStallSeconds: "45"}
	cfg, err = canonicalsource.ConfigFromEnv(func(key string) string { return env[key] })
	if err != nil || cfg.MaxLagBlocks != 250 || cfg.StallSeconds != 45 {
		t.Fatalf("configured = %+v, %v", cfg, err)
	}
	for _, bad := range []string{"0", "-1", "ten", "1.5", " 5"} {
		for _, key := range []string{canonicalsource.EnvMaxLagBlocks, canonicalsource.EnvStallSeconds} {
			if _, err := canonicalsource.ConfigFromEnv(func(k string) string {
				if k == key {
					return bad
				}
				return ""
			}); err == nil {
				t.Fatalf("%s=%q accepted", key, bad)
			}
		}
	}
	if _, err := canonicalsource.Read(context.Background(), nil, testStream, canonicalsource.Config{}); err == nil {
		t.Fatal("zero config accepted")
	}
}

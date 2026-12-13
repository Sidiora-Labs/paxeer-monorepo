package l17

import (
	"context"
	"fmt"
	"math/big"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/shared/db/production/coordinatortest"
	"github.com/jackc/pgx/v5/pgxpool"
)

func TestValueSeries(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	db := coordinatortest.Bootstrap(t, os.Getenv("PNL_TEST_POSTGRES_DSN"), "pnl_runtime", "indexer_runtime")
	admin, err := pgxpool.New(ctx, db.AdminDSN)
	if err != nil {
		t.Fatal(err)
	}
	defer admin.Close()
	cfg, err := pgxpool.ParseConfig(db.Runtimes["pnl_runtime"].DSN)
	if err != nil {
		t.Fatal(err)
	}
	cfg.ConnConfig.RuntimeParams["search_path"] = "pnl"
	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	svc := Service{Repository: Repository{Pool: pool}}
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := admin.Exec(ctx, sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	addr := func(n string) string { return "0x" + strings.Repeat(n, 40) }
	a, b, token, market, second, other := addr("1"), addr("2"), addr("3"), addr("4"), addr("5"), addr("6")
	for asset, pair := range map[string]string{token: market, second: other} {
		exec(`INSERT INTO indexer.indexer_canonical_creations VALUES ($1,$2,$3,$3,$3,1,1,'block',$1,0,0,1,'{}','{"metadata":{"decimals":6}}')`, asset, pair, a)
	}
	assert := func(w string, want ...string) {
		t.Helper()
		points, e := svc.valueSeries(ctx, w)
		if e != nil || len(points) != len(want) {
			t.Fatalf("series %v: %v, want %v", points, e, want)
		}
		for i, p := range points {
			if p.Complete == nil || *p.Complete != want[i] || p.Priced != want[i] {
				t.Fatalf("point %d: %+v want %s", i, p, want[i])
			}
		}
	}
	assert(a)
	// Include two buys by different wallets, a second asset, a partial
	// disposal and a later mark by a different trader. All in one second.
	fill := func(i int, w, asset, pair, side, qty string, price int64) {
		tx := fmt.Sprintf("0x%064x", i)
		from, to := pair, w
		if side == "sell" {
			from, to = w, pair
		}
		data := make([]byte, 224)
		new(big.Int).Mul(big.NewInt(price), big.NewInt(1e18)).FillBytes(data[128:160])
		exec(`INSERT INTO indexer.indexer_raw_logs VALUES
 (125,$1,0,$2,0,$1,$3,'[]',''),
 (125,$1,1,$2,0,$1,$4,jsonb_build_array('0xa234ab85728295548823d8a26077ecc77aa5815f9ed8f4c5e6fd390ac851d4cc',$5::text),$6)`, tx, i+1, asset, pair, "0x"+strings.Repeat("0", 24)+pair[2:], data)
		exec(`INSERT INTO indexer.indexer_token_transfers VALUES(125,$1,0,$2,$3,$4,$5,$6,0,$1,'{}','{}')`, tx, asset, from, to, qty, i+1)
		exec(`INSERT INTO indexer.indexer_accounting_fills VALUES ($1,$1,125,$1,1,$2,$3)`, tx, pair, map[string]any{"side": side, "token": map[string]string{"address": asset}, "tokenAmountRaw": qty, "blockTimestampSeconds": "1700000000"})
	}
	fill(1, a, token, market, "buy", "10", 2)
	fill(2, b, token, market, "buy", "2", 3)
	fill(3, a, second, other, "buy", "7", 4)
	fill(4, a, token, market, "sell", "4", 5)
	fill(5, b, second, other, "buy", "1", 6)
	assert(a, "20", "58", "58", "72")
	assert(b, "6", "16", "16")
	fill(6, a, second, other, "sell", "7", 5)
	fill(7, a, token, market, "sell", "6", 4)
	assert(a, "20", "58", "58", "30", "0", "0")
}

func TestSeriesCacheRevision(t *testing.T) {
	c := new(SeriesCache)
	key := seriesKey{"a", "1", "block"}
	c.put(key, []valueSample{{Priced: "1"}})
	if len(c.get(key)) != 1 {
		t.Fatal("cache miss")
	}
	for _, other := range []seriesKey{{"b", "1", "block"}, {"a", "2", "block"}, {"a", "1", "next"}} {
		if c.get(other) != nil {
			t.Fatal("stale series")
		}
	}
}

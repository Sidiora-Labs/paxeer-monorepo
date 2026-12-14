package l17

import (
	"context"
	"encoding/json"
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
	// disposal and a later mark by a different trader. The last two share a second.
	ages := map[int]int64{1: 9 * 86400, 2: 8 * 86400, 3: 2 * 86400}
	fill := func(i int, w, asset, pair, side, qty string, price int64) {
		tx := fmt.Sprintf("0x%064x", i)
		from, to := pair, w
		if side == "sell" {
			from, to = w, pair
		}
		data := make([]byte, 224)
		new(big.Int).Mul(big.NewInt(price), big.NewInt(1e18)).FillBytes(data[128:160])
		topics := []string{
			"0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef",
			"0x" + strings.Repeat("0", 24) + from[2:],
			"0x" + strings.Repeat("0", 24) + to[2:],
		}
		exec(`INSERT INTO indexer.indexer_raw_logs VALUES
 (125,$1,0,$2,0,$1,$3,$7,''),
 (125,$1,1,$2,0,$1,$4,jsonb_build_array('0xa234ab85728295548823d8a26077ecc77aa5815f9ed8f4c5e6fd390ac851d4cc',$5::text),$6)`, tx, i+1, asset, pair, "0x"+strings.Repeat("0", 24)+pair[2:], data, topics)
		exec(`INSERT INTO indexer.indexer_token_transfers VALUES(125,$1,0,$2,$3,$4,$5,$6,0,$1,'{}','{}')`, tx, asset, from, to, qty, i+1)
		exec(`INSERT INTO indexer.indexer_accounting_fills VALUES ($1,$1,125,$1,1,$2,$3)`, tx, pair, map[string]any{"side": side, "token": map[string]string{"address": asset}, "tokenAmountRaw": qty, "blockTimestampSeconds": fmt.Sprint(time.Now().Unix() - ages[i]), "usdlAmountRaw": qty})
	}
	fill(1, a, token, market, "buy", "10", 2)
	fill(2, b, token, market, "buy", "2", 3)
	fill(3, a, second, other, "buy", "7", 4)
	fill(4, a, token, market, "sell", "4", 5)
	fill(5, b, second, other, "buy", "1", 6)
	svc.Series = new(SeriesCache)
	head := func(height int, integrity string) {
		exec(`INSERT INTO indexer.indexer_committed_heads
 (chain_id,stream_id,height,block_hash,integrity,source_id)
 VALUES (125,'chain125-canonical',$1,$2,$3,'series')`, height, fmt.Sprintf("0x%064x", height), integrity)
	}
	head(5, statusQuarantined)
	head(6, "healthy")
	exec(`INSERT INTO pnl.portfolio_snapshots
 (id,wallet,source_event,digest,revision,expires_at,summary,observed_at)
 SELECT gen_random_uuid(),$1,n::text,'digest',n,now()+interval '1 hour','{}',now()
 FROM generate_series(9,10) n`, a)
	assert(a, "20", "58", "58", "72")
	assert(b, "6", "16", "16")
	// The first token was marked at 3 by another wallet before the week began.
	// Both tokens were held yesterday. The monthly opening was zero.
	points, err := svc.valueSeries(ctx, a)
	if err != nil {
		t.Fatal(err)
	}
	raw, err := json.Marshal(points[len(points)-1])
	if err != nil {
		t.Fatal(err)
	}
	var terminal struct {
		Windows map[string]struct {
			Opening, Closing, Spent, Received string
			Partial                           bool
		}
	}
	if err = json.Unmarshal(raw, &terminal); err != nil {
		t.Fatal(err)
	}
	for period, want := range map[string][4]string{
		"1D": {"58", "72", "0", "4"}, "1W": {"30", "72", "7", "4"}, "1M": {"0", "72", "17", "4"},
	} {
		got := terminal.Windows[period]
		if got.Partial || [4]string{got.Opening, got.Closing, got.Spent, got.Received} != want {
			t.Fatalf("%s: %+v want %v", period, got, want)
		}
	}
	if svc.Series.get(seriesKey{wallet: a, revision: "10", block: fmt.Sprintf("0x%064x", 6)}) == nil {
		t.Fatal("series not cached at latest canonical height")
	}
	exec(`UPDATE indexer.indexer_committed_heads SET integrity='quarantined' WHERE height=6`)
	if _, err := svc.valueSeries(ctx, a); err != ErrUnavailable {
		t.Fatalf("cached series at quarantined tip: %v", err)
	}
	fill(6, a, second, other, "sell", "7", 5)
	fill(7, a, token, market, "sell", "6", 4)
	head(8, "healthy")
	assert(a, "20", "58", "58", "30", "0", "0")

	// A sender-only ledger still has a disposal cut and a current point.
	// Neither requires discovering a past receipt through raw log topics.
	sender := addr("7")
	fill(8, sender, token, market, "sell", "1", 4)
	head(9, "healthy")
	assert(sender, "0", "0")

	// A gift has no known cost. Keep its mark in the chart but omit the
	// token from both sides of the profit calculation.
	gift := addr("8")
	exec(`INSERT INTO indexer.indexer_raw_logs VALUES
 (125,'gift',0,10,0,'gift',$1,'[]','')`, token)
	exec(`INSERT INTO indexer.indexer_token_transfers VALUES
 (125,'gift',0,$1,$2,$3,1,10,0,'gift','{}','{}')`, token, b, gift)
	head(10, "healthy")
	assert(gift, "4")
	points, err = svc.valueSeries(ctx, gift)
	if err != nil || len(points) != 1 {
		t.Fatalf("gift series: %v %v", points, err)
	}
	if got := points[0].Windows["1D"]; !got.Partial || got.Closing != "0" {
		t.Fatalf("gift counted as profit: %+v", got)
	}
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

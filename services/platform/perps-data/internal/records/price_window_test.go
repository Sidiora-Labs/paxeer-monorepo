package records

import (
	"context"
	"encoding/json"
	"fmt"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-data/internal/testdb"
)

func TestPriceWindow(t *testing.T) {
	db := testdb.Open(t)
	now := time.Now().UTC().Truncate(time.Millisecond)
	testdb.SeedPrices(t, db, now)
	check := func(id string, got *float64, want float64) {
		t.Helper()
		if got == nil || *got != want {
			t.Fatalf("market %s price %v, want %g", id, got, want)
		}
	}
	prices, err := PriceWindow(context.Background(), db, now)
	if err != nil {
		t.Fatal(err)
	}
	var count int
	if err := db.QueryRow(`SELECT count(*) FROM perps.markets`).Scan(&count); err != nil {
		t.Fatal(err)
	}
	if len(prices) != count {
		t.Fatalf("prices for %d markets, want %d", len(prices), count)
	}
	check("0", prices["0"].Price, 83)
	check("0", prices["0"].MarkPrice, 83)
	check("1", prices["1"].Price, 85) // The mark event follows the aggregate in its block.
	check("1", prices["1"].MarkPrice, 90)
	for _, id := range []string{"2", "3"} {
		p, ok := prices[id]
		if !ok || p.Price != nil || p.MarkPrice != nil {
			t.Fatalf("market %s: %+v, present %v", id, p, ok)
		}
	}
	// The later aggregate within the boundary must beat the mark candidate.
	testdb.Exec(t, db, `UPDATE perps.index_prices SET block_time = $1 WHERE block = 6`, now.Add(-24*time.Hour))
	prices, err = PriceWindow(context.Background(), db, now)
	if err != nil {
		t.Fatal(err)
	}
	check("1", prices["1"].Price, 150)
	check("1", prices["1"].MarkPrice, 90)
	if prices["2"].MarkPrice != nil {
		t.Fatal("index-only history supplied a mark")
	}
	check("2", prices["2"].Price, 160)
}

func TestPriceWindowPlan(t *testing.T) {
	db := testdb.Open(t)
	now := time.Now().UTC().Truncate(time.Millisecond)
	for _, table := range []string{"mark_prices", "index_prices"} {
		columns, values := "mark_price, index_price, mid_price", "100e18, 99e18, 100e18"
		kind := "mark"
		if table == "index_prices" {
			columns, values, kind = "index_price, sources, required", "99e18, 3, 3", "aggregate"
		}
		testdb.Exec(t, db, fmt.Sprintf(`INSERT INTO perps.%s
   (block, block_hash, tx_index, log_index, sub, tx_hash, receipt_kind, block_time, emitter, kind, account, market_id, %s)
   SELECT n, decode(md5(n::text),'hex') || decode(md5(n::text),'hex'), 0, 0, 0,
    decode(md5(n::text),'hex') || decode(md5(n::text),'hex'), 'tx',
    $1::timestamptz - interval '48 hours' + n * interval '1 second',
    decode(repeat('00',20),'hex'), '%s', decode(repeat('00',20),'hex'), n %% 17, %s
   FROM generate_series(1,200000) n`, table, columns, kind, values), now)
		testdb.Exec(t, db, `ANALYZE perps.`+table)
		var count int
		if err := db.QueryRow(`SELECT count(*) FROM perps.` + table).Scan(&count); err != nil {
			t.Fatal(err)
		}
		if count != 200000 {
			t.Fatalf("%s rows = %d", table, count)
		}
	}
	var raw []byte
	if err := db.QueryRow(`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) `+priceWindowSQL, now.Add(-Window24h), USDScale).Scan(&raw); err != nil {
		t.Fatal(err)
	}
	t.Logf("price window plan: %s", raw)
	var plans []struct{ Plan map[string]any }
	if err := json.Unmarshal(raw, &plans); err != nil {
		t.Fatal(err)
	}
	timeSeek, marketSeek := map[string]bool{}, map[string]bool{}
	// Both mark bounds must use the same outer market. Leave one
	// catalog market without observations to expose backward history walks.
	marketLower := regexp.MustCompile(`market_id\)*\s*(?:::\w+\s*)?>= \(*m\.market_id`)
	marketUpper := regexp.MustCompile(`market_id\)*\s*(?:::\w+\s*)?<= \(*m\.market_id`)
	var walk func(map[string]any)
	walk = func(node map[string]any) {
		table, _ := node["Relation Name"].(string)
		typ, _ := node["Node Type"].(string)
		if table == "mark_prices" || table == "index_prices" {
			if strings.Contains(typ, "Seq Scan") {
				t.Fatalf("sequential read of %s: %s", table, raw)
			}
			cond, _ := node["Index Cond"].(string)
			if strings.Contains(cond, "block_time <=") {
				timeSeek[table] = true
			}
			if strings.Contains(cond, "block <=") {
				if table == "mark_prices" && marketLower.MatchString(cond) && marketUpper.MatchString(cond) {
					marketSeek[table] = true
				}
				if node["Index Name"] == "index_prices_minute_aggregate_idx" &&
					strings.Contains(cond, " = (m.market_id)") && strings.Contains(cond, "date_trunc") {
					marketSeek[table] = true
				}
			}
		}
		children, _ := node["Plans"].([]any)
		for _, child := range children {
			walk(child.(map[string]any))
		}
	}
	walk(plans[0].Plan)
	for _, table := range []string{"mark_prices", "index_prices"} {
		if !timeSeek[table] || !marketSeek[table] {
			t.Fatalf("%s missing bounded seeks: %s", table, raw)
		}
	}
}

func TestQuietMarketPlans(t *testing.T) {
	db := testdb.Open(t)
	cutoff := time.Date(2026, 1, 1, 12, 0, 0, 0, time.UTC)
	testdb.SeedQuietMarkets(t, db, cutoff)
	testdb.CheckAggregatePlan(t, db, priceWindowSQL+" ORDER BY m.market_id", cutoff, USDScale)
	for _, market := range []int{0, 1, 2} {
		testdb.CheckAggregatePlan(t, db, latestMarkSQL, market, USDScale)
	}
}

func TestAggregateOrderMatchesBlockOrder(t *testing.T) {
	db := testdb.Open(t)
	db.SetMaxOpenConns(1)
	anchor := time.Date(2026, 1, 1, 12, 0, 0, 0, time.UTC)
	// Two consecutive blocks share a timestamp. The final market has only
	// marks. Vary positions and prices independently of the time and kind.
	testdb.Exec(t, db, "SELECT setseed(0.42)")
	testdb.Exec(t, db, `INSERT INTO perps.index_prices
 (block, block_hash, tx_index, log_index, sub, tx_hash, receipt_kind, block_time,
  emitter, kind, account, market_id, index_price, sources, required)
 SELECT n, decode(repeat('00',32),'hex'), j/4, m*2+(j/2)%2, j%2,
  decode(lpad(to_hex(n*10+j/4),64,'0'),'hex'), 'tx', $1::timestamptz + (n/2-60)*interval '1 second',
  decode(repeat('00',20),'hex'), CASE WHEN random()<0.4 THEN 'skipped' ELSE 'aggregate' END,
  decode(repeat('00',20),'hex'), m, CASE WHEN random()>0.2 THEN floor(random()*1000)*1e18 END, 3, 3
 FROM generate_series(1,360) n, generate_series(0,3) m, generate_series(0,7) j
 WHERE random()<0.25`, anchor)
	testdb.Exec(t, db, `INSERT INTO perps.mark_prices
 (block, block_hash, tx_index, log_index, sub, tx_hash, receipt_kind, block_time,
  emitter, kind, account, market_id, index_price, mark_price, mid_price)
 SELECT n, decode(repeat('00',32),'hex'), 2, m, 0, decode(lpad(to_hex(n),64,'0'),'hex'),
  'tx', $1::timestamptz + (n/2-60)*interval '1 second', decode(repeat('00',20),'hex'),
  'mark', decode(repeat('00',20),'hex'), m, n*1e18, (n+1)*1e18, n*1e18
 FROM generate_series(1,360) n, generate_series(1,4) m WHERE random()<0.15`, anchor)

	// Keep the rest of each production statement identical and compare
	// every returned column, including nulls, against the old block seek.
	compare := func(query, seek, bound string, args ...any) {
		t.Helper()
		old := `SELECT block, tx_index, log_index, sub, index_price, block_time, row_id
 FROM perps.index_prices WHERE market_id >= m.market_id AND market_id <= m.market_id
 AND kind = 'aggregate' AND index_price IS NOT NULL` + bound + `
 ORDER BY market_id, block DESC, tx_index DESC, log_index DESC, sub DESC LIMIT 1`
		previous := strings.Replace(query, seek, old, 1)
		if previous == query {
			t.Fatal("missing aggregate seek")
		}
		var differences int
		err := db.QueryRow(`WITH actual AS (`+query+`), expected AS (`+previous+`)
 SELECT count(*) FROM ((TABLE actual EXCEPT ALL TABLE expected)
 UNION ALL (TABLE expected EXCEPT ALL TABLE actual)) differences`, args...).Scan(&differences)
		if err != nil || differences != 0 {
			t.Fatalf("args %v: %d differences, %v", args, differences, err)
		}
	}
	for id := 0; id <= 5; id++ {
		compare(latestMarkSQL, LatestAggregateSQL("m.market_id", "", ""), "", id, USDScale)
	}
	const block = "(SELECT block FROM index_bound)"
	for _, seconds := range []int{-61, -60, -1, 0, 1, 33, 59, 60, 61, 119, 120} {
		compare(priceWindowSQL, LatestAggregateSQL("m.market_id", block, "$1::timestamptz"),
			" AND block <= "+block, anchor.Add(time.Duration(seconds)*time.Second), USDScale)
	}
}

package store

import (
	"fmt"
	"io/fs"
	"slices"
	"testing"
	"time"

	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-data/internal/decode"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-data/migrations"
)

func orderCloseChain(t *testing.T) *chain {
	t.Helper()
	db := testDB(t)
	migrate(t, db)
	return newChain(t, db)
}

func orderCloseBlock(c *chain, n uint64) {
	c.t.Helper()
	c.next(n, time.Date(2026, 3, 2, 10, 0, 0, 0, time.UTC).Add(time.Duration(n)*time.Second))
	c.blockRow(n, c.at)
}

func orderClosePlaced(c *chain, id string, kind uint8, long bool, size string) {
	c.t.Helper()
	f := c.fact("placed", traderA, decode.PerpsAddress, 0)
	c.put(decode.OrderPlacedRow{Fact: f, OrderID: id, User: traderA, MarketID: "0", OrderType: kind,
		IsLong: long, TriggerPrice: "0", SizeUSD: size},
		`order_id, "user", market_id, order_type, is_long, trigger_price, size_usd`,
		id, traderA.Bytes(), "0", int16(kind), long, "0", size)
}

func orderCloseFill(c *chain, id string, long, resting bool, price, size string) {
	c.t.Helper()
	makerID, takerID, maker, taker, takerLong := "0", id, traderB, traderA, long
	if resting {
		makerID, takerID, maker, taker, takerLong = id, "0", traderA, traderB, !long
	}
	f := c.fact("fill", taker, decode.PerpsAddress, 0)
	c.put(decode.FillRow{Fact: f, MarketID: "0", MakerOrderID: makerID, TakerOrderID: takerID,
		Maker: maker, Taker: taker, TakerIsLong: takerLong, Price: price, SizeUSD: size,
		MakerFeeUSD: "0", TakerFeeUSD: "0"},
		"market_id, maker_order_id, taker_order_id, maker, taker, taker_is_long, price, size_usd, maker_fee_usd, taker_fee_usd",
		"0", makerID, takerID, maker.Bytes(), taker.Bytes(), takerLong, price, size, "0", "0")
}

func orderCloseWant(c *chain, id, remaining, status, block string) {
	c.t.Helper()
	c.want(`SELECT remaining_size_usd::text, status, closed_block::text FROM perps.orders WHERE order_id = $1`,
		[]string{remaining, status, block}, id)
}

func orderCloseExec(c *chain, query string) {
	c.t.Helper()
	if _, err := c.tx.ExecContext(c.ctx, query); err != nil {
		c.t.Fatalf("%s: %v", query, err)
	}
}

func orderCloseSnapshot(c *chain, physical bool, predicate string) string {
	c.t.Helper()
	value := "to_jsonb(o)::text"
	if physical {
		value += " || ':' || ctid::text"
	}
	return c.values(`SELECT coalesce(string_agg(` + value + `, ',' ORDER BY order_id), '') FROM perps.orders o WHERE ` + predicate)[0]
}

func TestOrderCloseMarketSell(t *testing.T) {
	c := orderCloseChain(t)
	orderCloseBlock(c, 10)
	orderClosePlaced(c, "1", 4, false, "1000")
	c.project()
	orderCloseBlock(c, 11)
	// A sell sized at 100 fills its ten base at 90 for 900 USD.
	orderCloseFill(c, "1", false, false, "90", "900")
	c.project()
	orderCloseWant(c, "1", "100", "active", "null")
	c.executed("1", traderA, "101", "90")
	c.project()
	orderCloseWant(c, "1", "100", "filled", "11")
	c.want(`SELECT position_id::text, execution_price::text FROM perps.orders WHERE order_id = 1`, []string{"101", "90"})
	orderCloseBlock(c, 12)
	c.cancelled("1", traderA)
	c.project()
	orderCloseWant(c, "1", "100", "filled", "11")
}

func TestOrderCloseMarketCancelWins(t *testing.T) {
	for _, tc := range []struct{ fill, remaining, before string }{
		{"600", "400", "active"},
		{"1200", "0", "filled"},
	} {
		t.Run("fill_"+tc.fill, func(t *testing.T) {
			c := orderCloseChain(t)
			orderCloseBlock(c, 10)
			orderClosePlaced(c, "1", 4, true, "1000")
			c.project()
			orderCloseBlock(c, 11)
			// At 150, 600 or 1200 USD fills only part of the ten base sized at 100.
			orderCloseFill(c, "1", true, false, "150", tc.fill)
			c.project()
			closed := "null"
			if tc.before == "filled" {
				closed = "11"
			}
			orderCloseWant(c, "1", tc.remaining, tc.before, closed)
			c.executed("1", traderA, "101", "150")
			c.project()
			orderCloseWant(c, "1", tc.remaining, "filled", "11")
			c.cancelled("1", traderA)
			c.project()
			orderCloseWant(c, "1", tc.remaining, "cancelled", "11")
		})
	}
}

func TestOrderCloseTriggeredMarket(t *testing.T) {
	for _, kind := range []uint8{2, 3, 5} {
		t.Run(fmt.Sprintf("kind_%d", kind), func(t *testing.T) {
			c := orderCloseChain(t)
			orderCloseBlock(c, 10)
			orderClosePlaced(c, "1", kind, false, "1000")
			c.project()
			orderCloseBlock(c, 11)
			c.triggered("1", traderA)
			c.project()
			orderCloseWant(c, "1", "1000", "triggered", "null")
			orderCloseBlock(c, 12)
			orderCloseFill(c, "1", false, false, "90", "900")
			c.executed("1", traderA, "101", "90")
			c.project()
			orderCloseWant(c, "1", "100", "filled", "12")
			// An expiry cannot override a market execution in the same block.
			c.expired("1", traderA)
			c.project()
			orderCloseWant(c, "1", "100", "filled", "12")
		})
	}
}

func TestOrderCloseLimitBuy(t *testing.T) {
	c := orderCloseChain(t)
	orderCloseBlock(c, 10)
	orderClosePlaced(c, "1", 0, true, "1000")
	c.options("1", traderA, "100")
	c.project()
	orderCloseBlock(c, 11)
	// 360 * 100 / 90 = 400 at the limit; six of ten base remain.
	orderCloseFill(c, "1", true, false, "90", "360")
	c.executed("1", traderA, "101", "90")
	c.project()
	orderCloseWant(c, "1", "600", "active", "null")
	orderCloseBlock(c, 12)
	// 480 * 100 / 80 = 600 at the limit; all ten base are now filled.
	orderCloseFill(c, "1", true, false, "80", "480")
	c.executed("1", traderA, "101", "84")
	c.project()
	orderCloseWant(c, "1", "0", "filled", "12")
	c.cancelled("1", traderA)
	c.project()
	orderCloseWant(c, "1", "0", "filled", "12")
}

func TestOrderCloseLimitSell(t *testing.T) {
	c := orderCloseChain(t)
	orderCloseBlock(c, 10)
	orderClosePlaced(c, "1", 0, false, "1000")
	c.options("1", traderA, "100")
	c.project()
	orderCloseBlock(c, 11)
	// 1200 * 100 / 150 = 800 at the limit; two of ten base remain.
	orderCloseFill(c, "1", false, false, "150", "1200")
	c.executed("1", traderA, "101", "150")
	c.project()
	orderCloseWant(c, "1", "200", "active", "null")
	orderCloseBlock(c, 12)
	c.cancelled("1", traderA)
	c.project()
	orderCloseWant(c, "1", "200", "cancelled", "12")
}

func TestOrderCloseRestingLimit(t *testing.T) {
	c := orderCloseChain(t)
	orderCloseBlock(c, 10)
	orderClosePlaced(c, "1", 0, false, "1000")
	c.options("1", traderA, "100")
	c.project()
	orderCloseBlock(c, 11)
	orderCloseFill(c, "1", false, true, "100", "400")
	c.executed("1", traderA, "101", "100")
	c.project()
	orderCloseWant(c, "1", "600", "active", "null")
	orderCloseBlock(c, 12)
	orderCloseFill(c, "1", false, true, "100", "600")
	c.executed("1", traderA, "101", "100")
	c.project()
	orderCloseWant(c, "1", "0", "filled", "12")
}

func orderCloseLifecycle(c *chain) {
	c.t.Helper()
	orderCloseBlock(c, 10)
	orderClosePlaced(c, "1", 4, false, "1000")
	orderClosePlaced(c, "2", 4, true, "1000")
	orderClosePlaced(c, "3", 4, true, "1000")
	orderClosePlaced(c, "4", 0, true, "1000")
	c.options("4", traderA, "100")
	orderClosePlaced(c, "5", 0, false, "1000")
	c.options("5", traderA, "100")
	c.project()
	orderCloseBlock(c, 11)
	orderCloseFill(c, "1", false, false, "90", "900")
	c.executed("1", traderA, "101", "90")
	for _, tc := range []struct{ id, size string }{{"2", "600"}, {"3", "1200"}} {
		orderCloseFill(c, tc.id, true, false, "150", tc.size)
		c.executed(tc.id, traderA, "101", "150")
		c.cancelled(tc.id, traderA)
	}
	orderCloseFill(c, "4", true, false, "90", "360")
	c.executed("4", traderA, "101", "90")
	orderCloseFill(c, "5", false, false, "150", "1200")
	c.executed("5", traderA, "101", "150")
	c.project()
	orderCloseWant(c, "1", "100", "filled", "11")
	orderCloseWant(c, "2", "400", "cancelled", "11")
	orderCloseWant(c, "3", "0", "cancelled", "11")
	orderCloseWant(c, "4", "600", "active", "null")
	orderCloseWant(c, "5", "200", "active", "null")
	orderCloseBlock(c, 12)
	orderCloseFill(c, "4", true, false, "80", "480")
	c.executed("4", traderA, "101", "84")
	c.cancelled("5", traderA)
	c.project()
	orderCloseWant(c, "4", "0", "filled", "12")
	orderCloseWant(c, "5", "200", "cancelled", "12")
}

func TestOrderCloseRebuild(t *testing.T) {
	c := orderCloseChain(t)
	orderCloseLifecycle(c)
	before := orderCloseSnapshot(c, false, "true")
	if err := Rebuild(c.ctx, c.tx, 10, 12); err != nil {
		t.Fatalf("Rebuild: %v", err)
	}
	if after := orderCloseSnapshot(c, false, "true"); after != before {
		t.Fatalf("rebuilt order rows\n got %s\nwant %s", after, before)
	}
}

func TestOrderCloseMigration(t *testing.T) {
	c := orderCloseChain(t)
	orderCloseLifecycle(c)
	orderCloseBlock(c, 13)
	for _, tc := range []struct {
		id    string
		kind  uint8
		limit string
	}{
		{"6", 0, "100"}, {"7", 1, "3"}, {"8", 0, "100"}, {"9", 0, "100"},
		{"10", 4, ""}, {"11", 0, "100"}, {"12", 4, ""}, {"13", 0, "100"},
		{"14", 5, ""}, {"15", 0, ""}, {"16", 0, "0"},
	} {
		orderClosePlaced(c, tc.id, tc.kind, true, "1000")
		if tc.limit != "" {
			c.options(tc.id, traderA, tc.limit)
		}
	}
	c.triggered("7", traderA)
	c.triggered("14", traderA)
	c.project()
	orderCloseBlock(c, 14)
	orderCloseFill(c, "6", true, true, "150", "600")
	// ceil(1 * 3 / 2) = 2, and a zero-price fill subtracts its one USD.
	orderCloseFill(c, "7", true, false, "2", "1")
	orderCloseFill(c, "7", true, false, "0", "1")
	orderCloseFill(c, "8", true, true, "150", "600")
	orderCloseFill(c, "11", true, true, "100", "1000")
	orderCloseFill(c, "12", true, false, "90", "900")
	c.expired("12", traderA)
	c.executed("12", traderA, "101", "90")
	orderCloseFill(c, "13", true, true, "150", "600")
	c.cancelled("13", traderA)
	orderCloseFill(c, "14", true, false, "90", "900")
	c.executed("14", traderA, "101", "90")
	orderCloseFill(c, "15", true, true, "150", "600")
	orderCloseFill(c, "16", true, true, "150", "600")
	c.project()
	orderCloseBlock(c, 15)
	c.executed("14", traderA, "101", "90")
	c.project()
	orderCloseWant(c, "6", "600", "active", "null")
	orderCloseWant(c, "7", "997", "triggered", "null")
	orderCloseExec(c, `UPDATE perps.orders SET projected_from = 'state', projected_height = 14,
        remaining_size_usd = 777 WHERE order_id = 8`)
	// Closed limit rows retain their recorded state; only open limit rows are recalculated.
	orderCloseExec(c, `UPDATE perps.orders SET status = 'filled', closed_block = 11,
        remaining_size_usd = 0 WHERE order_id = 5`)
	orderCloseExec(c, `UPDATE perps.orders SET closed_block = 15 WHERE order_id = 14`)
	want := orderCloseSnapshot(c, false, "true")
	const untouched = "order_id IN (2, 5, 8, 9, 10, 11, 12, 13, 15, 16)"
	unchanged := orderCloseSnapshot(c, true, untouched)
	orderCloseExec(c, `UPDATE perps.orders SET status = 'active', closed_block = NULL WHERE order_id = 1`)
	orderCloseExec(c, `UPDATE perps.orders SET status = 'filled' WHERE order_id = 3`)
	orderCloseExec(c, `UPDATE perps.orders SET status = 'active', closed_block = NULL,
        remaining_size_usd = 160 WHERE order_id = 4`)
	orderCloseExec(c, `UPDATE perps.orders SET remaining_size_usd = 400 WHERE order_id = 6`)
	orderCloseExec(c, `UPDATE perps.orders SET remaining_size_usd = 998 WHERE order_id = 7`)
	orderCloseExec(c, `UPDATE perps.orders SET status = 'triggered', closed_block = NULL WHERE order_id = 14`)
	const file = "0019_order_close_rules.sql"
	if !slices.Contains(embeddedFiles(t), file) {
		t.Fatalf("embedded migrations lack %s", file)
	}
	body, err := fs.ReadFile(migrations.FS, file)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := c.tx.ExecContext(c.ctx, string(body)); err != nil {
		t.Fatalf("order close migration: %v", err)
	}
	if got := orderCloseSnapshot(c, false, "true"); got != want {
		t.Fatalf("migrated order rows\n got %s\nwant %s", got, want)
	}
	if got := orderCloseSnapshot(c, true, untouched); got != unchanged {
		t.Fatalf("unaffected rows changed\n got %s\nwant %s", got, unchanged)
	}
	before := orderCloseSnapshot(c, true, "true")
	result, err := c.tx.ExecContext(c.ctx, string(body))
	if err != nil {
		t.Fatalf("second order close migration: %v", err)
	}
	if n, err := result.RowsAffected(); err != nil || n != 0 {
		t.Fatalf("second migration updated %d rows: %v", n, err)
	}
	if got := orderCloseSnapshot(c, true, "true"); got != before {
		t.Fatalf("second migration changed rows\n got %s\nwant %s", got, before)
	}
}

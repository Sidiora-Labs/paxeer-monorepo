package graphql

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"os"
	"reflect"
	"testing"
	"time"

	"github.com/ethereum/go-ethereum/common"
	gql "github.com/graph-gophers/graphql-go"
	"github.com/lib/pq"

	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-data/internal/decode"
)

const (
	orderFillPrice2000 = "2000000000000000000000"
	orderFillPrice2500 = "2500000000000000000000"
	orderFillUsd1000   = "1000000000000000000000"
	orderFillUsd600    = "600000000000000000000"
	orderFillUsd500    = "500000000000000000000"
)

func placeOrderFill(b *block, id string, account common.Address, kind uint8, price string) {
	f := b.fact(0, false, "placed", account)
	b.add("OrderPlaced", map[string]any{"orderId": id}, decode.OrderPlacedRow{
		Fact: f, OrderID: id, User: account, MarketID: "1", OrderType: kind,
		IsLong: true, TriggerPrice: price, SizeUSD: "3000000000000000000000",
	})
}

func addOrderFill(b *block, makerID, takerID string, maker, taker common.Address, usd, price string) {
	f := b.fact(0, false, "fill", taker)
	b.add("Fill", map[string]any{"makerOrderId": makerID, "takerOrderId": takerID}, decode.FillRow{
		Fact: f, MarketID: "1", MakerOrderID: makerID, TakerOrderID: takerID,
		Maker: maker, Taker: taker, TakerIsLong: true, Price: price, SizeUSD: usd,
		MakerFeeUSD: "0", TakerFeeUSD: "0",
	})
}

func orderFillBlock(n uint64) *block {
	return &block{n: n, at: time.Date(2026, time.January, 1, 0, 0, int(n), 0, time.UTC)}
}

func seedOrderFillTaker(t *testing.T, db *sql.DB) {
	t.Helper()
	b := orderFillBlock(100)
	placeOrderFill(b, "1", traderA, 4, "0")
	placeOrderFill(b, "2", traderB, 0, orderFillPrice2000)
	placeOrderFill(b, "3", traderB, 0, orderFillPrice2500)
	addOrderFill(b, "2", "1", traderB, traderA, orderFillUsd1000, orderFillPrice2000)
	addOrderFill(b, "3", "1", traderB, traderA, orderFillUsd500, orderFillPrice2500)
	writeBlock(t, db, b, common.Hash{})
}

type orderFillFigures struct {
	FilledUsd  any `json:"filledUsd"`
	FilledBase any `json:"filledBase"`
}

func checkOrderFillRoots(t *testing.T, schema *gql.Schema, account common.Address, want map[string]orderFillFigures) {
	t.Helper()
	data, errs := exec(t, schema, fmt.Sprintf(`{ orders(userAddress: %q) { orderId filledUsd filledBase } }`, lower(account)))
	if len(errs) != 0 {
		t.Fatalf("orders: %v", errs)
	}
	var response struct {
		Orders []struct {
			OrderID string `json:"orderId"`
			orderFillFigures
		} `json:"orders"`
	}
	if err := json.Unmarshal([]byte(data), &response); err != nil {
		t.Fatal(err)
	}
	got := map[string]orderFillFigures{}
	for _, order := range response.Orders {
		got[order.OrderID] = order.orderFillFigures
	}
	if len(response.Orders) != len(want) || !reflect.DeepEqual(got, want) {
		t.Fatalf("orders = %s, want %v", data, want)
	}
	for id, figures := range want {
		expected, err := json.Marshal(map[string]any{"order": figures})
		if err != nil {
			t.Fatal(err)
		}
		check(t, schema, fmt.Sprintf(`{ order(orderId: %q) { filledUsd filledBase } }`, id), string(expected))
	}
}

func checkOrderFillStream(t *testing.T, db *sql.DB, account common.Address, want map[string]orderFillFigures) {
	t.Helper()
	ids := make([]string, 0, len(want))
	for id := range want {
		ids = append(ids, id)
	}
	orders, err := queryAll(context.Background(), db, scanOrder,
		ordersSQL+` AND o.order_id = ANY($2::numeric[]) ORDER BY o.order_id`, account.Bytes(), pq.Array(ids))
	if err != nil {
		t.Fatal(err)
	}
	got := map[string]orderFillFigures{}
	for _, order := range orders {
		var usd, base any
		if order.FilledUsd != nil {
			usd = string(*order.FilledUsd)
		}
		if order.FilledBase != nil {
			base = string(*order.FilledBase)
		}
		got[string(order.OrderID)] = orderFillFigures{usd, base}
	}
	if len(orders) != len(want) || !reflect.DeepEqual(got, want) {
		t.Fatalf("stream = %v, want %v", got, want)
	}
}

func TestOrderFillTaker(t *testing.T) {

	url := os.Getenv("PERPS_DATA_TEST_DATABASE_URL")
	if url == "" {
		t.Fatal("PERPS_DATA_TEST_DATABASE_URL is unset")
	}
	db := openPerpsDB(t, url)
	schema, err := NewSchema(db)
	if err != nil {
		t.Fatal(err)
	}

	seedOrderFillTaker(t, db)
	checkOrderFillRoots(t, schema, traderA, map[string]orderFillFigures{
		"1": {"1500000000000000000000", "700000000000000000"},
	})
}

func TestOrderFillMaker(t *testing.T) {

	url := os.Getenv("PERPS_DATA_TEST_DATABASE_URL")
	if url == "" {
		t.Fatal("PERPS_DATA_TEST_DATABASE_URL is unset")
	}
	db := openPerpsDB(t, url)
	schema, err := NewSchema(db)
	if err != nil {
		t.Fatal(err)
	}

	first := orderFillBlock(100)
	placeOrderFill(first, "1", traderA, 0, orderFillPrice2000)
	placeOrderFill(first, "2", traderB, 4, "0")
	addOrderFill(first, "1", "2", traderA, traderB, orderFillUsd1000, orderFillPrice2000)
	parent := writeBlock(t, db, first, common.Hash{})
	second := orderFillBlock(101)
	placeOrderFill(second, "3", traderB, 4, "0")
	addOrderFill(second, "1", "3", traderA, traderB, orderFillUsd600, orderFillPrice2000)
	writeBlock(t, db, second, parent)
	checkOrderFillRoots(t, schema, traderA, map[string]orderFillFigures{
		"1": {"1600000000000000000000", "800000000000000000"},
	})
	checkOrderFillRoots(t, schema, traderB, map[string]orderFillFigures{
		"2": {orderFillUsd1000, "500000000000000000"},
		"3": {orderFillUsd600, "300000000000000000"},
	})
}

func TestOrderFillUnfilledCancellation(t *testing.T) {

	url := os.Getenv("PERPS_DATA_TEST_DATABASE_URL")
	if url == "" {
		t.Fatal("PERPS_DATA_TEST_DATABASE_URL is unset")
	}
	db := openPerpsDB(t, url)
	schema, err := NewSchema(db)
	if err != nil {
		t.Fatal(err)
	}

	first := orderFillBlock(100)
	placeOrderFill(first, "1", traderA, 0, orderFillPrice2000)
	parent := writeBlock(t, db, first, common.Hash{})
	want := map[string]orderFillFigures{"1": {"0", "0"}}
	checkOrderFillRoots(t, schema, traderA, want)
	check(t, schema, `{ order(orderId: "1") { status } }`, `{"order":{"status":"active"}}`)
	second := orderFillBlock(101)
	f := second.fact(0, false, "cancelled", traderA)
	second.add("OrderCancelled", map[string]any{"orderId": "1"}, decode.OrderCancelledRow{
		Fact: f, OrderID: "1", User: traderA,
	})
	writeBlock(t, db, second, parent)
	checkOrderFillRoots(t, schema, traderA, want)
	check(t, schema, `{ order(orderId: "1") { status } }`, `{"order":{"status":"cancelled"}}`)
}

func TestOrderFillOrderIsolation(t *testing.T) {

	url := os.Getenv("PERPS_DATA_TEST_DATABASE_URL")
	if url == "" {
		t.Fatal("PERPS_DATA_TEST_DATABASE_URL is unset")
	}
	db := openPerpsDB(t, url)
	schema, err := NewSchema(db)
	if err != nil {
		t.Fatal(err)
	}

	first := orderFillBlock(100)
	placeOrderFill(first, "1", traderA, 4, "0")
	placeOrderFill(first, "2", traderA, 0, orderFillPrice2000)
	placeOrderFill(first, "3", traderB, 0, orderFillPrice2000)
	placeOrderFill(first, "4", traderB, 4, "0")
	addOrderFill(first, "3", "1", traderB, traderA, orderFillUsd1000, orderFillPrice2000)
	addOrderFill(first, "2", "4", traderA, traderB, orderFillUsd500, orderFillPrice2500)
	parent := writeBlock(t, db, first, common.Hash{})
	want := map[string]orderFillFigures{
		"1": {orderFillUsd1000, "500000000000000000"},
		"2": {orderFillUsd500, "200000000000000000"},
	}
	checkOrderFillRoots(t, schema, traderA, want)
	second := orderFillBlock(101)
	addOrderFill(second, "3", "4", traderB, traderB, orderFillUsd600, orderFillPrice2000)
	writeBlock(t, db, second, parent)
	checkOrderFillRoots(t, schema, traderA, want)
}

func TestOrderFillZeroPrice(t *testing.T) {

	url := os.Getenv("PERPS_DATA_TEST_DATABASE_URL")
	if url == "" {
		t.Fatal("PERPS_DATA_TEST_DATABASE_URL is unset")
	}
	db := openPerpsDB(t, url)
	schema, err := NewSchema(db)
	if err != nil {
		t.Fatal(err)
	}

	b := orderFillBlock(100)
	placeOrderFill(b, "1", traderA, 4, "0")
	placeOrderFill(b, "2", traderB, 0, orderFillPrice2000)
	addOrderFill(b, "2", "1", traderB, traderA, orderFillUsd1000, orderFillPrice2000)
	addOrderFill(b, "2", "1", traderB, traderA, orderFillUsd600, "0")
	writeBlock(t, db, b, common.Hash{})
	want := map[string]orderFillFigures{
		"1": {"1600000000000000000000", "500000000000000000"},
	}
	checkOrderFillRoots(t, schema, traderA, want)
	checkOrderFillStream(t, db, traderA, want)
}

func TestOrderFillStream(t *testing.T) {

	url := os.Getenv("PERPS_DATA_TEST_DATABASE_URL")
	if url == "" {
		t.Fatal("PERPS_DATA_TEST_DATABASE_URL is unset")
	}
	db := openPerpsDB(t, url)
	schema, err := NewSchema(db)
	if err != nil {
		t.Fatal(err)
	}

	seedOrderFillTaker(t, db)
	taker := map[string]orderFillFigures{
		"1": {"1500000000000000000000", "700000000000000000"},
	}
	makers := map[string]orderFillFigures{
		"2": {orderFillUsd1000, "500000000000000000"},
		"3": {orderFillUsd500, "200000000000000000"},
	}
	checkOrderFillRoots(t, schema, traderA, taker)
	checkOrderFillRoots(t, schema, traderB, makers)
	checkOrderFillStream(t, db, traderA, taker)
	checkOrderFillStream(t, db, traderB, makers)
}

func TestOrderFillStateProjection(t *testing.T) {

	url := os.Getenv("PERPS_DATA_TEST_DATABASE_URL")
	if url == "" {
		t.Fatal("PERPS_DATA_TEST_DATABASE_URL is unset")
	}
	db := openPerpsDB(t, url)
	schema, err := NewSchema(db)
	if err != nil {
		t.Fatal(err)
	}

	seedOrderFillTaker(t, db)
	if _, err := db.Exec(`UPDATE perps.orders SET projected_from = 'state' WHERE order_id = 2`); err != nil {
		t.Fatal(err)
	}
	makers := map[string]orderFillFigures{
		"2": {nil, nil},
		"3": {orderFillUsd500, "200000000000000000"},
	}
	taker := map[string]orderFillFigures{
		"1": {"1500000000000000000000", "700000000000000000"},
	}
	checkOrderFillRoots(t, schema, traderB, makers)
	checkOrderFillStream(t, db, traderB, makers)
	checkOrderFillRoots(t, schema, traderA, taker)
	checkOrderFillStream(t, db, traderA, taker)
}

func TestOrderFillSchema(t *testing.T) {
	schema := newTestSchema(t)
	assertSchemaField(t, schema, "Order", "filledUsd", "BigDecimal", nil)
	assertSchemaField(t, schema, "Order", "filledBase", "BigDecimal", nil)
}

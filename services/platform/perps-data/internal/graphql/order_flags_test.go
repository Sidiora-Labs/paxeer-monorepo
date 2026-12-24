package graphql

import (
	"os"
	"testing"
	"time"
)

func TestOrderFlags(t *testing.T) {
	url := os.Getenv("PERPS_DATA_TEST_DATABASE_URL")
	if url == "" {
		t.Fatal("PERPS_DATA_TEST_DATABASE_URL is unset")
	}
	db := openPerpsDB(t, url)
	now := time.Now().UTC().Truncate(time.Second)
	seedPerps(t, db, now)
	if _, err := db.Exec(`UPDATE perps.orders SET reduce_only = false, limit_price = $1 WHERE order_id = 7`, px50000); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`UPDATE perps.orders SET reduce_only = true, limit_price = $1 WHERE order_id = 8`, px49000); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`INSERT INTO perps.orders
        (order_id, account, market_id, order_type, is_long, trigger_price, size_usd, remaining_size_usd, status, placed_block)
		VALUES (9, $1, 1, 0, true, 0, $2, $2, 'cancelled', 102)`, traderA.Bytes(), usd500); err != nil {
		t.Fatal(err)
	}
	s, err := NewSchema(db)
	if err != nil {
		t.Fatal(err)
	}
	check(t, s, `{ orders(userAddress: "`+lower(traderA)+`") { orderId reduceOnly limitPrice } }`,
		`{"orders":[{"orderId":"9","reduceOnly":null,"limitPrice":null},{"orderId":"8","reduceOnly":true,"limitPrice":"`+px49000+`"},{"orderId":"7","reduceOnly":false,"limitPrice":"`+px50000+`"}]}`)
	check(t, s, `{ orders(userAddress: "`+lower(traderA)+`") { orderId userAddress marketId orderType orderTypeName isLong triggerPrice sizeUsd remainingSize status positionId executionPrice failureReason placedAt resolvedAt placedBlock resolvedBlock placedTxHash resolvedTxHash blockTimestamp } }`,
		`{"orders":[{"orderId":"9","userAddress":"`+lower(traderA)+`","marketId":1,"orderType":0,"orderTypeName":"limit","isLong":true,"triggerPrice":"0","sizeUsd":"`+usd500+`","remainingSize":"`+usd500+`","status":"cancelled","positionId":null,"executionPrice":null,"failureReason":null,"placedAt":null,"resolvedAt":null,"placedBlock":102,"resolvedBlock":null,"placedTxHash":null,"resolvedTxHash":null,"blockTimestamp":null},{"orderId":"8","userAddress":"`+lower(traderA)+`","marketId":1,"orderType":0,"orderTypeName":"limit","isLong":true,"triggerPrice":"`+px49000+`","sizeUsd":"`+usd500+`","remainingSize":"`+usd500+`","status":"cancelled","positionId":null,"executionPrice":null,"failureReason":null,"placedAt":"`+ts(now.Add(-2*time.Hour))+`","resolvedAt":"`+ts(now.Add(-2*time.Hour))+`","placedBlock":101,"resolvedBlock":101,"placedTxHash":"`+txHex(101, 0)+`","resolvedTxHash":"`+txHex(101, 0)+`","blockTimestamp":"`+ts(now.Add(-2*time.Hour))+`"},{"orderId":"7","userAddress":"`+lower(traderA)+`","marketId":1,"orderType":4,"orderTypeName":"market","isLong":true,"triggerPrice":"0","sizeUsd":"`+usd1000+`","remainingSize":"0","status":"filled","positionId":null,"executionPrice":null,"failureReason":null,"placedAt":"`+ts(now.Add(-20*time.Hour))+`","resolvedAt":"`+ts(now.Add(-20*time.Hour))+`","placedBlock":100,"resolvedBlock":100,"placedTxHash":"`+txHex(100, 0)+`","resolvedTxHash":"`+txHex(100, 0)+`","blockTimestamp":"`+ts(now.Add(-20*time.Hour))+`"}]}`)
}

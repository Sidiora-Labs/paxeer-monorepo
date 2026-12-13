package tradetime

import "testing"

func TestTradeFrameTime(t *testing.T) {
	const instant = "2023-11-14T22:13:20.000Z"
	const raw = `{"extra":9007199254740993}`
	const expected = `{"blockTimestampSeconds":"1700000000","extra":9007199254740993}`
	got := Payload("market.trades.pool", instant, []byte(raw))
	if string(got) != expected {
		t.Fatal(string(got))
	}
	if string(Payload("market.trades.pool", "2023-11-14T22:13:21Z", got)) != expected {
		t.Fatal("overwrote existing time")
	}
	if string(Payload("market.price.pool", instant, []byte(raw))) != raw {
		t.Fatal("changed other topic")
	}
}

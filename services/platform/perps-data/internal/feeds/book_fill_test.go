package feeds

import (
	"slices"
	"testing"

	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-data/internal/decode"
)

func bookFillApply(t *testing.T, b *Book, row decode.Row) {
	t.Helper()
	if err := b.Apply(row); err != nil {
		t.Fatalf("Book.Apply: %v", err)
	}
}

func bookFillOrder(t *testing.T, long bool) *Book {
	t.Helper()
	b := NewBook("0", rowKey{})
	bookFillApply(t, b, decode.OrderPlacedRow{Fact: decode.Fact{Block: 1, Kind: "placed"},
		OrderID: "1", MarketID: "0", OrderType: 0, IsLong: long, SizeUSD: e18(t, "1000")})
	bookFillApply(t, b, decode.OrderOptionsRow{Fact: decode.Fact{Block: 1, LogIndex: 1, Kind: "options"},
		OrderID: "1", LimitPrice: e18(t, "100")})
	return b
}

func TestBookFillLimitBuy(t *testing.T) {
	b := bookFillOrder(t, true)
	// Ten base at 90 cost 900 USD and consume 1000 USD at the limit of 100.
	bookFillApply(t, b, decode.FillRow{Fact: decode.Fact{Block: 2, Kind: "fill"}, MarketID: "0",
		MakerOrderID: "0", TakerOrderID: "1", TakerIsLong: true, Price: e18(t, "90"), SizeUSD: e18(t, "900")})
	asks, bids := b.Levels(LiveLevels)
	if len(asks) != 0 || len(bids) != 0 || len(b.orders) != 0 {
		t.Fatalf("fully filled buy: asks=%v bids=%v orders=%d", asks, bids, len(b.orders))
	}
}

func TestBookFillLimitSell(t *testing.T) {
	b := bookFillOrder(t, false)
	// Eight base at 150 cost 1200 USD and consume 800 USD at the limit of 100.
	bookFillApply(t, b, decode.FillRow{Fact: decode.Fact{Block: 2, Kind: "fill"}, MarketID: "0",
		MakerOrderID: "0", TakerOrderID: "1", TakerIsLong: false, Price: e18(t, "150"), SizeUSD: e18(t, "1200")})
	asks, bids := b.Levels(LiveLevels)
	if !slices.Equal(asks, []Level{{100, 2}}) || len(bids) != 0 {
		t.Fatalf("partially filled sell: asks=%v bids=%v; want [[100 2]] and no bids", asks, bids)
	}
	notionalAsks, _ := b.NotionalLevels(LiveLevels)
	if !slices.Equal(notionalAsks, []Level{{100, 200}}) || b.orders["1"].remaining.String() != e18(t, "200") {
		t.Fatalf("sell notional=%v remaining=%s; want 200 at 100", notionalAsks, b.orders["1"].remaining)
	}
}

func TestBookFillRestingLimit(t *testing.T) {
	b := bookFillOrder(t, true)
	// A resting buy at 100 consumes 400 then 600 USD at that same price.
	first := decode.FillRow{Fact: decode.Fact{Block: 2, Kind: "fill"}, MarketID: "0",
		MakerOrderID: "1", TakerOrderID: "0", TakerIsLong: false, Price: e18(t, "100"), SizeUSD: e18(t, "400")}
	bookFillApply(t, b, first)
	asks, bids := b.Levels(LiveLevels)
	if len(asks) != 0 || !slices.Equal(bids, []Level{{100, 6}}) {
		t.Fatalf("first fill: asks=%v bids=%v; want no asks and [[100 6]]", asks, bids)
	}
	bookFillApply(t, b, first)
	_, bids = b.Levels(LiveLevels)
	if !slices.Equal(bids, []Level{{100, 6}}) {
		t.Fatalf("redelivered fill: bids=%v", bids)
	}
	bookFillApply(t, b, decode.FillRow{Fact: decode.Fact{Block: 3, Kind: "fill"}, MarketID: "0",
		MakerOrderID: "1", TakerOrderID: "0", TakerIsLong: false, Price: e18(t, "100"), SizeUSD: e18(t, "600")})
	asks, bids = b.Levels(LiveLevels)
	if len(asks) != 0 || len(bids) != 0 || len(b.orders) != 0 {
		t.Fatalf("second fill: asks=%v bids=%v orders=%d", asks, bids, len(b.orders))
	}
}

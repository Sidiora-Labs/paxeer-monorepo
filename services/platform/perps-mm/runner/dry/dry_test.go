package dry

import (
	c "github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/contract"
	r "github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/recorder"
	"math/big"
	"testing"
)

func TestDryVeto(t *testing.T) {
	m := c.Seed()[0]
	tick, lot, _ := m.Steps()
	usd := func(n int64) *big.Int { return new(big.Int).Mul(big.NewInt(n), big.NewInt(c.Scale)) }
	v := View{Head: r.Head{Height: 10, Hash: "head", Unix: 1700000000},
		Account: c.GetAccountResultState{Collateral: big.NewInt(100000000000), EquityUsd: usd(100000), InitialMarginUsd: usd(0)},
		Markets: []Market{{
			Config: c.GetMarketConfigResultConfig{MarketId: big.NewInt(0), Symbol: "BTC", OracleSymbol: "BTC", TickSize: tick, LotSize: lot, Enabled: true, OiCapUsd: usd(1000000)},
			Venue:  c.GetMarkPriceDetailsResult{IndexPrice: usd(50000), MarkPrice: usd(50001), Fresh: true},
			Feed:   c.FeedGetPricesResultValue{TimestampMs: 1699999999800, Height: 9, Sources: 4, IndexPrice: usd(50000), MarkPrice: usd(49999), Fresh: true},
		}}}
	var s Runner
	decide := func() []r.Record { return s.Decide(v, r.Clock{UTC: 1700000000000000000, Session: "dry"}) }
	records := decide()
	if len(records) <= 3 || records[2].Intent.Fair != usd(50000).String() {
		t.Fatal("missing index or candidates")
	}
	for _, z := range records {
		if z.Transaction != nil {
			t.Fatal("transaction")
		}
		if d := z.Intent; d != nil && (d.Stop == "" || d.Action != "veto" && d.Action != "hold") {
			t.Fatal(d)
		}
	}
	v.Markets[0].Feed.Fresh = false
	if len(decide()) != 3 {
		t.Fatal("preview on stale aggregate")
	}
	v.Markets[0].Feed.Fresh = true
	v.Markets[0].Venue.IndexPrice = usd(49900)
	if len(decide()) != 3 {
		t.Fatal("preview on divergent index")
	}
}

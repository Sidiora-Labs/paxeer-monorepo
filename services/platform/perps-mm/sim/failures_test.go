package sim

import (
	"github.com/stretchr/testify/require"
	"testing"
)

func ptr(i uint64) *uint64 { return &i }

func TestCancelRace(t *testing.T) {
	bid := limit("A", true, "60000", "600")
	cancel := Call{Op: "cancel", Account: "A", ID: "1", Delay: 1, Priority: 2}
	taker := market("B", false, "600")
	s := scenario(priceBlock(0, "60000"), Block{TimeMS: 400, Calls: []Call{bid, cancel}}, Block{TimeMS: 800, Calls: []Call{taker}})
	f := run(t, s)[2]
	require.NotEmpty(t, f.Receipts[1].Error)
	require.Equal(t, int64(2), f.Receipts[1].Sent)
	require.Equal(t, "10000000000000000", f.Orders[0].FilledBase.Dec())
	s.Blocks[1].Calls[1].Priority = 0
	f = run(t, s)[2]
	require.Empty(t, f.Receipts[0].Error)
	require.Contains(t, f.Receipts[1].Error, "NO_LIQUIDITY")
	require.True(t, f.Orders[0].FilledBase.IsZero())
}

func TestNonceGap(t *testing.T) {
	bid := limit("A", true, "60000", "600")
	bid.Nonce = ptr(1)
	miss := Call{Account: "A", Op: "cancel", ID: "1", Delay: 2, Nonce: ptr(0)}
	s := scenario(priceBlock(0, "60000"), Block{TimeMS: 400, Calls: []Call{bid, miss}}, Block{TimeMS: 800}, Block{TimeMS: 1200})
	f := run(t, s)
	require.Empty(t, f[2].Orders)
	require.Len(t, f[3].Receipts, 2)
	require.NotEmpty(t, f[3].Receipts[0].Error)
	require.Empty(t, f[3].Receipts[1].Error)
}

func TestPause(t *testing.T) {
	bid := limit("A", true, "60000", "600")
	ro := bid
	ro.ReduceOnly = true
	f := trade(t, bid, Call{Op: "pause"}, bid, ro, Call{Account: "A", Op: "cancel", ID: "1"}, Call{Op: "resume"}, bid)
	for _, i := range []int{2, 3} {
		require.Contains(t, f.Receipts[i].Error, "PAUSED")
	}
	require.Empty(t, f.Receipts[4].Error)
	require.Len(t, f.Orders, 2)
}

func TestAge(t *testing.T) {
	bid := limit("A", true, "60000", "600")
	s := scenario(Block{Calls: []Call{bid}, Prices: []Price{{Index: "60000"}}}, Block{TimeMS: 15000, Calls: []Call{bid}}, Block{TimeMS: 15001, Calls: []Call{bid}})
	fs := run(t, s)
	require.Contains(t, fs[0].Receipts[0].Error, "PRICE_STALE")
	success(t, fs[1])
	require.True(t, fs[1].Markets[0].State.Fresh)
	require.False(t, fs[2].Markets[0].State.Fresh)
	require.Contains(t, fs[2].Receipts[0].Error, "PRICE_STALE")
	require.Equal(t, "60000000000000000000000", fs[2].Markets[0].State.MarkPrice.Dec())
	s.Blocks[2].MaxAgeMS = ptr(16000)
	success(t, run(t, s)[2])
}

func TestFeed(t *testing.T) {
	for _, ms := range []uint64{2000, 2001} {
		s := scenario(Block{Prices: []Price{{Index: "60000", TimestampMS: uint64(epoch) + ms}}})
		require.Equal(t, ms == 2000, run(t, s)[0].Markets[0].State.Fresh)
		s.Blocks[0].SkewMS = ptr(2001)
		require.True(t, run(t, s)[0].Markets[0].State.Fresh)
	}
	s := scenario(Block{TimeMS: 500, Prices: []Price{{Source: 0, Index: "60000", TimestampMS: uint64(epoch)}, {Source: 1, Index: "60000"}, {Source: 2, Index: "60301"}}})
	s.Powers = []int64{1, 1, 1}
	require.False(t, run(t, s)[0].Markets[0].State.Fresh)
	s.Powers = []int64{1, 2, 1}
	m := run(t, s)[0].Markets[0]
	require.True(t, m.State.Fresh)
	require.Equal(t, uint64(epoch), m.State.PriceTimestampMs)
	s.Blocks[0].Prices[2].Index = "60300"
	s.Powers = []int64{1, 1, 1}
	require.True(t, run(t, s)[0].Markets[0].State.Fresh)
}

func TestOI(t *testing.T) {
	f := trade(t, Call{Op: "cap", USD: "600"}, limit("A", true, "60000", "1200"), market("B", false, "600"), market("B", false, "600"))
	require.Empty(t, f.Receipts[2].Error)
	require.Contains(t, f.Receipts[3].Error, "OPEN_INTEREST_CAP")
	require.Equal(t, "600000000000000000000", f.Markets[0].OI.LongUsd.Dec())
	require.Equal(t, "10000000000000000", f.Markets[0].OI.ShortBase.Dec())
}

func TestLiveCloid(t *testing.T) {
	a := limit("A", true, "60000", "600")
	a.Cloid = "same"
	a.Collateral = "1000"
	b := a
	b.Account = "B"
	eth := a
	eth.Market = 1
	eth.Limit = "3000"
	s := scenario(Block{Prices: []Price{{Index: "60000"}, {Market: 1, Index: "3000"}}}, Block{Calls: []Call{a, a, b, eth, Call{Account: "A", Op: "cancel", Cloid: "same"}, a}})
	f := run(t, s)[1]
	require.Contains(t, f.Receipts[1].Error, "DUPLICATE_CLOID")
	require.Len(t, f.Orders, 4)
	require.Equal(t, "1000000000000", f.Accounts["A"].Record.Collateral.Dec())
	require.Equal(t, f.Orders[0].LimitPrice, f.Orders[0].TriggerPrice)
}

func TestSlots(t *testing.T) {
	s := scenario(priceBlock(0, "60000"), Block{Calls: []Call{limit("A", true, "60000", "600"), limit("B", false, "60001", "600"), market("A", true, "60")}})
	s.MaxOrders = 1
	f := run(t, s)[1]
	require.Contains(t, f.Receipts[2].Error, "TOO_MANY_OPEN_ORDERS")
}

func TestReplayReference(t *testing.T) {
	a := limit("A", true, "59000", "600")
	b := limit("B", true, "58000", "600")
	b.Label = "original"
	s := scenario(priceBlock(0, "60000"), Block{Calls: []Call{a, b}}, Block{Calls: []Call{{Op: "cancel", Account: "B", Label: "original"}}})
	base := run(t, s)
	require.Equal(t, "2", base[2].Receipts[0].Call.ID)
	alt, err := Replay(s, "A", 0, func(string, Frame) ([]Call, error) { return nil, nil })
	require.NoError(t, err)
	success(t, alt.Blocks[2])
	require.Equal(t, "1", alt.Blocks[2].Receipts[0].Call.ID)
	require.Empty(t, alt.Blocks[2].Markets[0].Bids)
}

func TestInputValidation(t *testing.T) {
	for _, bad := range []string{"-1", "1e9", "0.0000000000000000001", "1.2.3", "999999999999999999999999999999999999999999999999999999999999999999999999999999"} {
		_, err := fixed(bad, 18)
		require.Error(t, err)
	}
	_, err := Run(scenario(priceBlock(500, "60000"), Block{TimeMS: 499}))
	require.Error(t, err)
}

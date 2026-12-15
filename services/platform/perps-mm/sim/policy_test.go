package sim

import (
	"fmt"
	"testing"

	"github.com/Sidiora-Labs/Paxeer-X-Network/modules/perps/types"
	"github.com/stretchr/testify/require"
)

func TestAdmissionMatrix(t *testing.T) {
	for kind := uint8(0); kind <= 5; kind++ {
		for tif := uint8(0); tif <= 3; tif++ {
			t.Run(fmt.Sprintf("type%d/tif%d", kind, tif), func(t *testing.T) {
				c := limit("A", true, "60000", "60")
				c.Type = kind
				c.TIF = tif
				c.Trigger = "61000"
				if kind == 2 {
					c.Trigger = "59000"
				}
				// A matched counterparty gives immediate orders enough liquidity.
				f := trade(t, limit("B", false, "60001", "600"), c)
				got := f.Receipts[1].Error
				switch {
				case kind >= 2 && (tif == 0 || tif == 3):
					require.Contains(t, got, "INVALID_TIME_IN_FORCE")
				case kind == 0 && (tif == 1 || tif == 2):
					require.NotEmpty(t, got)
				default:
					require.Empty(t, got)
				}
			})
		}
	}
}

func TestTriggeredLimit(t *testing.T) {
	for _, tif := range []uint8{1, 2} {
		stop := limit("A", true, "59000", "590")
		stop.Type = 1
		stop.TIF = tif
		stop.Trigger = "60100"
		b := priceBlock(500, "60100")
		b.Calls = []Call{stop, limit("B", true, "59000", "590")}
		f := run(t, scenario(priceBlock(0, "60000"), b))[1]
		success(t, f)
		require.Len(t, events(f.End, "OrderTriggered"), 1)
		require.Equal(t, types.OrderStatusResting, f.Orders[0].Status)
		require.Greater(t, f.Orders[0].Sequence, f.Orders[1].Sequence)
		require.Equal(t, []string{"2", "1"}, f.Markets[0].Bids[0].Orders)
		require.Equal(t, 3, *f.SyntheticIndex)
	}
}

func TestPostOnlyExpiry(t *testing.T) {
	bid := limit("A", true, "60000", "60")
	bid.Deadline = uint64(epoch / 1000)
	post := limit("B", false, "60000", "60")
	post.TIF = 3
	s := scenario(priceBlock(0, "60000"), Block{TimeMS: 999, Calls: []Call{bid}}, Block{TimeMS: 1000, Calls: []Call{post}})
	fs := run(t, s)
	success(t, fs[1])
	require.Len(t, fs[1].Markets[0].Bids, 1)
	require.Contains(t, fs[2].Receipts[0].Error, "POST_ONLY_WOULD_CROSS")
	require.Equal(t, types.OrderStatusExpired, fs[2].Orders[0].Status)
}
func TestExpiryBudget(t *testing.T) {
	bid := limit("A", true, "60000", "60")
	bid.Deadline = uint64(epoch / 1000)
	b := Block{TimeMS: 999}
	for range 257 {
		b.Calls = append(b.Calls, bid)
	}
	fs := run(t, scenario(priceBlock(0, "60000"), b, Block{TimeMS: 1000}, Block{TimeMS: 1001}))
	success(t, fs[1])
	require.Len(t, events(fs[2].End, "OrderExpired"), 256)
	require.Len(t, events(fs[3].End, "OrderExpired"), 1)
}

func TestStopWhilePaused(t *testing.T) {
	long := limit("A", true, "60000", "600")
	long.TP = "61000"
	long.SL = "59900"
	b := priceBlock(500, "59900")
	b.Calls = []Call{long, market("B", false, "600"), limit("C", true, "59900", "599"), {Op: "pause"}}
	f := run(t, scenario(priceBlock(0, "60000"), b))[1]
	success(t, f)
	require.Empty(t, f.Accounts["A"].Positions)
	require.Zero(t, f.Accounts["A"].Record.OpenOrderCount)
	require.Len(t, events(f.End, "OrderTriggered"), 1)
	require.Len(t, events(f.End, "OrderCancelled"), 1)
}

func TestReduceOnlyStale(t *testing.T) {
	b := Block{Calls: []Call{limit("A", true, "60000", "600"), market("B", false, "600")}}
	ro := limit("A", false, "60500", "605")
	ro.ReduceOnly = true
	close := market("A", false, "600")
	close.ReduceOnly = true
	f := run(t, scenario(priceBlock(0, "60000"), b, Block{TimeMS: 15001, Calls: []Call{close, ro}}))[2]
	require.Contains(t, f.Receipts[0].Error, "PRICE_STALE")
	require.Empty(t, f.Receipts[1].Error)
}

func TestMarginTier(t *testing.T) {
	c := limit("A", true, "100000", "1000000")
	c.Leverage = "500"
	taker := market("B", false, "1000000")
	taker.Leverage = "500"
	f := run(t, scenario(priceBlock(0, "100000"), Block{Calls: []Call{c, taker}}))[1]
	success(t, f)
	a := f.Accounts["A"]
	require.Equal(t, "500000000000000000000", a.Margin.MaintenanceMargin.String())
	require.Equal(t, "2000000000000000000000", a.Margin.InitialMargin.String())
	require.Equal(t, "899850000000", a.Withdrawable)
}

func TestPositionFlip(t *testing.T) {
	f := trade(t, limit("A", true, "60000", "600"), market("B", false, "600"), limit("C", true, "60000", "1200"), market("A", false, "1200"))
	success(t, f)
	p := f.Accounts["A"].Positions
	require.Len(t, p, 1)
	require.False(t, p[0].IsLong)
	require.Equal(t, "10000000000000000", p[0].SizeBase.Dec())
	require.Equal(t, "1200000000000000000000", f.Markets[0].OI.LongUsd.Dec())
}

func TestFundingFeedback(t *testing.T) {
	// 150 s elapsed gives EMA weight 1/2. Mid 60660 shifts basis by 330.
	// Impact bid 60600 creates +1% premium. Sample one is cleared at init.
	b := priceBlock(150000, "60000")
	b.Calls = []Call{limit("A", true, "60600", "60600"), limit("A", false, "60720", "60720")}
	s := scenario(priceBlock(0, "60000"), b)
	s.Blocks[1].MaxAgeMS = ptr(150000)
	f := run(t, s)[1]
	success(t, f)
	require.Equal(t, "60330000000000000000000", f.Markets[0].State.MarkPrice.Dec())
	require.Equal(t, "10000000000000000", f.Markets[0].State.PremiumSum.Dec())
}

func TestFeeDays(t *testing.T) {
	maker := limit("A", true, "100000", "5000000")
	maker.Leverage = "10"
	taker := market("B", false, "5000000")
	taker.Leverage = "10"
	b := Block{Calls: []Call{maker, taker}}
	fs := run(t, scenario(priceBlock(0, "100000"), b, Block{TimeMS: 500, Calls: []Call{limit("A", true, "100000", "100"), market("B", false, "100")}}, Block{TimeMS: 13 * 86400000}, Block{TimeMS: 14 * 86400000}))
	success(t, fs[1])
	success(t, fs[2])
	require.Zero(t, fs[1].Accounts["A"].Fees.Tier)
	require.Equal(t, int64(-30), fs[1].Accounts["A"].Fees.MakerFeePpm)
	require.Equal(t, "-3000000000000000", events(fs[2].Receipts[1].Events, "Fill")[0]["makerFeeUsd"])
	for _, name := range []string{"A", "B"} {
		require.Equal(t, uint8(1), fs[3].Accounts[name].Fees.Tier)
		require.Equal(t, "5000100000000000000000000", fs[3].Accounts[name].Fees.VenueVolume.Dec())
		require.Zero(t, fs[4].Accounts[name].Fees.Tier)
		require.True(t, fs[4].Accounts[name].Fees.Volume14dUsd.IsZero())
	}
}

func TestMultiHourRounding(t *testing.T) {
	// 40000 price atoms x 0.0000125 = half an atom per hour.
	// Multiplying by two hours before truncation contributes one whole atom.
	fs := run(t, scenario(priceBlock(0, "60000"), priceBlock(7200000, "60000.00000000000004")))
	require.Equal(t, "1500000000000000001", fs[1].Markets[0].State.FundingIndex.Dec())
}

func TestPausedStaleFunding(t *testing.T) {
	fs := run(t, scenario(priceBlock(0, "60000"), Block{TimeMS: 16000, Calls: []Call{{Op: "pause"}}}, Block{TimeMS: 3600000}))
	require.False(t, fs[1].Markets[0].State.Fresh)
	require.Equal(t, uint64(1), fs[1].Markets[0].State.PremiumCount)
	require.Equal(t, "750000000000000000", fs[2].Markets[0].State.FundingIndex.Dec())
}

func TestInsuranceClose(t *testing.T) {
	// $600 - $9 maker fee - $585 loss = $6, below 2/3 of $29.7075.
	long := limit("A", true, "60000", "60000")
	long.Leverage = "200"
	b := priceBlock(1000, "59415")
	b.Calls = []Call{long, market("B", false, "60000"), limit("C", true, "59415", "59415"), {Op: "pause"}}
	s := scenario(priceBlock(0, "60000"), b)
	s.Accounts["A"] = "600"
	s.Accounts["insurance"] = "10000"
	f := run(t, s)[1]
	success(t, f)
	require.Len(t, events(f.End, "BackstopLiquidation"), 1)
	require.Empty(t, events(f.End, "Liquidation"))
	require.Empty(t, f.Accounts["A"].Positions)
	require.Empty(t, f.Accounts["insurance"].Positions)
	require.True(t, f.Accounts["A"].Record.Collateral.IsZero())
	require.Equal(t, "1000000000000000000", f.Accounts["C"].Positions[0].SizeBase.Dec())
}

func TestDisable(t *testing.T) {
	b := priceBlock(1000, "61000")
	b.Calls = []Call{{Op: "disable"}, limit("A", true, "60000", "60")}
	f := run(t, scenario(priceBlock(0, "60000"), b))[1]
	require.False(t, f.Markets[0].Config.Enabled)
	require.Contains(t, f.Receipts[1].Error, "MARKET_DISABLED")
	require.Equal(t, "60000000000000000000000", f.Markets[0].State.IndexPrice.Dec())
}

func TestCapReduction(t *testing.T) {
	// Once the cap drops below OI, a transfer and a reduction still work.
	f := trade(t, limit("A", true, "60000", "600"), market("B", false, "600"), Call{Op: "cap", USD: "300"}, limit("C", true, "60000", "600"), market("A", false, "600"), limit("B", true, "60000", "600"), market("C", false, "600"))
	success(t, f)
	require.True(t, f.Markets[0].OI.LongBase.IsZero())
	require.True(t, f.Markets[0].OI.ShortBase.IsZero())
}

func TestADLPreviousMark(t *testing.T) {
	// At 59500 the long still has $91. The next $1000 loss leaves a
	// $909 deficit. ADL closes the short at 59500 and takes $500 of
	// profit, leaving $409 recorded on insurance and in venue books.
	long := limit("A", true, "60000", "60000")
	long.Leverage = "200"
	b := priceBlock(1000, "59500")
	b.Calls = []Call{long, market("B", false, "60000")}
	s := scenario(priceBlock(0, "60000"), b, priceBlock(2000, "58500"))
	s.Accounts["A"] = "600"
	s.Accounts["B"] = "100000"
	fs := run(t, s)
	success(t, fs[1])
	f := fs[2]
	require.Equal(t, "91000000", fs[1].Accounts["A"].Record.Collateral.Dec())
	adl := events(f.End, "ADLMatched")
	require.Len(t, adl, 1)
	require.Equal(t, "59500000000000000000000", adl[0]["price"])
	require.Equal(t, "99973000000", f.Accounts["B"].Record.Collateral.Dec())
	require.Empty(t, f.Accounts["B"].Positions)
	require.Equal(t, "409000000000000000000", f.Books.DeficitSumUsd.Dec())
	require.Equal(t, f.Books.DeficitSumUsd, f.Accounts["insurance"].Record.DeficitUsd)
}

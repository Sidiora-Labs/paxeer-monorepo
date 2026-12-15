package sim

import (
	"encoding/json"
	"os"
	"strings"
	"testing"

	"github.com/Sidiora-Labs/Paxeer-X-Network/modules/perps/types"
	"github.com/stretchr/testify/require"
)

const epoch int64 = 1800000000000 // whole UTC hour
func scenario(blocks ...Block) Scenario {
	for i := range blocks {
		blocks[i].Height = int64(i + 1)
		blocks[i].TimeMS += epoch
	}
	return Scenario{Accounts: map[string]string{"A": "1000000", "B": "1000000", "C": "1000000", "D": "1000000"}, Blocks: blocks}
}
func priceBlock(ms int64, index string) Block {
	return Block{TimeMS: ms, Prices: []Price{{Index: index}}}
}
func limit(a string, buy bool, p, size string) Call {
	return Call{Op: "place", Account: a, Buy: buy, Limit: p, USD: size}
}
func market(a string, buy bool, size string) Call {
	return Call{Op: "place", Account: a, Buy: buy, Type: 4, TIF: 1, USD: size}
}
func run(t *testing.T, s Scenario) []Frame {
	t.Helper()
	r, err := Run(s)
	require.NoError(t, err)
	for _, f := range r.Blocks {
		for _, e := range f.Diagnostics {
			if e.Name == "perps_endblock_error" {
				t.Fatal(e)
			}
		}
	}
	return r.Blocks
}
func trade(t *testing.T, calls ...Call) Frame {
	t.Helper()
	return run(t, scenario(priceBlock(0, "60000"), Block{TimeMS: 400, Calls: calls}))[1]
}
func events(es []Event, name string) []map[string]string {
	var out []map[string]string
	for _, e := range es {
		if e.Name == name {
			out = append(out, e.Args)
		}
	}
	return out
}
func success(t *testing.T, f Frame) {
	t.Helper()
	for _, r := range f.Receipts {
		require.Empty(t, r.Error, r.Call.Op)
	}
}

func TestGoldenPartialCancel(t *testing.T) {
	raw, err := os.ReadFile("example.json")
	require.NoError(t, err)
	var s Scenario
	require.NoError(t, json.Unmarshal(raw, &s))
	fs := run(t, s)
	success(t, fs[1])
	success(t, fs[2])
	require.Equal(t, uint64(266400), fs[1].Receipts[0].PrecompileGas)
	require.Equal(t, uint64(23920), fs[2].Receipts[1].PrecompileGas)
	require.Equal(t, "20000000000000000", fs[1].Markets[0].Bids[0].Base)
	f := fs[2]
	require.Empty(t, f.Markets[0].Bids)
	require.Equal(t, types.OrderStatusCancelled, f.Orders[0].Status)
	require.Equal(t, "10000000000000000", f.Orders[0].FilledBase.Dec())
	// $600 * 150 / 1e6 = $0.09. Counterparty pays $0.27.
	require.Equal(t, "9999910000", f.Accounts["house"].Record.Collateral.Dec())
	require.Equal(t, "2999730000", f.Accounts["alice"].Record.Collateral.Dec())
	require.Equal(t, "600000000000000000000", f.Accounts["house"].Margin.InitialMargin.String())
	require.Equal(t, "300000000000000000", f.Accounts["house"].Margin.MaintenanceMargin.String())
	require.Equal(t, "10000000000000000", f.Accounts["house"].Positions[0].SizeBase.Dec())
}

func TestGoldenLadder(t *testing.T) {
	f := trade(t, limit("A", true, "59980", "599.8"), limit("A", true, "59990", "599.9"), limit("A", false, "60020", "600.2"), limit("A", false, "60010", "600.1"), market("B", true, "1200"))
	success(t, f)
	require.Len(t, f.Markets[0].Bids, 2)
	require.Empty(t, f.Markets[0].Asks)
	fills := events(f.Receipts[4].Events, "Fill")
	require.Len(t, fills, 2)
	require.Equal(t, "4", fills[0]["makerOrderId"])
	require.Equal(t, "3", fills[1]["makerOrderId"])
	require.Equal(t, "600100000000000000000", fills[0]["sizeUsd"])
	require.Equal(t, "600200000000000000000", fills[1]["sizeUsd"])
	require.Equal(t, "60015000000000000000000", f.Accounts["A"].Positions[0].EntryPrice.Dec()) // Entry stays at the average, sweep settles cost at mark.
	require.Equal(t, "1200000000000000000000", f.Accounts["A"].Positions[0].CostBasisUsd.Dec())
	require.False(t, f.Accounts["A"].Positions[0].IsLong)
}

func TestGoldenPostOnly(t *testing.T) {
	c := limit("B", true, "60000", "600")
	c.TIF = 3
	c.GasPriceWei = "7"
	c.GasUsed = 300000
	f := trade(t, limit("A", false, "60000", "600"), c)
	require.Contains(t, f.Receipts[1].Error, "POST_ONLY_WOULD_CROSS")
	require.Len(t, f.Receipts[1].Revert, 8)
	require.Equal(t, "2100000", f.Receipts[1].PaidWei)
	require.Len(t, f.Orders, 1)
	require.Empty(t, f.Receipts[1].Events)
}

func TestGoldenMinimum(t *testing.T) {
	// 16 BTC lots = $9.60, 17 = $10.20. $10 floors to 16 lots.
	f := trade(t, limit("A", true, "60000", "9.6"), limit("A", true, "60000", "10"), limit("A", true, "60000.01", "11"), limit("A", true, "60000", "10.2"))
	for _, i := range []int{0, 1} {
		require.Contains(t, f.Receipts[i].Error, "MIN_ORDER_VALUE")
	}
	require.Contains(t, f.Receipts[2].Error, "TICK_SIZE")
	require.Len(t, f.Orders, 1)
	require.Equal(t, "170000000000000", f.Orders[0].SizeBase.Dec())
}

func TestGoldenFunding(t *testing.T) {
	b := priceBlock(3595900, "100000")
	b.Calls = []Call{limit("A", true, "100000", "100000"), market("B", false, "100000")}
	fs := run(t, scenario(priceBlock(3590900, "100000"), b, Block{TimeMS: 3599999}, priceBlock(3600000, "100000")))
	success(t, fs[1])
	require.Zero(t, fs[0].Markets[0].State.PremiumCount)
	require.Equal(t, uint64(1), fs[2].Markets[0].State.PremiumCount)
	m := fs[3].Markets[0]
	// Just 4100ms since the sample, but the integer seconds differ by five.
	require.Equal(t, uint64(1800003600), m.State.LastSampleTime)
	require.Zero(t, m.State.PremiumCount)
	require.Equal(t, "12500000000000", m.State.HourlyRate.Dec())
	require.Equal(t, "1250000000000000000", m.State.FundingIndex.Dec())
	require.Equal(t, "-1250000000000000000", events(fs[3].End, "FundingSettled")[0]["longPayment"])
	require.Equal(t, "999983750000", fs[3].Accounts["A"].Record.Collateral.Dec())
}

func TestGoldenSlices(t *testing.T) {
	// 4 BTC at 60k. $2400 - $36 maker fee - 4*$565 = $104,
	// between 2/3 MM and MM ($118.87). Slice .8 BTC at the mark.
	b := priceBlock(1000, "59435")
	bid := limit("A", true, "60000", "240000")
	bid.Leverage = "200"
	b.Calls = []Call{bid, market("B", false, "240000"), limit("C", true, "59435", "237740")}
	s := scenario(priceBlock(0, "60000"), b, priceBlock(30999, "59435"), priceBlock(31000, "59435"))
	s.Accounts["A"] = "2400"
	fs := run(t, s)
	success(t, fs[1])
	for i, want := range []string{"3200000000000000000", "3200000000000000000", "2400000000000000000"} {
		f := fs[i+1]
		require.Len(t, f.Accounts["A"].Positions, 1)
		require.Equal(t, want, f.Accounts["A"].Positions[0].SizeBase.Dec())
		if i == 1 {
			require.Empty(t, events(f.End, "Liquidation"))
			continue
		}
		require.Len(t, events(f.End, "Liquidation"), 1)
		require.Equal(t, "800000000000000000", events(f.End, "Fill")[0]["sizeBase"])
	}
}

func TestFillCap(t *testing.T) {
	for _, n := range []int{32, 33} {
		var calls []Call
		for range n {
			calls = append(calls, limit("A", false, "60000", "60"))
		}
		f := trade(t, append(calls, limit("B", true, "60000", "1980"))...)
		success(t, f)
		require.Len(t, events(f.Receipts[n].Events, "Fill"), 32)
		if n == 32 {
			require.Equal(t, types.OrderStatusResting, f.Orders[n].Status)
			require.Equal(t, "1000000000000000", f.Markets[0].Bids[0].Base)
		} else {
			require.Equal(t, types.OrderStatusCancelled, f.Orders[n].Status)
			require.Empty(t, f.Markets[0].Bids)
			require.Len(t, f.Markets[0].Asks, 1)
		}
	}
}

func TestReplay(t *testing.T) {
	s := scenario(priceBlock(0, "60000"), Block{TimeMS: 400, Calls: []Call{limit("A", true, "55000", "100")}}, priceBlock(800, "61000"))
	a, err := Replay(s, "A", 0, Symmetric)
	require.NoError(t, err)
	b, err := Replay(s, "A", 0, Symmetric)
	require.NoError(t, err)
	require.Equal(t, a.Digest, b.Digest)
	require.Len(t, a.Blocks[1].Receipts, 4)
	require.Equal(t, "59940", a.Blocks[1].Receipts[0].Call.Limit)
	require.Len(t, a.Blocks[2].Receipts, 8)
	c, err := Replay(s, "A", 1, Symmetric)
	require.NoError(t, err)
	require.Empty(t, c.Blocks[1].Receipts)
	require.Len(t, c.Blocks[2].Receipts, 4)
	require.False(t, strings.Contains(c.Blocks[2].Receipts[0].Call.Limit, "55000"))
}

package sim

import (
	"encoding/json"
	"math/big"
	"os"
	"strconv"
	"testing"

	"github.com/Sidiora-Labs/Paxeer-X-Network/modules/perps/types"
	"github.com/stretchr/testify/require"
)

type fixtureEntry struct {
	ID             string `json:"order_id"`
	Account, Price string
	Base           string `json:"size_base"`
	Filled         string `json:"filled_base"`
	Sequence       uint64
}
type fixtureFill struct {
	MakerID      string `json:"maker_order_id"`
	Maker, Price string
	Base         string `json:"size_base"`
	USD          string `json:"size_usd"`
	MakerFee     string `json:"maker_fee_usd"`
	TakerFee     string `json:"taker_fee_usd"`
}
type operation struct {
	Op, Account string
	ID          string `json:"order_id"`
	Buy         bool   `json:"is_long"`
	Type        uint8
	TIF         uint8  `json:"time_in_force"`
	Limit       string `json:"limit_price"`
	Bound       string `json:"acceptable_price"`
	Base        string `json:"size_base"`
	Expect      struct {
		Error     string
		ID        string `json:"order_id"`
		Status    types.OrderStatus
		Filled    string `json:"filled_base"`
		Fills     []fixtureFill
		Cancelled []string
	}
}

// TestMatchingGolden consumes the keeper's unmodified fixture. The keeper
// test registers base directly. Here the ABI sizes each order from USD.
func TestMatchingGolden(t *testing.T) {
	raw, err := os.ReadFile("../../../../modules/perps/keeper/testdata/matching_golden.json")
	require.NoError(t, err)
	var g struct {
		Mark       string `json:"mark_price"`
		Operations []operation
		Final      struct{ Bids, Asks []fixtureEntry } `json:"final_book"`
	}
	require.NoError(t, json.Unmarshal(raw, &g))
	require.Len(t, g.Operations, 40)
	word := func(s string) *big.Int { n, ok := new(big.Int).SetString(s, 10); require.True(t, ok); return n }
	s := scenario(priceBlock(0, decimal(word(g.Mark))), Block{TimeMS: 400})
	s.NoRebates = true
	owners := map[string]string{}
	for _, op := range g.Operations {
		c := Call{Op: op.Op, Account: op.Account, Buy: op.Buy, Type: op.Type, TIF: op.TIF, Leverage: "10"}
		if op.Op == "cancel" {
			c.Account = owners[op.ID]
			c.ID = op.ID
		} else {
			c.Limit = decimal(word(op.Limit))
			c.Bound = decimal(word(op.Bound))
			p := op.Limit
			if op.Type == 4 {
				p = g.Mark
			}
			usd := new(big.Int).Mul(word(op.Base), word(p))
			c.USD = decimal(usd.Quo(usd, big.NewInt(1e18)))
			if op.Expect.ID != "" {
				owners[op.Expect.ID] = c.Account
			}
		}
		s.Blocks[1].Calls = append(s.Blocks[1].Calls, c)
	}
	f := run(t, s)[1]
	require.Len(t, f.Receipts, 40)
	names := map[string]string{}
	for name, a := range f.Accounts {
		names[a.Record.Address.Hex()] = name
	}
	orders := map[string]types.Order{}
	for _, o := range f.Orders {
		orders[o.ID.Dec()] = o
	}
	for i, r := range f.Receipts {
		want := g.Operations[i].Expect
		t.Run(strconv.Itoa(i+1), func(t *testing.T) {
			if want.Error != "" {
				require.Contains(t, r.Error, want.Error)
				require.Empty(t, r.Events)
				return
			}
			require.Empty(t, r.Error)
			require.Equal(t, want.ID, r.OrderID)
			fills := []fixtureFill{}
			for _, a := range events(r.Events, "Fill") {
				require.Equal(t, r.OrderID, a["takerOrderId"])
				require.Equal(t, r.Call.Account, names[a["taker"]])
				require.Equal(t, strconv.FormatBool(r.Call.Buy), a["takerIsLong"])
				fills = append(fills, fixtureFill{a["makerOrderId"], names[a["maker"]], a["price"], a["sizeBase"], a["sizeUsd"], a["makerFeeUsd"], a["takerFeeUsd"]})
			}
			require.Equal(t, want.Fills, fills)
			cancelled := []string{}
			for _, a := range events(r.Events, "OrderCancelled") {
				id := a["orderId"]
				cancelled = append(cancelled, id)
				require.Equal(t, types.OrderStatusCancelled, orders[id].Status)
				require.Equal(t, owners[id], names[a["user"]])
			}
			require.Equal(t, want.Cancelled, cancelled)
			if r.OrderID != "" {
				require.NotNil(t, r.Placed)
				require.Equal(t, want.Status, r.Placed.Status)
				require.Equal(t, want.Filled, r.Placed.FilledBase.Dec())
			}
		})
	}
	book := func(levels []Level) []fixtureEntry {
		entries := []fixtureEntry{}
		for _, l := range levels {
			for _, id := range l.Orders {
				o := orders[id]
				entries = append(entries, fixtureEntry{id, names[o.Account.Hex()], l.Price, o.SizeBase.Dec(), o.FilledBase.Dec(), o.Sequence})
			}
		}
		return entries
	}
	require.Equal(t, g.Final.Bids, book(f.Markets[0].Bids))
	require.Equal(t, g.Final.Asks, book(f.Markets[0].Asks))
}

// Additional paths from keeper/matching_test.go. The ABI assigns sequence,
// so submit the earlier equal-price order first.
func TestMatchingPriority(t *testing.T) {
	f := trade(t, limit("C", false, "60000", "600"), limit("B", false, "60000", "600"), limit("D", false, "59990", "599.9"), market("A", true, "1200"))
	success(t, f)
	fills := events(f.Receipts[3].Events, "Fill")
	require.Len(t, fills, 2)
	require.Equal(t, "3", fills[0]["makerOrderId"])
	require.Equal(t, "1", fills[1]["makerOrderId"])
	require.Equal(t, "89985000000000000", fills[0]["makerFeeUsd"])
	require.Equal(t, []string{"2"}, f.Markets[0].Asks[0].Orders)
}
func TestMatchingPostOnlyFOK(t *testing.T) {
	ask := limit("B", false, "60000", "600")
	fok := limit("A", true, "60000", "1200")
	fok.TIF = 2
	post := fok
	post.TIF = 3
	fill := fok
	fill.USD = "600"
	f := trade(t, ask, fok, post, fill)
	require.Contains(t, f.Receipts[1].Error, "FOK_NOT_FILLED")
	require.Contains(t, f.Receipts[2].Error, "POST_ONLY_WOULD_CROSS")
	require.Equal(t, "2", f.Receipts[3].OrderID)
	require.Equal(t, types.OrderStatusFilled, f.Orders[0].Status)
}
func TestMatchingSelfTrade(t *testing.T) {
	ask := limit("A", false, "60000", "600")
	buy := market("A", true, "600")
	f := trade(t, ask, limit("B", false, "60010", "600.1"), buy, ask, buy, limit("A", true, "60000", "600"))
	require.Equal(t, "1", events(f.Receipts[2].Events, "OrderCancelled")[0]["orderId"])
	require.Equal(t, "2", events(f.Receipts[2].Events, "Fill")[0]["makerOrderId"])
	require.Contains(t, f.Receipts[4].Error, "SLIPPAGE_EXCEEDED")
	// The failed trade rolls back its own cancellation. GTC cancels it again.
	require.Equal(t, "4", events(f.Receipts[5].Events, "OrderCancelled")[0]["orderId"])
	require.Equal(t, types.OrderStatusResting, f.Orders[4].Status)
}
func TestMatchingSlippage(t *testing.T) {
	buy := market("A", true, "1200")
	bound := buy
	bound.Bound = "60100"
	f := trade(t, buy, limit("B", false, "60400", "604"), buy, limit("C", false, "60200", "602"), bound, buy)
	require.Contains(t, f.Receipts[0].Error, "NO_LIQUIDITY")
	for _, i := range []int{2, 4} {
		require.Contains(t, f.Receipts[i].Error, "SLIPPAGE_EXCEEDED")
	}
	require.Equal(t, types.OrderStatusCancelled, f.Orders[2].Status)
	require.Equal(t, "10000000000000000", f.Orders[2].FilledBase.Dec())
	require.Equal(t, []string{"1"}, f.Markets[0].Asks[0].Orders)
}

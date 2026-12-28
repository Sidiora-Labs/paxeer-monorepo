package quoter

import (
	"bytes"
	"context"
	"encoding/json"
	"math/big"
	"testing"
	"time"

	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-data/internal/config"
	"github.com/stretchr/testify/require"
)

// inventoryExpectedOrders calculates prices from the configured distances and
// applies bid-floor, ask-ceiling and lot-floor rounding independently.
func inventoryExpectedOrders(t *testing.T, m Market, mid *big.Int, q config.QuoterConfig, generation uint64, offset int64) []Order {
	t.Helper()
	var out []Order
	for level := 1; level <= q.Levels; level++ {
		distance := int64(q.SpreadBPS) + int64(level-1)*int64(q.StepBPS)
		for _, buy := range []bool{true, false} {
			factor := int64(10000) + distance + offset
			if buy {
				factor = 10000 - distance + offset
			}
			numerator := new(big.Int).Mul(mid, big.NewInt(factor))
			denominator := new(big.Int).Mul(big.NewInt(10000), m.Tick)
			ticks, remainder := new(big.Int), new(big.Int)
			ticks.QuoRem(numerator, denominator, remainder)
			if !buy && remainder.Sign() != 0 {
				ticks.Add(ticks, big.NewInt(1))
			}
			price := new(big.Int).Mul(ticks, m.Tick)
			base := new(big.Int).Quo(new(big.Int).Mul(q.LevelUSD, unit), price)
			base.Sub(base, new(big.Int).Mod(base, m.Lot))
			notional, fraction := new(big.Int), new(big.Int)
			notional.QuoRem(new(big.Int).Mul(base, price), unit, fraction)
			require.GreaterOrEqual(t, notional.Cmp(m.MinOrderUSD), 0)
			request := new(big.Int).Set(notional)
			if fraction.Sign() != 0 {
				request.Add(request, big.NewInt(1))
			}
			out = append(out, Order{Market: m.ID, Buy: buy, Level: level, Round: generation, Cloid: ClientID(m.ID, buy, level, generation), Price: price, Base: base, SizeUSD: request})
		}
	}
	return out
}

func TestInventoryOffsetZeroKeepsEveryOrder(t *testing.T) {
	c := newKeeperChain(t)
	e, _ := testEngine(t, c, nil)
	mid := usd(t, "101.01")
	m := Market{ID: 7, Tick: usd(t, "0.07"), Lot: usd(t, "0.00001"), MinOrderUSD: usd(t, "10"), Enabled: true}
	var previous []Order
	for _, position := range []int64{10, -10, 0} {
		state := &marketRound{}
		e.renew(state, Snapshot{Price: Price{Index: mid, Mark: mid}, PositionBase: new(big.Int).Mul(big.NewInt(position), unit)}, c.ctx.BlockTime())
		require.Zero(t, state.offset)
		want := inventoryExpectedOrders(t, m, mid, e.cfg, state.round, 0)
		actual := ladderWithOffset(m, state.anchor, e.cfg, state.round, state.offset)
		require.Equal(t, want, actual)
		require.Equal(t, want, Ladder(m, mid, e.cfg, state.round))
		// Compare every order across positions at the same generation too.
		for i := range actual {
			actual[i].Round = 1
			actual[i].Cloid = ClientID(m.ID, actual[i].Buy, actual[i].Level, 1)
		}
		if previous != nil {
			require.Equal(t, previous, actual)
		}
		previous = actual
	}
}

func TestInventoryOffsetLeansAgainstThePosition(t *testing.T) {
	c := newKeeperChain(t)
	e, _ := testEngine(t, c, func(q *config.QuoterConfig) {
		q.SpreadBPS, q.StepBPS, q.RefreshBPS, q.InventoryOffsetBPS = 30, 20, 5, 20
		q.MaxPositionUSD = usd(t, "2020.2")
	})
	mid := usd(t, "101.01")
	m := Market{ID: 7, Tick: usd(t, "0.07"), Lot: usd(t, "0.00001"), MinOrderUSD: usd(t, "10"), Enabled: true}
	for _, tc := range []struct {
		name     string
		position *big.Int
		offset   int64
	}{
		{"flat", new(big.Int), 0},
		{"short half limit", new(big.Int).Neg(usd(t, "10")), 10},
		{"long half limit", usd(t, "10"), -10},
		{"short at limit", new(big.Int).Neg(usd(t, "20")), 20},
		{"long at limit", usd(t, "20"), -20},
		{"short beyond limit", new(big.Int).Neg(usd(t, "30")), 20},
		{"long beyond limit", usd(t, "30"), -20},
		{"short below one basis point", new(big.Int).Neg(usd(t, "0.99")), 0},
		{"long below one basis point", usd(t, "0.99"), 0},
	} {
		t.Run(tc.name, func(t *testing.T) {
			position := clone(tc.position)
			state := &marketRound{}
			e.renew(state, Snapshot{Price: Price{Index: mid, Mark: mid}, PositionBase: tc.position}, c.ctx.BlockTime())
			require.Equal(t, tc.offset, state.offset)
			require.Equal(t, position, tc.position)
			require.Equal(t, mid, state.anchor)
			actual := ladderWithOffset(m, state.anchor, e.cfg, state.round, state.offset)
			require.Len(t, actual, e.cfg.Levels*2)
			require.Equal(t, inventoryExpectedOrders(t, m, mid, e.cfg, state.round, tc.offset), actual)
			if tc.offset == 0 {
				require.Equal(t, Ladder(m, mid, e.cfg, state.round), actual)
			}
		})
	}
	e.cfg.MaxPositionUSD = big.NewInt(1)
	state := &marketRound{}
	e.renew(state, Snapshot{Price: Price{Index: mid, Mark: mid}, PositionBase: usd(t, "10")}, c.ctx.BlockTime())
	require.Zero(t, state.offset, "a limit rounded to zero base units has zero offset")
}

// inventoryFilledPosition opens a position through the venue's real matching
// path, then removes the seed quotes before the engine under test starts.
func inventoryFilledPosition(t *testing.T, c *keeperChain, short bool) Snapshot {
	t.Helper()
	seed, _ := testEngine(t, c, nil)
	round(t, seed, c)
	takerFill(t, c, short)
	takerFill(t, c, short)
	for _, o := range orders(t, c) {
		require.NoError(t, c.Cancel(context.Background(), o))
	}
	snap, err := c.Snapshot(context.Background(), 0)
	require.NoError(t, err)
	require.NotZero(t, snap.PositionBase.Sign())
	require.Equal(t, short, snap.PositionBase.Sign() < 0)
	return snap
}

func TestInventoryOffsetSurvivesARestart(t *testing.T) {
	for _, short := range []bool{true, false} {
		t.Run(map[bool]string{true: "short", false: "long"}[short], func(t *testing.T) {
			c := newKeeperChain(t)
			snap := inventoryFilledPosition(t, c, short)
			capUSD := new(big.Int).Quo(new(big.Int).Mul(new(big.Int).Abs(snap.PositionBase), snap.Price.Mark), unit)
			capUSD.Mul(capUSD, big.NewInt(4))
			edit := func(q *config.QuoterConfig) { q.InventoryOffsetBPS, q.MaxPositionUSD = 4, capUSD }
			first, _ := testEngine(t, c, edit)
			round(t, first, c)
			before := orders(t, c)
			require.Len(t, before, 4)
			offset := int64(-1)
			if short {
				offset = 1
			}
			require.Equal(t, offset, first.state(0).offset)
			places, cancels := c.places, c.cancels
			second, logs := testEngine(t, c, edit)
			for i := 0; i < 2; i++ {
				c.ctx = c.ctx.WithBlockTime(c.ctx.BlockTime().Add(time.Second))
				round(t, second, c)
				require.Equal(t, before, orders(t, c))
				require.Zero(t, second.Health().TransactionsLastRound)
				require.Equal(t, places, c.places)
				require.Equal(t, cancels, c.cancels)
				require.Equal(t, first.state(0).anchor, second.state(0).anchor)
				require.Equal(t, offset, second.state(0).offset)
			}
			require.Contains(t, logs.String(), `"msg":"quoter keep"`)
			require.NotContains(t, logs.String(), `"msg":"quoter cancel"`)
			require.NotContains(t, logs.String(), `"msg":"quoter place"`)
		})
	}
}

func inventoryRoundCount(t *testing.T, logs *bytes.Buffer) int {
	t.Helper()
	count := -1
	for _, line := range bytes.Split(bytes.TrimSpace(logs.Bytes()), []byte("\n")) {
		var entry map[string]any
		require.NoError(t, json.Unmarshal(line, &entry))
		if entry["msg"] == "quoter round" {
			value, ok := entry["position_limited"].(float64)
			require.True(t, ok)
			count = int(value)
		}
	}
	require.GreaterOrEqual(t, count, 0)
	return count
}

func TestRoundLineCountsQuotesLeftOutByTheLimit(t *testing.T) {
	for _, kind := range []string{"flat", "long at limit", "short at limit", "collateral only"} {
		t.Run(kind, func(t *testing.T) {
			c := newKeeperChain(t)
			q := config.DefaultQuoterConfig()
			want := 0
			if kind == "long at limit" || kind == "short at limit" {
				snap := inventoryFilledPosition(t, c, kind == "short at limit")
				q.MaxPositionUSD = new(big.Int).Quo(new(big.Int).Mul(new(big.Int).Abs(snap.PositionBase), snap.Price.Mark), unit)
				want = q.Levels
			} else if kind == "collateral only" {
				c.fund(t, c.account, 10)
			}
			e, logs := testEngine(t, c, func(cfg *config.QuoterConfig) { cfg.MaxPositionUSD = q.MaxPositionUSD })
			for i := 0; i < 2; i++ {
				logs.Reset()
				plans := round(t, e, c)
				require.Equal(t, want, inventoryRoundCount(t, logs))
				require.Len(t, plans[0], q.Levels*2-want)
				c.ctx = c.ctx.WithBlockTime(c.ctx.BlockTime().Add(time.Second))
			}
		})
	}
}

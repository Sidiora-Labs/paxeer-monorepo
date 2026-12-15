package keeper_test

import (
	"encoding/binary"
	"fmt"
	"math/rand"
	"testing"
	"time"

	"github.com/Sidiora-Labs/Paxeer-X-Network/modules/perps/keeper"
	"github.com/Sidiora-Labs/Paxeer-X-Network/modules/perps/types"
	sdk "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/types"
	"github.com/holiman/uint256"
	"github.com/stretchr/testify/require"
)

func pullStore(ctx sdk.Context, key sdk.StoreKey) [][2]string {
	it := ctx.KVStore(key).Iterator(nil, nil)
	defer it.Close()
	var rows [][2]string
	for ; it.Valid(); it.Next() {
		rows = append(rows, [2]string{string(it.Key()), string(it.Value())})
	}
	return rows
}

func TestPullSerialEquivalence(t *testing.T) {
	env := newOrdersEnv(t)
	env.fund(t, traderA, 1000000)
	env.fund(t, traderB, 1000000)
	rng := rand.New(rand.NewSource(125))
	for trial := 0; trial < 32; trial++ {
		ctx, _ := env.ctx.CacheContext()
		r := keeper.PullRequest{MaxScan: 100, Sides: 1 + uint8(rng.Intn(3)), Scope: uint8(rng.Intn(2))}
		if trial%3 != 0 {
			r.Markets = []uint64{uint64(trial%3-1) * 2}
		}
		var expected []uint256.Int
		n := 1 + rng.Intn(40)
		cutoff := 1 + rng.Intn(n)
		for i := 1; i <= n; i++ {
			owner := traderA
			if rng.Intn(4) == 0 {
				owner = traderB
			}
			p := limitBuy(600, 59000)
			if rng.Intn(2) == 0 {
				p.MarketID = 2
				p.LimitPrice = e18(149)
			}
			if rng.Intn(2) == 0 {
				p.IsLong = false
				p.LimitPrice = e18(61000)
				if p.MarketID == 2 {
					p.LimitPrice = e18(151)
				}
			}
			if rng.Intn(2) == 0 {
				p.OrderType = uint8(types.OrderTypeStopLimit)
				p.TriggerPrice = p.LimitPrice
				if p.IsLong {
					p.TriggerPrice = e18(62000)
				} else {
					p.TriggerPrice = e18(100)
				}
			}
			binary.BigEndian.PutUint64(p.Cloid[:], uint64(i))
			p.Deadline = ordersNow + 100
			placed, err := env.k.PlaceOrder(ctx, owner, p)
			require.NoError(t, err)
			if i == cutoff {
				r.Through = placed.OrderID
			}
			if owner == traderA && i <= cutoff && (len(r.Markets) == 0 || r.Markets[0] == p.MarketID) && ((p.IsLong && r.Sides != 2) || (!p.IsLong && r.Sides != 1)) {
				expected = append(expected, placed.OrderID)
			}
		}
		serial, _ := ctx.CacheContext()
		for _, id := range expected {
			_, err := env.k.CancelOrder(serial, traderA, id)
			require.NoError(t, err)
		}
		got, err := env.k.PullOrders(ctx, traderA, r, nil)
		require.NoError(t, err)
		require.Len(t, got.Events, len(expected))
		for i, id := range expected {
			require.Equal(t, id.ToBig(), got.Events[i].Args[0])
		}
		require.Equal(t, pullStore(serial, env.perpsKey), pullStore(ctx, env.perpsKey))
		for _, check := range []sdk.Invariant{keeper.BookInvariant(env.k), keeper.OrdersInvariant(env.k), keeper.IndexesInvariant(env.k), keeper.CountersInvariant(env.k), keeper.OpenInterestInvariant(env.k)} {
			msg, broken := check(ctx)
			require.False(t, broken, msg)
		}
		again, err := env.k.PullOrders(ctx, traderA, r, nil)
		require.NoError(t, err)
		require.Empty(t, again.Events)
	}
}

func TestPullBounds(t *testing.T) {
	env := newOrdersEnv(t)
	env.fund(t, traderA, 10000000)
	for _, n := range []int{0, 1, 120, 136, 200, 201, 1000, 1001} {
		t.Run(fmt.Sprint(n), func(t *testing.T) {
			e := env
			e.ctx, _ = env.ctx.CacheContext()
			if n > 1000 {
				e.updateParams(t, func(p *types.Params) { p.MaxOpenOrdersPerAccount = 1001 })
			}
			for i := 0; i < n; i++ {
				p := limitBuy(600, 60000)
				p.Deadline = ordersNow + 60
				binary.BigEndian.PutUint64(p.Cloid[:], uint64(i+1))
				_, err := e.k.PlaceOrder(e.ctx, traderA, p)
				require.NoError(t, err)
			}
			before, err := e.k.AccountMargin(e.ctx, traderA)
			require.NoError(t, err)
			require.Equal(t, sdk.NewIntWithDecimal(int64(n)*30, 18), before.InitialMargin)
			r := keeper.PullRequest{MaxScan: 200, Sides: 3}
			if n > 200 {
				r.Sides = 2
				_, err = e.k.PullOrders(e.ctx, traderA, r, nil)
				require.ErrorIs(t, err, keeper.ErrBatchLimit)
				r.Sides = 3
				r.MaxScan = 1000
			}
			if n == 1001 {
				_, err = e.k.PullOrders(e.ctx, traderA, r, nil)
				require.ErrorIs(t, err, keeper.ErrBatchLimit)
				r.Page = true
				r.Through = *uint256.NewInt(1001)
			}
			start := time.Now()
			got, err := e.k.PullOrders(e.ctx, traderA, r, nil)
			elapsed := time.Since(start)
			require.NoError(t, err)
			require.Len(t, got.Events, min(n, 1000))
			require.Equal(t, n == 1001, got.More)
			t.Logf("n=%d scan=%d removed=%d elapsed_us=%d", n, r.MaxScan, len(got.Events), elapsed.Microseconds())
			if got.More {
				r.After = got.Last
				got, err = e.k.PullOrders(e.ctx, traderA, r, nil)
				require.NoError(t, err)
				require.Len(t, got.Events, 1)
				require.False(t, got.More)
				got, err = e.k.PullOrders(e.ctx, traderA, r, nil)
				require.NoError(t, err)
				require.Equal(t, r.After, got.Last)
				require.Empty(t, got.Events)
			}
			require.Zero(t, e.account(t, traderA).OpenOrderCount)
			after, err := e.k.AccountMargin(e.ctx, traderA)
			require.NoError(t, err)
			before.InitialMargin = sdk.ZeroInt()
			require.Equal(t, before, after)
		})
	}
}

func TestPullRollbackAndCursor(t *testing.T) {
	e := newOrdersEnv(t)
	e.fund(t, traderA, 10000)
	p := limitBuy(600, 60000)
	p.Cloid = cloidC
	_, err := e.k.PlaceOrder(e.ctx, traderA, p)
	require.NoError(t, err)
	p.Cloid = [16]byte{}
	_, err = e.k.PlaceOrder(e.ctx, traderA, p)
	require.NoError(t, err)
	r := keeper.PullRequest{Sides: 3, MaxScan: 2}
	snapshot := pullStore(e.ctx, e.perpsKey)
	_, err = e.k.PullOrders(e.ctx, traderA, r, func(keeper.PullResult) error { return fmt.Errorf("log failure") })
	require.Error(t, err)
	require.Equal(t, snapshot, pullStore(e.ctx, e.perpsKey))
	bad, _ := e.ctx.CacheContext()
	bad.KVStore(e.perpsKey).Delete(types.OrderKey(*uint256.NewInt(2)))
	snapshot = pullStore(bad, e.perpsKey)
	_, err = e.k.PullOrders(bad, traderA, r, nil)
	require.Error(t, err)
	require.Equal(t, snapshot, pullStore(bad, e.perpsKey))
	r.Page = true
	r.Through = *uint256.NewInt(2)
	r.MaxScan = 1
	got, err := e.k.PullOrders(e.ctx, traderA, r, nil)
	require.NoError(t, err)
	require.True(t, got.More)
	p.Cloid = cloidC
	_, err = e.k.PlaceOrder(e.ctx, traderA, p)
	require.NoError(t, err)
	r.After = got.Last
	m, err := e.k.GetMarket(e.ctx, 0)
	require.NoError(t, err)
	m.Enabled = false
	require.NoError(t, e.k.SetMarket(e.ctx, e.k.Authority(), m))
	require.NoError(t, e.k.SetPaused(e.ctx, e.k.Authority(), true))
	e.ctx = e.ctx.WithBlockTime(e.ctx.BlockTime().Add(time.Hour))
	got, err = e.k.PullOrders(e.ctx, traderA, r, nil)
	require.NoError(t, err)
	require.False(t, got.More)
	require.Len(t, got.Events, 1)
	require.Equal(t, types.OrderStatusResting, e.order(t, 3).Status)
}

func TestPullProtectionAndResequencing(t *testing.T) {
	e := newTriggerEnv(t)
	e.price(t, 60000)
	m, err := e.k.GetMarket(e.ctx, 0)
	require.NoError(t, err)
	stop := e.seedOrder(t, types.Order{Account: traderA, MarketID: 0, IsLong: true, Type: types.OrderTypeStopLimit, Status: types.OrderStatusUntriggered, TriggerPrice: e18(61000), LimitPrice: e18(60100), SizeBase: lots(1000)})
	e = e.at(11)
	_, _, err = e.k.EvaluateTriggers(e.ctx, m, e.price(t, 61000), 256)
	require.NoError(t, err)
	fired := e.order(t, stop.ID)
	require.Equal(t, types.OrderStatusResting, fired.Status)
	require.Greater(t, fired.Sequence, stop.Sequence)
	pos := e.seedPosition(t, traderA, true, lots(10000), e18(61000))
	e.seedPosition(t, traderB, false, lots(10000), e18(61000))
	_, err = e.k.SetPositionTpSl(e.ctx, traderA, pos.ID, e18(66000), e18(57000))
	require.NoError(t, err)
	pair, err := e.k.GetAttachedTpSl(e.ctx, pos.ID)
	require.NoError(t, err)
	require.True(t, pair.TakeProfitOrderID.Lt(&pair.StopLossOrderID))
	r := keeper.PullRequest{Sides: 3, Scope: 1, MaxScan: 3}
	got, err := e.k.PullOrders(e.ctx, traderA, r, nil)
	require.NoError(t, err)
	require.Len(t, got.Events, 1)
	require.Equal(t, types.OrderStatusCancelled, e.order(t, stop.ID).Status)
	require.Equal(t, uint64(2), e.account(t, traderA).OpenOrderCount)
	before, err := e.k.AccountMargin(e.ctx, traderA)
	require.NoError(t, err)
	require.True(t, before.InitialMargin.IsPositive())
	r.Scope = 0
	r.Through = pair.TakeProfitOrderID
	got, err = e.k.PullOrders(e.ctx, traderA, r, nil)
	require.NoError(t, err)
	require.Len(t, got.Events, 1)
	left, err := e.k.GetAttachedTpSl(e.ctx, pos.ID)
	require.NoError(t, err)
	require.True(t, left.TakeProfitOrderID.IsZero())
	require.Equal(t, pair.StopLossOrderID, left.StopLossOrderID)
	r.Through.Clear()
	got, err = e.k.PullOrders(e.ctx, traderA, r, nil)
	require.NoError(t, err)
	require.Len(t, got.Events, 1)
	require.Zero(t, e.account(t, traderA).OpenOrderCount)
	require.Zero(t, e.triggerEntries(t))
	after, err := e.k.AccountMargin(e.ctx, traderA)
	require.NoError(t, err)
	require.Equal(t, before, after)
	stored, err := e.k.GetPosition(e.ctx, pos.ID)
	require.NoError(t, err)
	require.Equal(t, pos, stored)
}

func TestPullFillRace(t *testing.T) {
	for _, size := range []int64{0, 600, 1200} {
		t.Run(fmt.Sprint(size), func(t *testing.T) {
			e := newTriggerEnv(t)
			e.price(t, 60000)
			offer := limitBuy(1200, 60000)
			offer.IsLong = false
			placed, err := e.k.PlaceOrder(e.ctx, traderA, offer)
			require.NoError(t, err)
			take := limitBuy(size, 60000)
			take.TimeInForce = uint8(types.TimeInForceIOC)
			if size != 0 {
				_, err = e.k.PlaceOrder(e.ctx, traderB, take)
				require.NoError(t, err)
			}
			old := e.order(t, placed.OrderID)
			before := e.account(t, traderA)
			state, err := e.k.GetMarketState(e.ctx, 0)
			require.NoError(t, err)
			margin, err := e.k.AccountMargin(e.ctx, traderA)
			require.NoError(t, err)
			got, err := e.k.PullOrders(e.ctx, traderA, keeper.PullRequest{MaxScan: 1, Sides: 3}, nil)
			require.NoError(t, err)
			if size == 1200 {
				require.Empty(t, got.Events)
				require.Equal(t, types.OrderStatusFilled, old.Status)
			} else {
				require.Len(t, got.Events, 1)
				old.Status = types.OrderStatusCancelled
			}
			require.Equal(t, old, e.order(t, placed.OrderID))
			before.OpenOrderCount = 0
			require.Equal(t, before, e.account(t, traderA))
			current, err := e.k.GetMarketState(e.ctx, 0)
			require.NoError(t, err)
			require.Equal(t, state, current)
			after, err := e.k.AccountMargin(e.ctx, traderA)
			require.NoError(t, err)
			require.Equal(t, margin.Equity, after.Equity)
			require.Equal(t, sdk.NewIntWithDecimal(size/20, 18), after.InitialMargin)
			if size == 0 {
				take.SizeUsd = e18(600)
				_, err = e.k.PlaceOrder(e.ctx, traderB, take)
				require.ErrorIs(t, err, types.ErrNoLiquidity)
			}
		})
	}
}

package keeper_test

import (
	"crypto/sha256"
	"encoding/binary"
	"errors"
	"math"
	"math/big"
	"math/rand"
	"testing"
	"time"

	evmkeeper "github.com/Sidiora-Labs/Paxeer-X-Network/modules/evm/keeper"
	evmtypes "github.com/Sidiora-Labs/Paxeer-X-Network/modules/evm/types"
	"github.com/Sidiora-Labs/Paxeer-X-Network/modules/perps/keeper"
	"github.com/Sidiora-Labs/Paxeer-X-Network/modules/perps/types"
	pricefeedtestutil "github.com/Sidiora-Labs/Paxeer-X-Network/modules/pricefeed/testutil"
	sdk "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/types"
	"github.com/ethereum/go-ethereum/common"
	"github.com/holiman/uint256"
	"github.com/stretchr/testify/require"
)

func leaseEnv(t *testing.T) ordersEnv {
	e := newOrdersEnv(t)
	e.fund(t, traderA, 1000000)
	e.fund(t, traderB, 1000000)
	require.NoError(t, e.k.MigrateQuotes(e.ctx))
	require.NoError(t, e.k.BeginQuotes(e.ctx))
	return e
}

func arm(t *testing.T, e ordersEnv, a common.Address) {
	l, err := e.k.SetQuoteLease(e.ctx, a, 0, 0, 10, 12, ordersNow+5)
	require.NoError(t, err)
	require.EqualValues(t, 1, l.Epoch)
}

func passive(i int) keeper.OrderParams {
	p := limitBuy(600, 60000)
	p.TimeInForce = 3
	p.Deadline = ordersNow + 30
	binary.BigEndian.PutUint64(p.Cloid[:], uint64(i))
	return p
}

func leasePlace(t *testing.T, e ordersEnv, a common.Address, i int) uint256.Int {
	r, err := e.k.PlaceLeasedOrder(e.ctx, a, passive(i), 1)
	require.NoError(t, err)
	require.Len(t, r.Events, 3)
	require.Equal(t, "QuoteTagged", r.Events[2].Name)
	return r.OrderID
}

func leaseReceipt(t *testing.T, k *keeper.Keeper, c sdk.Context) *evmtypes.Receipt {
	h := evmkeeper.SyntheticReceiptHash(evmkeeper.SyntheticReceiptPerps, c.BlockHeight())
	r, err := keeper.QuoteTestEVM(k, nil).GetTransientReceipt(c, h, math.MaxUint32-2)
	require.NoError(t, err)
	return r
}

func TestQuoteLeaseClocks(t *testing.T) {
	for _, tc := range []struct {
		name    string
		h       int64
		seconds int64
		reason  byte
	}{
		{"same_second", 12, 0, 1}, {"equal_time", 11, 5, 2}, {"halt_jump", 11, 86400, 2}, {"tie", 12, 5, 1},
	} {
		t.Run(tc.name, func(t *testing.T) {
			e := leaseEnv(t)
			arm(t, e, traderA)
			id := leasePlace(t, e, traderA, 1)
			if tc.h == 12 {
				e.ctx = e.ctx.WithBlockHeight(11)
				require.NoError(t, e.k.BeginQuotes(e.ctx))
				_, ok, err := e.k.BestBid(e.ctx, 0)
				require.NoError(t, err)
				require.True(t, ok)
			}
			e.ctx = e.ctx.WithBlockHeight(tc.h).WithBlockTime(e.ctx.BlockTime().Add(time.Second * time.Duration(tc.seconds)))
			_, _, err := e.k.BestBid(e.ctx, 0)
			require.Error(t, err, "missed begin")
			discarded, _ := e.ctx.CacheContext()
			require.NoError(t, e.k.BeginQuotes(discarded))
			require.Equal(t, types.OrderStatusResting, e.order(t, 1).Status)
			require.NoError(t, e.k.BeginQuotes(e.ctx))
			require.NoError(t, e.k.BeginQuotes(e.ctx))
			require.Equal(t, types.OrderStatusExpired, e.order(t, 1).Status)
			r := leaseReceipt(t, e.k, e.ctx)
			require.Len(t, r.Logs, 3)
			require.Equal(t, tc.reason, r.Logs[2].Data[31])
			require.EqualValues(t, 2, r.Logs[0].Data[31])
			_, err = e.k.SetQuoteLease(e.ctx, traderA, 1, 12, 11, 20, ordersNow+uint64(tc.seconds)+6)
			require.ErrorIs(t, err, keeper.ErrLeaseInactive)
			epoch, err := e.k.GetQuoteEpoch(e.ctx, id)
			require.NoError(t, err)
			require.Zero(t, epoch)
			require.NoError(t, e.k.BeginQuotes(e.ctx.WithBlockHeight(tc.h+1)))
		})
	}
}

func TestQuoteLeaseTransition(t *testing.T) {
	e := leaseEnv(t)
	k, c := e.k, e.ctx
	for _, v := range [][3]uint64{{7, 17, ordersNow + 5}, {11, 18, ordersNow + 5}, {8, 19, ordersNow + 5}, {10, 10, ordersNow + 5}, {10, 11, ordersNow}, {10, 11, ordersNow + 7}, {math.MaxUint64, 11, ordersNow + 1}} {
		_, err := k.SetQuoteLease(c, traderA, 0, 0, v[0], v[1], v[2])
		require.Error(t, err)
	}
	arm(t, e, traderA)
	id := leasePlace(t, e, traderA, 1)
	before := e.order(t, 1)
	for _, v := range [][3]uint64{{11, 13, ordersNow + 6}, {12, 12, ordersNow + 6}, {12, 15, ordersNow + 4}} {
		_, err := k.SetQuoteLease(c, traderA, 1, v[0], 10, v[1], v[2])
		require.ErrorIs(t, err, keeper.ErrLeaseInactive)
	}
	l, err := k.SetQuoteLease(c, traderA, 1, 12, 8, 18, ordersNow+6)
	require.NoError(t, err)
	require.EqualValues(t, 1, l.Epoch)
	require.Equal(t, before, e.order(t, 1))
	for _, change := range []func(*keeper.OrderParams){
		func(p *keeper.OrderParams) { p.Cloid = [16]byte{} }, func(p *keeper.OrderParams) { p.TimeInForce = 0 },
		func(p *keeper.OrderParams) { p.OrderType = 1 }, func(p *keeper.OrderParams) { p.Deadline = ordersNow },
		func(p *keeper.OrderParams) { p.TriggerPrice = e18(1) }, func(p *keeper.OrderParams) { p.AcceptablePrice = e18(1) },
		func(p *keeper.OrderParams) { p.TakeProfitPrice = e18(1) }, func(p *keeper.OrderParams) { p.StopLossPrice = e18(1) },
	} {
		p := passive(2)
		change(&p)
		_, err = k.PlaceLeasedOrder(c, traderA, p, 1)
		require.Error(t, err)
	}
	_, err = k.PlaceLeasedOrder(c, traderB, passive(1), 1)
	require.ErrorIs(t, err, keeper.ErrLeaseInactive)
	_, err = k.PlaceLeasedOrder(c, traderA, passive(1), 1)
	require.ErrorIs(t, err, types.ErrDuplicateCloid)
	_, err = k.CancelOrder(c, traderB, id)
	require.Error(t, err)
	require.NoError(t, k.SetPaused(c, k.Authority(), true))
	_, err = k.SetQuoteLease(c, traderA, 1, 18, 10, 19, ordersNow+6)
	require.ErrorIs(t, err, types.ErrPaused)
	_, err = k.PlaceLeasedOrder(c, traderA, passive(2), 1)
	require.ErrorIs(t, err, types.ErrPaused)
	events, err := k.RevokeQuoteLease(c, traderA, 1)
	require.NoError(t, err)
	require.Len(t, events, 2)
	require.Equal(t, types.EventOrderCancelled, events[0].Name)
	require.Equal(t, uint8(3), events[1].Args[2])
	events, err = k.RevokeQuoteLease(c, traderA, 1)
	require.NoError(t, err)
	require.Empty(t, events)
	require.NoError(t, k.SetPaused(c, k.Authority(), false))
	l, err = k.SetQuoteLease(c, traderA, 1, 0, 10, 20, ordersNow+6)
	require.NoError(t, err)
	require.EqualValues(t, 2, l.Epoch)
	_, err = k.PlaceLeasedOrder(c, traderA, passive(1), 1)
	require.ErrorIs(t, err, keeper.ErrLeaseInactive)
	_, err = k.RevokeQuoteLease(c, traderA, 1)
	require.ErrorIs(t, err, keeper.ErrLeaseInactive)
}

func leaseRows(c sdk.Context, key sdk.StoreKey) map[string]string {
	it := c.KVStore(key).Iterator(nil, nil)
	defer it.Close()
	rows := map[string]string{}
	for ; it.Valid(); it.Next() {
		rows[string(it.Key())] = string(it.Value())
	}
	return rows
}

// The only different order field specified for expiration is the terminal
// enum. Preserve it in the comparison by applying that enum to the serial
// cancellation oracle after verifying Cancelled. Retire the now empty lease.
func TestQuoteLeaseSerialCancellationProperty(t *testing.T) {
	base := leaseEnv(t)
	rng := rand.New(rand.NewSource(125))
	for trial := 0; trial < 24; trial++ {
		e := base
		e.ctx, _ = base.ctx.CacheContext()
		arm(t, e, traderA)
		_, err := e.k.PlaceOrder(e.ctx, traderA, passive(99))
		require.NoError(t, err)
		_, err = e.k.PlaceOrder(e.ctx, traderB, passive(99))
		require.NoError(t, err)
		n := rng.Intn(16) + 1
		var ids []uint256.Int
		for i := 1; i <= n; i++ {
			p := passive(i)
			p.LimitPrice = e18(59000 + int64(rng.Intn(999)))
			if rng.Intn(2) == 1 {
				p.IsLong = false
				p.LimitPrice = e18(61000 + int64(i))
			}
			r, err := e.k.PlaceLeasedOrder(e.ctx, traderA, p, 1)
			require.NoError(t, err)
			if rng.Intn(4) == 0 {
				_, err = e.k.CancelOrder(e.ctx, traderA, r.OrderID)
				require.NoError(t, err)
			} else {
				ids = append(ids, r.OrderID)
			}
		}
		e.ctx = e.ctx.WithBlockHeight(11)
		require.NoError(t, e.k.BeginQuotes(e.ctx))
		serial, _ := e.ctx.CacheContext()
		for _, id := range ids {
			_, err = e.k.CancelOrder(serial, traderA, id)
			require.NoError(t, err)
			o, err := e.k.GetOrder(serial, id)
			require.NoError(t, err)
			require.Equal(t, types.OrderStatusCancelled, o.Status)
			o.Status = types.OrderStatusExpired
			serial.KVStore(e.perpsKey).Set(types.OrderKey(id), o.Marshal())
		}
		_, err = e.k.RevokeQuoteLease(serial, traderA, 1)
		require.NoError(t, err)
		serial = serial.WithBlockHeight(12)
		require.NoError(t, e.k.BeginQuotes(serial))
		due := e.ctx.WithBlockHeight(12)
		require.NoError(t, e.k.BeginQuotes(due))
		require.Equal(t, leaseRows(serial, e.perpsKey), leaseRows(due, e.perpsKey))
	}
}

func TestQuoteLeaseGenesis(t *testing.T) {
	e := leaseEnv(t)
	arm(t, e, traderA)
	leasePlace(t, e, traderA, 1)
	gs := e.k.ExportGenesis(e.ctx)
	require.NoError(t, keeper.ValidateGenesis(*gs))
	require.True(t, gs.PullV2)
	require.NotNil(t, gs.Quotes)
	partial := *gs
	partial.PullV2 = false
	require.Error(t, keeper.ValidateGenesis(partial))
	partial = *gs
	partial.Quotes = nil
	require.Error(t, keeper.ValidateGenesis(partial))
	msg, _ := keeper.DeterminismInvariant(e.k)(e.ctx)
	require.NotContains(t, msg, "key 1b under no store prefix")
	c := pricefeedtestutil.WithPriceFeedStore(e.ctx, e.perpsKey)
	e.k.InitGenesis(c, *gs)
	require.Equal(t, gs, e.k.ExportGenesis(c))
	require.NoError(t, e.k.BeginQuotes(c.WithBlockHeight(11)))
	require.NoError(t, e.k.BeginQuotes(c.WithBlockHeight(12)))
	l, err := e.k.GetQuoteLease(c, traderA)
	require.NoError(t, err)
	require.Equal(t, keeper.QuoteLease{Epoch: 1}, l)
	gs.Quotes.LastHeight = 0
	require.Error(t, keeper.ValidateGenesis(*gs))
	gs.Quotes.LastHeight = 10
	gs.Quotes.Accounts[0].Owner = traderB
	require.Error(t, keeper.ValidateGenesis(*gs))
}

func TestQuoteLeaseReuseAfterExpiry(t *testing.T) {
	e := leaseEnv(t)
	arm(t, e, traderA)
	old := leasePlace(t, e, traderA, 1)
	c := e.ctx.WithBlockHeight(11).WithBlockTime(e.ctx.BlockTime().Add(5 * time.Second))
	require.NoError(t, e.k.BeginQuotes(c))
	l, err := e.k.SetQuoteLease(c, traderA, 1, 0, 11, 21, ordersNow+10)
	require.NoError(t, err)
	r, err := e.k.PlaceLeasedOrder(c, traderA, passive(1), l.Epoch)
	require.NoError(t, err)
	require.NotEqual(t, old, r.OrderID)
	require.NoError(t, e.k.BeginQuotes(c))
	epoch, err := e.k.GetQuoteEpoch(c, r.OrderID)
	require.NoError(t, err)
	require.EqualValues(t, 2, epoch)
	require.Len(t, leaseReceipt(t, e.k, c).Logs, 3)
}

func TestQuoteLeaseAllDue(t *testing.T) {
	e := leaseEnv(t)
	k := e.k
	for i := 1; i <= 64; i++ {
		a := common.Address{19: byte(i)}
		e.fund(t, a, 1_000_000)
		arm(t, e, a)
		for j := 1; j <= 4; j++ {
			leasePlace(t, e, a, j)
		}
	}
	_, err := k.SetQuoteLease(e.ctx, traderA, 0, 0, 10, 12, ordersNow+5)
	require.ErrorIs(t, err, keeper.ErrCapacity)
	_, err = k.PlaceLeasedOrder(e.ctx, common.Address{19: 1}, passive(5), 1)
	require.ErrorIs(t, err, keeper.ErrCapacity)
	e.ctx = e.ctx.WithBlockHeight(11)
	require.NoError(t, k.BeginQuotes(e.ctx))
	original := leaseRows(e.ctx, e.perpsKey)
	var root []byte
	var reference map[string]string
	// Measure receipt construction separately on a discarded branch.
	records := []types.EventRecord{{Name: "QuoteExpiryPass", Args: []any{uint64(12), uint32(320)}}}
	for i := 1; i <= 64; i++ {
		a := common.Address{19: byte(i)}
		for j := 1; j <= 4; j++ {
			records = append(records, types.EventRecord{Name: types.EventOrderExpired, Args: []any{big.NewInt(int64((i-1)*4 + j)), a, big.NewInt(0)}})
		}
		records = append(records, types.EventRecord{Name: "QuoteLeaseEnded", Args: []any{a, uint64(1), uint8(1), uint16(4)}})
	}
	receiptOnly, _ := e.ctx.WithBlockHeight(12).CacheContext()
	receiptStart := time.Now()
	require.NoError(t, k.WriteEndBlockReceipt(receiptOnly, records))
	t.Logf("receipt-only duration=%s", time.Since(receiptStart))
	wantReceipt := leaseReceipt(t, k, receiptOnly)
	for trial := 0; trial < 5; trial++ {
		c, _ := e.ctx.WithBlockHeight(12).CacheContext()
		c = c.WithGasMeter(sdk.NewInfiniteGasMeter(1, 1))
		start := time.Now()
		err = k.BeginQuotes(c)
		elapsed := time.Since(start)
		require.NoError(t, err)
		gas := c.GasMeter().GasConsumed()
		r := leaseReceipt(t, k, c)
		require.Len(t, r.Logs, 321)
		require.Equal(t, wantReceipt, r)
		for i, log := range r.Logs {
			require.EqualValues(t, i, log.Index)
		}
		raw, err := r.Marshal()
		require.NoError(t, err)
		sum := sha256.Sum256(raw)
		if trial == 0 {
			root = sum[:]
		}
		require.Equal(t, root, sum[:])
		state := leaseRows(c, e.perpsKey)
		if trial == 0 {
			reference = state
		} else {
			require.Equal(t, reference, state)
		}
		dirty, size := 0, 0
		for key, value := range original {
			if v, ok := state[key]; !ok || v != value {
				dirty++
				size += len(key) + len(v)
			}
		}
		for key, value := range state {
			if _, ok := original[key]; !ok {
				dirty++
				size += len(key) + len(value)
			}
		}
		t.Logf("all due duration=%s SDKgas=%d receipt=%dB dirty=%d key+newValue=%dB receiptSHA256=%x", elapsed, gas, len(raw), dirty, size, root)
		n, m, err := k.QuoteCounts(c)
		require.NoError(t, err)
		require.Zero(t, n)
		require.Zero(t, m)
		taker := limitBuy(600, 60000)
		taker.IsLong = false
		taker.TimeInForce = 1
		_, err = k.PlaceOrder(c, traderB, taker)
		require.ErrorIs(t, err, types.ErrNoLiquidity)
		for i := 1; i <= 64; i++ {
			margin, err := k.AccountMargin(c, common.Address{19: byte(i)})
			require.NoError(t, err)
			require.True(t, margin.InitialMargin.IsZero())
			require.Zero(t, margin.Positions)
		}
		_, err = k.SetQuoteLease(c, traderA, 0, 0, 12, 20, ordersNow+5)
		require.NoError(t, err)
		_, err = k.PlaceLeasedOrder(c, traderA, passive(1), 1)
		require.NoError(t, err)
	}
}

func TestQuoteLeaseAccountCap(t *testing.T) {
	e := leaseEnv(t)
	arm(t, e, traderA)
	for i := 1; i <= 200; i++ {
		leasePlace(t, e, traderA, i)
	}
	_, err := e.k.PlaceLeasedOrder(e.ctx, traderA, passive(201), 1)
	require.ErrorIs(t, err, keeper.ErrCapacity)
	start := time.Now()
	events, err := e.k.RevokeQuoteLease(e.ctx, traderA, 1)
	require.NoError(t, err)
	require.Len(t, events, 201)
	t.Logf("revoke 200 duration=%s", time.Since(start))
}

func TestQuoteLeasePartialAndFull(t *testing.T) {
	e := leaseEnv(t)
	k := e.k
	arm(t, e, traderA)
	first := leasePlace(t, e, traderA, 1)
	second := leasePlace(t, e, traderA, 2)
	take := limitBuy(900, 60000)
	take.IsLong = false
	take.TimeInForce = 1
	r, err := k.PlaceOrder(e.ctx, traderB, take)
	require.NoError(t, err)
	require.Len(t, r.Fills, 2)
	epoch, err := k.GetQuoteEpoch(e.ctx, first)
	require.NoError(t, err)
	require.Zero(t, epoch)
	epoch, err = k.GetQuoteEpoch(e.ctx, second)
	require.NoError(t, err)
	require.EqualValues(t, 1, epoch)
	partial := e.order(t, 2)
	require.False(t, partial.FilledBase.IsZero())
	before, err := k.AccountMargin(e.ctx, traderA)
	require.NoError(t, err)
	require.NoError(t, k.SetPaused(e.ctx, k.Authority(), true))
	market, err := k.GetMarket(e.ctx, 0)
	require.NoError(t, err)
	market.Enabled = false
	require.NoError(t, k.SetMarket(e.ctx, k.Authority(), market))
	e.ctx = e.ctx.WithBlockHeight(11).WithBlockTime(e.ctx.BlockTime().Add(time.Hour))
	require.NoError(t, k.BeginQuotes(e.ctx))
	require.Equal(t, types.OrderStatusFilled, e.order(t, 1).Status)
	partial.Status = types.OrderStatusExpired
	require.Equal(t, partial, e.order(t, 2))
	after, err := k.AccountMargin(e.ctx, traderA)
	require.NoError(t, err)
	require.Equal(t, before.Equity, after.Equity)
	require.Equal(t, before.MaintenanceMargin, after.MaintenanceMargin)
	require.True(t, after.InitialMargin.LT(before.InitialMargin))
	require.EqualValues(t, 1, after.Positions)
}

func TestQuoteLeaseDeadlineAndSTP(t *testing.T) {
	e := leaseEnv(t)
	k := e.k
	arm(t, e, traderA)
	stale := passive(1)
	stale.Deadline = ordersNow + 1
	_, err := k.PlaceLeasedOrder(e.ctx, traderA, stale, 1)
	require.NoError(t, err)
	p := passive(2)
	p.LimitPrice = e18(59000)
	_, err = k.PlaceLeasedOrder(e.ctx, traderA, p, 1)
	require.NoError(t, err)
	e.ctx = e.ctx.WithBlockHeight(11).WithBlockTime(e.ctx.BlockTime().Add(2 * time.Second))
	require.NoError(t, k.BeginQuotes(e.ctx))
	bid, ok, err := k.BestBid(e.ctx, 0)
	require.NoError(t, err)
	require.True(t, ok)
	require.Equal(t, e18(59000), bid)
	sell := limitBuy(600, 59000)
	sell.IsLong = false
	_, err = k.PlaceOrder(e.ctx, traderA, sell)
	require.NoError(t, err)
	require.Equal(t, types.OrderStatusCancelled, e.order(t, 2).Status)
	require.NoError(t, k.BeginQuotes(e.ctx.WithBlockHeight(12)))
	require.Equal(t, types.OrderStatusExpired, e.order(t, 1).Status)
}

type brokenReceipt struct{ types.EVMKeeper }

func (b brokenReceipt) SetTransientReceipt(sdk.Context, common.Hash, *evmtypes.Receipt) error {
	return errors.New("test write refused")
}

func TestQuoteLeaseReceiptAtomicity(t *testing.T) {
	e := leaseEnv(t)
	k := e.k
	arm(t, e, traderA)
	leasePlace(t, e, traderA, 1)
	c := e.ctx.WithBlockHeight(11).WithBlockTime(e.ctx.BlockTime().Add(5 * time.Second))
	untouched := leaseRows(c, e.perpsKey)
	evm := keeper.QuoteTestEVM(k, nil)
	keeper.QuoteTestEVM(k, brokenReceipt{evm})
	require.ErrorContains(t, k.BeginQuotes(c), "test write refused")
	require.Equal(t, untouched, leaseRows(c, e.perpsKey))
	keeper.QuoteTestEVM(k, evm)
	broken, _ := c.CacheContext()
	broken.KVStore(e.perpsKey).Delete(append([]byte{0x36}, common.BigToHash(big.NewInt(1)).Bytes()...))
	require.Error(t, k.BeginQuotes(broken))
	require.NoError(t, k.BeginQuotes(c))
	prefix := leaseReceipt(t, k, c)
	require.NoError(t, k.WriteEndBlockReceipt(c, nil))
	require.Equal(t, prefix, leaseReceipt(t, k, c))
	keeper.QuoteTestEVM(k, brokenReceipt{evm})
	require.Error(t, k.WriteEndBlockReceipt(c, evmlogsRecords()))
	require.Equal(t, prefix, leaseReceipt(t, k, c))
	keeper.QuoteTestEVM(k, evm)
	require.NoError(t, k.WriteEndBlockReceipt(c, evmlogsRecords()))
	require.Equal(t, prefix.Logs, leaseReceipt(t, k, c).Logs[:3])
}

func TestQuoteLeaseTriggeredWalk(t *testing.T) {
	e := newTriggerEnv(t)
	e.price(t, 60000)
	require.NoError(t, e.k.MigrateQuotes(e.ctx))
	require.NoError(t, e.k.BeginQuotes(e.ctx))
	_, err := e.k.SetQuoteLease(e.ctx, traderB, 0, 0, 10, 11, ordersNow+5)
	require.NoError(t, err)
	q := passive(1)
	q.LimitPrice = e18(58990)
	r, err := e.k.PlaceLeasedOrder(e.ctx, traderB, q, 1)
	require.NoError(t, err)
	worse := e.seedBid(t, traderC, e18(58980), lots(1000))
	e.seedOrder(t, types.Order{Account: traderA, MarketID: 0, Type: types.OrderTypeStopMarket, TimeInForce: types.TimeInForceGTC, Status: types.OrderStatusUntriggered, TriggerPrice: e18(59000), SizeBase: lots(1000)})
	e = e.at(11)
	require.NoError(t, e.k.BeginQuotes(e.ctx))
	market, err := e.k.GetMarket(e.ctx, 0)
	require.NoError(t, err)
	n, events, err := e.k.EvaluateTriggers(e.ctx, market, e.price(t, 58990), 256)
	require.NoError(t, err)
	require.EqualValues(t, 1, n)
	require.Len(t, eventsNamed(events, types.EventFill), 1)
	require.Equal(t, types.OrderStatusExpired, e.order(t, r.OrderID).Status)
	require.Equal(t, types.OrderStatusFilled, e.order(t, worse.ID).Status)
}

func expireForcedBid(t *testing.T, k *keeper.Keeper, c sdk.Context, a common.Address) (sdk.Context, uint256.Int) {
	c = c.WithBlockHeight(10)
	require.NoError(t, k.MigrateQuotes(c))
	require.NoError(t, k.BeginQuotes(c))
	now := uint64(c.BlockTime().Unix())
	_, err := k.SetQuoteLease(c, a, 0, 0, 10, 11, now+5)
	require.NoError(t, err)
	q := passive(1)
	q.Deadline = now + 30
	r, err := k.PlaceLeasedOrder(c, a, q, 1)
	require.NoError(t, err)
	c = c.WithBlockHeight(11)
	require.NoError(t, k.BeginQuotes(c))
	return c, r.OrderID
}

func TestQuoteLeaseForcedWalk(t *testing.T) {
	mark := usdAmount(60000)
	e := newLiquidationEnv(t, mark)
	holder := e.address(1)
	position := e.pair(7, holder, 29000000, baseAmount(100000), mark)
	e.account(e.address(4), 1000000000)
	c, id := expireForcedBid(t, e.k, e.ctx, e.address(4))
	e.ctx = c
	e.maker(2, mark, baseAmount(200000))
	events, err := e.k.Liquidate(c, e.address(3), position)
	require.NoError(t, err)
	require.Len(t, eventsNamed(events, types.EventFill), 1)
	o, err := e.k.GetOrder(c, id)
	require.NoError(t, err)
	require.Equal(t, types.OrderStatusExpired, o.Status)
	require.True(t, o.FilledBase.IsZero())

	ins := newInsuranceEnv(t, mark)
	holder = ins.address(1)
	ins.pair(7, holder, true, 18000000, insuranceBase(100000), mark)
	_, err = ins.k.Backstop(ins.ctx, holder)
	require.NoError(t, err)
	ins.account(ins.address(4), 1000000000, uint256.Int{})
	c, id = expireForcedBid(t, ins.k, ins.ctx, ins.address(4))
	ins.ctx = c
	// A flat exit still owes the taker fee. Use a profitable close so
	// the empty insurance fixture needs no draw.
	ins.setMark(insuranceUsd(61000))
	ins.bid(2, insuranceUsd(61000), insuranceBase(200000))
	result, err := ins.k.CloseBackstopPositions(c)
	require.NoError(t, err)
	require.Empty(t, result.Failures)
	require.Len(t, eventsNamed(result.Events, types.EventFill), 1)
	o, err = ins.k.GetOrder(c, id)
	require.NoError(t, err)
	require.Equal(t, types.OrderStatusExpired, o.Status)
	require.True(t, o.FilledBase.IsZero())
}

func TestQuoteLeaseOverflowAndSilence(t *testing.T) {
	base := leaseEnv(t)
	for _, stage := range []string{"signed only", "included", "nonce gap", "before renewal"} {
		t.Run(stage, func(t *testing.T) {
			e := base
			e.ctx, _ = base.ctx.CacheContext()
			if stage != "signed only" {
				arm(t, e, traderA)
				leasePlace(t, e, traderA, 1)
			}
			// A signed or nonce-blocked message never reaches the keeper.
			for h := int64(11); h <= 13; h++ {
				e.ctx = e.ctx.WithBlockHeight(h)
				require.NoError(t, e.k.BeginQuotes(e.ctx))
				if h == 11 && stage != "signed only" {
					require.EqualValues(t, 1, e.account(t, traderA).OpenOrderCount)
				}
			}
			require.Zero(t, e.account(t, traderA).OpenOrderCount)
		})
	}
	base.ctx.KVStore(base.perpsKey).Set(append([]byte{0x33}, traderA[:]...), binary.BigEndian.AppendUint64(nil, math.MaxUint64))
	_, err := base.k.SetQuoteLease(base.ctx, traderA, math.MaxUint64, 0, 10, 12, ordersNow+5)
	require.ErrorIs(t, err, types.ErrOverflow)
}

func TestQuoteLeaseCloseCost(t *testing.T) {
	e := leaseEnv(t)
	arm(t, e, traderA)
	plain, err := e.k.PlaceOrder(e.ctx, traderA, passive(1))
	require.NoError(t, err)
	tagged := leasePlace(t, e, traderA, 2)
	for _, id := range []uint256.Int{plain.OrderID, tagged} {
		var duration time.Duration
		var gas uint64
		for i := 0; i < 100; i++ {
			c, _ := e.ctx.CacheContext()
			c = c.WithGasMeter(sdk.NewInfiniteGasMeter(1, 1))
			start := time.Now()
			_, err := e.k.CancelOrder(c, traderA, id)
			duration += time.Since(start)
			require.NoError(t, err)
			gas = uint64(c.GasMeter().GasConsumed())
		}
		t.Logf("cancel ID %s mean=%s SDKgas=%d", id.Dec(), duration/100, gas)
	}
}

func TestQuoteLeaseReduceReconciliation(t *testing.T) {
	e := leaseEnv(t)
	k, c := e.k, e.ctx
	arm(t, e, traderA)
	sell := limitBuy(1200, 60000)
	sell.IsLong = false
	_, err := k.PlaceOrder(c, traderB, sell)
	require.NoError(t, err)
	_, err = k.PlaceOrder(c, traderA, limitBuy(1200, 60000))
	require.NoError(t, err)
	q := passive(1)
	q.IsLong = false
	q.ReduceOnly = true
	q.SizeUsd = e18(1220)
	q.LimitPrice = e18(61000)
	placed, err := k.PlaceLeasedOrder(c, traderA, q, 1)
	require.NoError(t, err)
	_, err = k.PlaceOrder(c, traderB, limitBuy(1200, 60000))
	require.NoError(t, err)
	sell.SizeUsd = e18(600)
	sell.ReduceOnly = true
	for i := 0; i < 2; i++ {
		_, err = k.PlaceOrder(c, traderA, sell)
		require.NoError(t, err)
		o, err := k.GetOrder(c, placed.OrderID)
		require.NoError(t, err)
		epoch, err := k.GetQuoteEpoch(c, o.ID)
		require.NoError(t, err)
		if i == 0 {
			require.Equal(t, types.OrderStatusResting, o.Status)
			require.Equal(t, e18(610), o.SizeUsd)
			require.EqualValues(t, 1, epoch)
		} else {
			require.Equal(t, types.OrderStatusCancelled, o.Status)
			require.Zero(t, epoch)
		}
	}
	l, err := k.GetQuoteLease(c, traderA)
	require.NoError(t, err)
	require.True(t, l.Active(c))
	require.Zero(t, l.Count)
}

func TestQuoteLeaseIndependentDeadlineBudget(t *testing.T) {
	e := leaseEnv(t)
	arm(t, e, traderA)
	id := leasePlace(t, e, traderA, 1)
	e.updateParams(t, func(p *types.Params) { p.ExpiriesPerBlock = 1 })
	for i := 2; i <= 4; i++ {
		p := passive(i)
		p.Deadline = ordersNow + 1
		_, err := e.k.PlaceOrder(e.ctx, traderB, p)
		require.NoError(t, err)
	}
	c := e.ctx.WithBlockHeight(11).WithBlockTime(e.ctx.BlockTime().Add(5 * time.Second))
	require.NoError(t, e.k.BeginQuotes(c))
	require.Equal(t, types.OrderStatusExpired, e.order(t, id.Uint64()).Status)
	events, err := e.k.ExpireOrders(c)
	require.NoError(t, err)
	require.Len(t, events, 1)
	require.EqualValues(t, 2, e.account(t, traderB).OpenOrderCount)
	require.Panics(t, func() { e.k.EndBlock(c.WithBlockHeight(12)) })
}

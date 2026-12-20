package keeper

import (
	"testing"

	"github.com/Sidiora-Labs/Paxeer-X-Network/modules/perps/types"
	"github.com/ethereum/go-ethereum/common"
	"github.com/holiman/uint256"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestMakerProtection(t *testing.T) {
	// Mark is 60,000. A bid with a stop below mark is appropriate for a
	// new long but not for the short that survives a partial reduction.
	for _, tc := range []struct {
		name                              string
		tp, sl                            uint64
		wantTP, wantSL                    uint64
		open, partial, flat, flip, second bool
	}{
		{name: "position stop only"},
		{name: "mirror position stop only", open: true},
		{name: "short maker bid", sl: 55000},
		{name: "long maker ask", open: true, sl: 65000},
		{name: "close maker", flat: true, sl: 55000},
		{name: "reverse maker", flip: true, tp: 65000, sl: 55000, wantTP: 65000, wantSL: 55000},
		{name: "take profit", tp: 65000},
		{name: "both invalid", tp: 65000, sl: 55000},
		{name: "only TP valid", tp: 55000, sl: 55000, wantTP: 55000},
		{name: "only SL valid", tp: 65000, sl: 65000, wantSL: 65000},
		{name: "both valid", tp: 55000, sl: 65000, wantTP: 55000, wantSL: 65000},
		{name: "second level", second: true, sl: 55000},
		{name: "partial close", partial: true, sl: 55000},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := newQuotesFixture(t)
			k, ctx := f.keeper, f.ctx
			a, b, c := common.Address{19: 2}, f.account, common.Address{19: 3}
			_, err := k.Deposit(ctx, b, *uint256.NewInt(100000000000))
			require.NoError(t, err)
			limit := func(long bool, size, price uint64) OrderParams {
				return OrderParams{IsLong: long, OrderType: uint8(types.OrderTypeLimit), TimeInForce: uint8(types.TimeInForceGTC), LimitPrice: adlUSD(price), SizeBase: adlUSD(size), Leverage: adlUSD(10)}
			}
			place := func(who common.Address, p OrderParams) uint256.Int {
				t.Helper()
				r, err := k.PlaceOrder(ctx, who, p)
				require.NoError(t, err)
				return r.OrderID
			}
			entry := uint64(3)
			if tc.flat || tc.flip {
				entry = 1
			}
			place(a, limit(tc.open, entry, 60000))
			if tc.open {
				place(c, limit(false, entry, 60000))
			} else {
				place(b, limit(true, entry, 60000))
				if tc.flip {
					place(c, limit(false, 1, 60000))
					place(b, limit(true, 1, 60000))
				}
			}
			pos, ok, err := k.positionOf(ctx, a, 0)
			require.NoError(t, err)
			require.True(t, ok)
			stop := adlUSD(70000)
			if tc.open {
				stop = adlUSD(50000)
			}
			_, err = k.SetPositionTpSl(ctx, a, pos.ID, uint256.Int{}, stop)
			require.NoError(t, err)
			old, err := k.GetAttachedTpSl(ctx, pos.ID)
			require.NoError(t, err)

			p := limit(!tc.open, 1, 60000)
			if tc.flip {
				p.SizeBase = adlUSD(2)
			}
			if tc.second {
				place(c, limit(true, 2, 60010))
			} else if !tc.open && !tc.flat && !tc.flip && !tc.partial {
				place(c, limit(true, 2, 59990))
			}
			p.TakeProfitPrice, p.StopLossPrice = adlUSD(tc.tp), adlUSD(tc.sl)
			makerID := place(a, p)
			before := f.hash(t)
			var order types.Order
			if tc.open {
				collateral := *uint256.NewInt(6000000000)
				_, err = k.QuoteOpen(ctx, b, 0, types.DefaultParams().CollateralToken, collateral, adlUSD(1), true)
				assert.NoError(t, err)
				require.Equal(t, before, f.hash(t))
				_, err = k.Deposit(ctx, b, collateral)
				require.NoError(t, err)
				order, err = k.CompatOpenOrder(ctx, b, 0, collateral, adlUSD(1), true)
			} else {
				bp, exists, e := k.positionOf(ctx, b, 0)
				require.NoError(t, e)
				require.True(t, exists)
				if tc.partial {
					_, err = k.QuotePartialClose(ctx, bp.ID, adlUSD(30000))
					assert.NoError(t, err)
					order, err = k.PartialClose(ctx, b, bp.ID, adlUSD(30000))
				} else {
					_, err = k.QuoteClose(ctx, bp.ID)
					assert.NoError(t, err)
					order, err = k.ClosePosition(ctx, b, bp.ID)
				}
				require.Equal(t, before, f.hash(t))
			}
			require.NoError(t, err)

			// Replay without the proposals to compare every fill, price and fee.
			plain, _ := ctx.CacheContext()
			maker, err := k.GetOrder(ctx, makerID)
			require.NoError(t, err)
			maker.TakeProfitPrice, maker.StopLossPrice = uint256.Int{}, uint256.Int{}
			k.setOrder(plain, maker)
			control, err := k.quotePlace(plain, order, order.SizeBase)
			require.NoError(t, err)
			events, err := k.quotePlace(ctx, order, order.SizeBase)
			require.NoError(t, err)
			var rejected []types.EventRecord
			if tc.tp != 0 && tc.wantTP == 0 && !tc.flat {
				rejected = append(rejected, types.EventRecord{Name: types.EventOrderTriggerRejected, Args: []any{makerID.ToBig(), uint8(types.OrderTypeTakeProfit)}})
			}
			if tc.sl != 0 && tc.wantSL == 0 && !tc.flat {
				rejected = append(rejected, types.EventRecord{Name: types.EventOrderTriggerRejected, Args: []any{makerID.ToBig(), uint8(types.OrderTypeStopLoss)}})
			}
			require.Equal(t, rejected, adlEvents(events, types.EventOrderTriggerRejected))
			for _, name := range []string{types.EventFill, types.EventTradeSettled, types.EventFeeCollected, types.EventOrderExecuted} {
				require.Equal(t, adlEvents(control, name), adlEvents(events, name), name)
			}
			if tc.second {
				require.Len(t, adlEvents(events, types.EventFill), 2)
			}
			remaining, exists, err := k.positionOf(ctx, a, 0)
			require.NoError(t, err)
			previous, err := k.GetOrder(ctx, old.StopLossOrderID)
			require.NoError(t, err)
			t.Logf("state %x", f.hash(t))
			if tc.flat {
				require.Equal(t, control, events)
				require.False(t, exists)
				require.Equal(t, types.OrderStatusCancelled, previous.Status)
				require.Contains(t, events, orderCancelled(previous))
				return
			}
			require.True(t, exists)
			require.Equal(t, tc.open || tc.flip, remaining.IsLong)
			filled := p.SizeBase
			if tc.partial || tc.open {
				filled = order.SizeBase
			}
			wantSize := new(uint256.Int).Sub(&pos.SizeBase, &filled)
			if tc.flip {
				wantSize.Sub(&filled, &pos.SizeBase)
			}
			require.Equal(t, *wantSize, remaining.SizeBase)
			pair, err := k.GetAttachedTpSl(ctx, remaining.ID)
			require.NoError(t, err)
			if tc.wantTP == 0 && tc.wantSL == 0 {
				require.Equal(t, old, pair)
				require.Equal(t, types.OrderStatusUntriggered, previous.Status)
				require.Equal(t, stop, previous.TriggerPrice)
				require.Equal(t, remaining.SizeBase, previous.SizeBase)
				return
			}
			require.Equal(t, types.OrderStatusCancelled, previous.Status)
			check := func(id uint256.Int, kind types.OrderType, want uint64) {
				t.Helper()
				if want == 0 {
					require.True(t, id.IsZero())
					return
				}
				leg, err := k.GetOrder(ctx, id)
				require.NoError(t, err)
				require.Equal(t, types.OrderStatusUntriggered, leg.Status)
				require.Equal(t, kind, leg.Type)
				require.Equal(t, adlUSD(want), leg.TriggerPrice)
				require.Equal(t, remaining.SizeBase, leg.SizeBase)
				require.Equal(t, !remaining.IsLong, leg.IsLong)
				require.True(t, leg.ReduceOnly)
			}
			check(pair.TakeProfitOrderID, types.OrderTypeTakeProfit, tc.wantTP)
			check(pair.StopLossOrderID, types.OrderTypeStopLoss, tc.wantSL)
		})
	}
}

func TestMakerProtectionAtOrderLimit(t *testing.T) {
	f := newQuotesFixture(t)
	k, ctx := f.keeper, f.ctx
	params := types.DefaultParams()
	params.MaxOpenOrdersPerAccount = 2
	quotesJSON(t, ctx, f.perpsKey, types.ParamsKey, params)
	maker, taker := common.Address{19: 2}, common.Address{19: 3}
	bid, err := k.PlaceOrder(ctx, maker, OrderParams{
		IsLong: true, OrderType: uint8(types.OrderTypeLimit), TimeInForce: uint8(types.TimeInForceGTC),
		LimitPrice: adlUSD(60000), SizeBase: adlUSD(2), Leverage: adlUSD(10),
		TakeProfitPrice: adlUSD(65000), StopLossPrice: adlUSD(55000),
	})
	require.NoError(t, err)
	sell := OrderParams{OrderType: uint8(types.OrderTypeMarket), TimeInForce: uint8(types.TimeInForceIOC),
		SizeBase: adlUSD(1), Leverage: adlUSD(10)}
	first, err := k.PlaceOrder(ctx, taker, sell)
	require.NoError(t, err)
	require.Contains(t, first.Events, types.EventRecord{Name: types.EventOrderTriggerRejected,
		Args: []any{bid.OrderID.ToBig(), uint8(types.OrderTypeTakeProfit)}})
	pos, ok, err := k.positionOf(ctx, maker, 0)
	require.NoError(t, err)
	require.True(t, ok)
	pair, err := k.GetAttachedTpSl(ctx, pos.ID)
	require.NoError(t, err)
	require.True(t, pair.TakeProfitOrderID.IsZero())
	// The failed pair must not consume an order ID.
	require.Equal(t, *new(uint256.Int).AddUint64(&first.OrderID, 1), pair.StopLossOrderID)
	second, err := k.PlaceOrder(ctx, taker, sell)
	require.NoError(t, err)
	require.Empty(t, adlEvents(second.Events, types.EventOrderTriggerRejected))
	after, err := k.GetAttachedTpSl(ctx, pos.ID)
	require.NoError(t, err)
	require.Equal(t, pair, after)
}

// ADL reduces a ranked counterparty directly, without taking its resting bid.
func TestMakerProtectionADL(t *testing.T) {
	k, ctx := adlTestKeeper(t)
	deficit := adlPositionFixture(99, true, adlUSD(1), adlUSD(70000), uint256.Int{})
	maker := adlPositionFixture(1, false, adlUSD(2), adlUSD(66000), adlUSD(5))
	balance := adlPositionFixture(98, true, adlUSD(1), adlUSD(60000), uint256.Int{})
	adlSeedPosition(t, k, ctx, deficit, uint256.Int{}, adlUSD(2000))
	adlSeedPosition(t, k, ctx, maker, *uint256.NewInt(12000000000), uint256.Int{})
	adlSeedPosition(t, k, ctx, balance, *uint256.NewInt(30000000000), uint256.Int{})
	bid := types.Order{ID: *uint256.NewInt(5), Account: maker.Account, IsLong: true, Type: types.OrderTypeLimit,
		TimeInForce: types.TimeInForceGTC, Status: types.OrderStatusResting, LimitPrice: adlUSD(60000),
		SizeBase: adlUSD(1), Leverage: adlUSD(10), Sequence: 1, StopLossPrice: adlUSD(55000)}
	require.NoError(t, k.BookInsert(ctx, bid))
	k.store(ctx).Set(types.AccountOrderKey(maker.Account, bid.ID), []byte{})
	require.NoError(t, k.adjustOpenOrders(ctx, maker.Account, true, 10))
	events, err := k.ExecuteADL(ctx, []uint256.Int{deficit.ID}, map[uint64]uint256.Int{0: adlUSD(60000)})
	require.NoError(t, err)
	require.Len(t, adlEvents(events, types.EventADLMatched), 1)
	after, err := k.GetOrder(ctx, bid.ID)
	require.NoError(t, err)
	require.Equal(t, bid, after)
	remaining, ok, err := k.positionOf(ctx, maker.Account, 0)
	require.NoError(t, err)
	require.True(t, ok)
	require.Equal(t, adlUSD(1), remaining.SizeBase)
	pair, err := k.GetAttachedTpSl(ctx, maker.ID)
	require.NoError(t, err)
	require.Equal(t, AttachedTpSl{}, pair)
}

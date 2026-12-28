package quoter

import (
	"context"
	"fmt"
	"math/big"
	"strings"
	"testing"
	"time"

	perpskeeper "github.com/Sidiora-Labs/Paxeer-X-Network/modules/perps/keeper"
	perpstypes "github.com/Sidiora-Labs/Paxeer-X-Network/modules/perps/types"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-data/internal/config"
	"github.com/ethereum/go-ethereum/common"
	"github.com/stretchr/testify/require"
)

func restCrossedOrder(t *testing.T, c *keeperChain, buy bool, price string) perpstypes.Order {
	t.Helper()
	other := common.BytesToAddress([]byte{2})
	c.fund(t, other, 2000)
	result, err := c.k.PlaceOrder(c.ctx, other, perpskeeper.OrderParams{
		MarketID: 0, IsLong: buy, OrderType: 0, TimeInForce: 0,
		SizeUsd: word(usd(t, "25")), Leverage: word(unit), LimitPrice: word(usd(t, price)),
	})
	require.NoError(t, err)
	require.Empty(t, result.Fills)
	order, err := c.k.GetOrder(c.ctx, result.OrderID)
	require.NoError(t, err)
	require.Equal(t, perpstypes.OrderStatusResting, order.Status)
	require.Equal(t, usd(t, price), order.LimitPrice.ToBig())
	t.Logf("other order buy=%t price=%s", buy, price)
	return order
}

func checkCrossedRounds(t *testing.T, c *keeperChain, e *Engine, other perpstypes.Order, count int) []Order {
	t.Helper()
	var first []Order
	for i := 1; i <= count; i++ {
		plans, err := e.Round(context.Background(), c.ctx.BlockTime())
		require.ErrorContains(t, err, postOnlyWouldCrossReason)
		require.Len(t, plans[0], 4)
		open := orders(t, c)
		require.Len(t, open, 2)
		for _, order := range open {
			require.Equal(t, other.IsLong, order.Buy)
			require.True(t, e.state(0).seen[order.Cloid])
		}
		for _, target := range plans[0] {
			if target.Buy != other.IsLong {
				require.False(t, e.state(0).seen[target.Cloid], "refused client ids remain eligible for retry")
			}
		}
		if i == 1 {
			first = open
		} else {
			require.Equal(t, first, open, "resting ids and client ids survive every refusal")
		}
		health := e.Health()
		require.Len(t, health.Markets, 1)
		market := health.Markets[0]
		require.Equal(t, uint64(2*i), market.Refusals)
		require.Zero(t, market.Consecutive)
		require.True(t, market.RestUntil.IsZero())
		require.Equal(t, postOnlyWouldCrossReason, market.LastRefusal)
		require.Equal(t, postOnlyWouldCrossReason, market.LastError)
		require.Len(t, market.Orders, 2)
		expectedAttempts := 2
		if i == 1 {
			expectedAttempts = 4
		}
		require.Equal(t, expectedAttempts, health.TransactionsLastRound)
		require.Equal(t, 2+2*i, c.places)
		require.Zero(t, c.cancels)
		stored, err := c.k.GetOrder(c.ctx, other.ID)
		require.NoError(t, err)
		require.Equal(t, other, stored, "post-only refusals never take the other account's order")
		c.ctx = c.ctx.WithBlockTime(c.ctx.BlockTime().Add(time.Second))
	}
	return first
}

func TestCrossedQuoteSellKeepsTheBuys(t *testing.T) {
	c := newKeeperChain(t)
	other := restCrossedOrder(t, c, true, "60600")
	e, logs := testEngine(t, c, nil)
	checkCrossedRounds(t, c, e, other, 5)
	require.Equal(t, 10, strings.Count(logs.String(), `"msg":"quoter market request refused"`))
	require.NotContains(t, logs.String(), `"msg":"quoter cancel"`)
}

func TestCrossedQuoteBuyKeepsTheSells(t *testing.T) {
	c := newKeeperChain(t)
	other := restCrossedOrder(t, c, false, "59400")
	e, logs := testEngine(t, c, nil)
	checkCrossedRounds(t, c, e, other, 5)
	require.Equal(t, 10, strings.Count(logs.String(), `"msg":"quoter market request refused"`))
	require.NotContains(t, logs.String(), `"msg":"quoter cancel"`)
}

func TestCrossedQuoteRemovingOtherOrderRestoresThePlan(t *testing.T) {
	c := newKeeperChain(t)
	other := restCrossedOrder(t, c, true, "60600")
	e, _ := testEngine(t, c, nil)
	before := checkCrossedRounds(t, c, e, other, 5)
	_, err := c.k.CancelOrder(c.ctx, other.Account, other.ID)
	require.NoError(t, err)
	plans := round(t, e, c)
	open := orders(t, c)
	require.Len(t, open, 4)
	for _, order := range before {
		require.Contains(t, open, order)
	}
	for _, target := range plans[0] {
		found := false
		for _, actual := range open {
			found = found || sameOrder(actual, target)
		}
		require.True(t, found)
	}
	require.Equal(t, uint64(10), e.Health().Markets[0].Refusals)
	require.Empty(t, e.Health().Markets[0].LastError)
	require.Equal(t, 2, e.Health().TransactionsLastRound)
	require.Zero(t, c.cancels)
}

func TestCrossedQuotePriceRefusalPreservesOtherRefusals(t *testing.T) {
	c := newKeeperChain(t)
	restCrossedOrder(t, c, false, "59400")
	e, logs := testEngine(t, c, nil)
	snap, err := c.Snapshot(context.Background(), 0)
	require.NoError(t, err)
	plan := Ladder(snap.Market, snap.Price.Mark, e.cfg, 1)
	priceErr := c.Place(context.Background(), plan[0])
	require.True(t, isPriceRefusal(priceErr))
	settings, err := c.k.GetParams(c.ctx)
	require.NoError(t, err)
	settings.Paused = true
	require.NoError(t, c.k.UpdateParams(c.ctx, c.k.Authority(), settings))
	otherErr := c.Place(context.Background(), plan[1])
	require.EqualError(t, otherErr, "PerpsPaused")
	state := e.state(0)
	for i := 1; i <= 3; i++ {
		if i > 1 {
			e.record(state, priceErr, c.ctx.BlockTime())
			require.Equal(t, i-1, state.health.Consecutive)
			require.True(t, state.health.RestUntil.IsZero())
			require.Equal(t, postOnlyWouldCrossReason, state.health.LastRefusal)
			require.Equal(t, postOnlyWouldCrossReason, state.health.LastError)
		}
		e.record(state, otherErr, c.ctx.BlockTime())
		require.Equal(t, i, state.health.Consecutive)
		require.Equal(t, uint64(2*i-1), state.health.Refusals)
		if i < 3 {
			require.True(t, state.health.RestUntil.IsZero())
		}
	}
	require.Equal(t, c.ctx.BlockTime().Add(e.cfg.Cooldown), state.health.RestUntil)
	require.Equal(t, "PerpsPaused", state.health.LastRefusal)
	require.Equal(t, "PerpsPaused", state.health.LastError)
	require.Equal(t, 5, strings.Count(logs.String(), `"msg":"quoter market request refused"`))
	_, err = e.Round(context.Background(), c.ctx.BlockTime())
	require.NoError(t, err)
	require.Equal(t, 2, c.places, "a resting market sends no placements")
}

func TestCrossedQuotePriceRefusalKind(t *testing.T) {
	_, exists := venueABI.Errors[postOnlyWouldCrossReason]
	require.True(t, exists, "the RPC client's venue ABI names the price refusal")
	for _, tc := range []struct {
		name string
		err  error
		want bool
	}{
		{"price refusal", refused(postOnlyWouldCrossReason), true},
		{"wrapped price refusal", fmt.Errorf("placement: %w", refused(postOnlyWouldCrossReason)), true},
		{"read failure", failed(postOnlyWouldCrossReason), false},
		{"other refusal", refused("PerpsPaused"), false},
		{"plain error", fmt.Errorf("%s", postOnlyWouldCrossReason), false},
		{"no error", nil, false},
	} {
		t.Run(tc.name, func(t *testing.T) { require.Equal(t, tc.want, isPriceRefusal(tc.err)) })
	}
}

func TestCrossedQuoteLaterLevelsStillRest(t *testing.T) {
	c := newKeeperChain(t)
	restCrossedOrder(t, c, true, "60060")
	e, _ := testEngine(t, c, nil)
	plans, err := e.Round(context.Background(), c.ctx.BlockTime())
	require.ErrorContains(t, err, postOnlyWouldCrossReason)
	open := orders(t, c)
	require.Len(t, open, 3)
	for _, order := range open {
		require.True(t, order.Buy || order.Level == 2)
	}
	require.False(t, e.state(0).seen[plans[0][1].Cloid])
	require.Equal(t, uint64(1), e.Health().Markets[0].Refusals)
	require.Equal(t, 4, e.Health().TransactionsLastRound)
	require.Zero(t, c.cancels)
}

func TestCrossedQuoteRefusedAttemptHonorsRoundBound(t *testing.T) {
	c := newKeeperChain(t)
	restCrossedOrder(t, c, false, "59400")
	e, _ := testEngine(t, c, func(q *config.QuoterConfig) { q.MaxTransactionsPerRound = 1 })
	_, err := e.Round(context.Background(), c.ctx.BlockTime())
	require.ErrorContains(t, err, postOnlyWouldCrossReason)
	require.Equal(t, 1, e.Health().TransactionsLastRound)
	require.Equal(t, 1, c.places)
	require.Empty(t, orders(t, c))
	require.Empty(t, e.Health().Markets[0].Orders)
	require.Equal(t, 3, c.snapshots[0], "the refused attempt retains its closing snapshot")
	require.Equal(t, uint64(1), e.Health().Markets[0].Refusals)
	require.Zero(t, e.Health().Markets[0].Consecutive)
	require.True(t, e.Health().Markets[0].RestUntil.IsZero())
	require.NotNil(t, e.nextMarket)
	require.Zero(t, *e.nextMarket)
	require.Zero(t, c.cancels)
}

func (c *keeperChain) WouldCross(_ context.Context, _ *big.Int, probe Order) bool {
	bid, found, err := c.k.BestBid(c.ctx, probe.Market)
	if probe.Buy {
		ask, found, err := c.k.BestAsk(c.ctx, probe.Market)
		return err == nil && found && ask.ToBig().Cmp(probe.Price) <= 0
	}
	return err == nil && found && bid.ToBig().Cmp(probe.Price) >= 0
}

func TestCrossedQuoteTakesAtMakerPriceOnlyWhenEnabled(t *testing.T) {
	for _, buy := range []bool{false, true} {
		for _, enabled := range []bool{false, true} {
			t.Run(fmt.Sprintf("bid=%t/enabled=%t", buy, enabled), func(t *testing.T) {
				c := newKeeperChain(t)
				price := "59400"
				if buy {
					price = "60600"
				}
				maker := restCrossedOrder(t, c, buy, price)
				e, _ := testEngine(t, c, func(q *config.QuoterConfig) { q.FillCrossed = enabled })
				_, err := e.Round(context.Background(), c.ctx.BlockTime())
				positions, readErr := c.k.AccountPositions(c.ctx, c.account)
				require.NoError(t, readErr)
				if !enabled {
					require.ErrorContains(t, err, postOnlyWouldCrossReason)
					require.Empty(t, positions)
					require.Len(t, orders(t, c), 2)
					return
				}
				require.Len(t, positions, 1)
				require.Equal(t, maker.LimitPrice, positions[0].EntryPrice)
				require.NotEqual(t, buy, positions[0].IsLong)
				require.LessOrEqual(t, positions[0].SizeBase.ToBig().Cmp(maker.SizeBase.ToBig()), 0)
			})
		}
	}
}

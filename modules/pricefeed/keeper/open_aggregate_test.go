package keeper_test

import (
	"testing"

	"github.com/Sidiora-Labs/Paxeer-X-Network/modules/pricefeed/types"
	sdk "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/types"
	"github.com/stretchr/testify/require"
)

func TestOpenAggregateFlagAndMidBlockIdempotence(t *testing.T) {
	env := newAggregateEnv(t, 4, 200, aggregateParams(3, types.DefaultMaxDivergenceBps))
	for _, operator := range env.operators {
		observe(env, env.ctx, 0, operator, price18(60000), price18(60010), uint64(aggregateNowMs-1000))
	}
	env.k.OpenAggregate(env.ctx)
	_, found := storedAggregate(t, env, env.ctx, 0)
	require.False(t, found)
	require.Empty(t, env.ctx.EventManager().Events())
	env.k.SetGoal2Flags(env.ctx, types.Goal2Flags{OpenAggregationLive: true})
	env.k.OpenAggregate(env.ctx)
	before, found := storedAggregate(t, env, env.ctx, 0)
	require.True(t, found)
	require.Equal(t, env.ctx.BlockHeight(), before.Height)
	ctx := env.ctx.WithEventManager(sdk.NewEventManager())
	env.k.OpenAggregate(ctx)
	after, _ := storedAggregate(t, env, ctx, 0)
	require.Equal(t, before, after)
	require.Empty(t, ctx.EventManager().Events())
	env.k.Aggregate(ctx)
	after, _ = storedAggregate(t, env, ctx, 0)
	require.Equal(t, before, after)
	for _, operator := range env.operators {
		observe(env, ctx, 0, operator, price18(60020), price18(60030), uint64(aggregateNowMs))
	}
	env.k.Aggregate(ctx)
	later, _ := storedAggregate(t, env, ctx, 0)
	require.Equal(t, price18(60020), later.IndexPrice)
	require.Equal(t, uint64(aggregateNowMs), later.TimestampMs)
}

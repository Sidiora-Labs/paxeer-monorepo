package keeper_test

import (
	"testing"
	"time"

	"github.com/Sidiora-Labs/Paxeer-X-Network/modules/pricefeed/types"
	sdk "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/types"
	"github.com/stretchr/testify/require"
)

func TestAggregateExtFlagAndReplay(t *testing.T) {
	env := newAggregateEnv(t, 4, 200, aggregateParams(3, 50))
	ts := uint64(aggregateNowMs - 1000)
	for i, operator := range env.operators {
		observe(env, env.ctx, 0, operator, sdk.NewInt(10000), sdk.NewInt(10001), ts+uint64(i))
	}
	require.Equal(t, types.Goal2Flags{}, env.k.Goal2Flags(env.ctx))
	legacy, _ := env.ctx.CacheContext()
	live, _ := env.ctx.CacheContext()
	env.k.SetGoal2Flags(live, types.Goal2Flags{V2Live: true})
	env.k.Aggregate(legacy)
	env.k.Aggregate(live)
	_, found := env.k.GetAggregateExt(legacy, 0)
	require.False(t, found)
	require.Nil(t, legacy.KVStore(env.k.StoreKey()).Get(types.Goal2FlagsKey))
	ext, found := env.k.GetAggregateExt(live, 0)
	require.True(t, found)
	require.Equal(t, types.AggregateExt{NewestSourceMs: ts + 3, ReportingPowerBps: 10000, RoundSeq: 1}, ext)
	// Every legacy key and emitted event remains identical with the extension enabled.
	it := legacy.KVStore(env.k.StoreKey()).Iterator(nil, nil)
	defer it.Close()
	for ; it.Valid(); it.Next() {
		require.Equal(t, it.Value(), live.KVStore(env.k.StoreKey()).Get(it.Key()), "%x", it.Key())
	}
	require.Equal(t, legacy.EventManager().Events(), live.EventManager().Events())

	// Disabling the flag preserves an existing extension byte for byte.
	before := append([]byte(nil), live.KVStore(env.k.StoreKey()).Get(types.AggregateExtKey(0))...)
	env.k.SetGoal2Flags(live, types.Goal2Flags{OpenAggregationLive: true})
	for _, operator := range env.operators {
		observe(env, live, 0, operator, sdk.NewInt(10002), sdk.NewInt(10002), ts+10)
	}
	env.k.Aggregate(live)
	require.Equal(t, before, live.KVStore(env.k.StoreKey()).Get(types.AggregateExtKey(0)))
}

func TestAggregateExtSurvivorsAndRounding(t *testing.T) {
	env := newAggregateEnv(t, 6, 200, aggregateParams(3, 50))
	env.k.SetGoal2Flags(env.ctx, types.Goal2Flags{V2Live: true})
	ts := uint64(aggregateNowMs - 1000)
	// Five of six survive: floor(50000/6)=8333, ceil(2*10000/10001)=2.
	for i, price := range []int64{10000, 10001, 10001, 10002, 10003, 20000} {
		observe(env, env.ctx, 0, env.operators[i], sdk.NewInt(price), sdk.NewInt(price), ts+uint64(i))
	}
	env.k.Aggregate(env.ctx)
	ext, found := env.k.GetAggregateExt(env.ctx, 0)
	require.True(t, found)
	require.Equal(t, types.AggregateExt{NewestSourceMs: ts + 4, ReportingPowerBps: 8333, DispersionBps: 2, RoundSeq: 1}, ext)
	aggregate, found := storedAggregate(t, env, env.ctx, 0)
	require.True(t, found)
	require.Equal(t, "10001", aggregate.IndexPrice.String())
	require.Equal(t, ts, aggregate.TimestampMs)
	require.Equal(t, uint32(5), aggregate.Sources)

	// Losing quorum preserves the complete previous round and extension.
	later := env.ctx.WithBlockTime(time.UnixMilli(aggregateNowMs + int64(types.DefaultStalenessWindowMs)))
	env.k.Aggregate(later)
	got, found := env.k.GetAggregateExt(later, 0)
	require.True(t, found)
	require.Equal(t, ext, got)
	stored, found := storedAggregate(t, env, later, 0)
	require.True(t, found)
	require.Equal(t, aggregate, stored)
	_, found = env.k.GetAggregateExt(later, 1)
	require.False(t, found)
}

func TestAggregateExtRoundSequence(t *testing.T) {
	env := newAggregateEnv(t, 3, 200, aggregateParams(3, 50))
	ts := uint64(aggregateNowMs - 1000)
	write := func(index, mark int64, oldest, newest uint64) {
		for i, operator := range env.operators {
			timestamp := oldest
			if i == 2 {
				timestamp = newest
			}
			observe(env, env.ctx, 0, operator, sdk.NewInt(index), sdk.NewInt(mark), timestamp)
		}
	}
	write(10000, 10000, ts, ts)
	env.k.Aggregate(env.ctx)
	env.k.SetGoal2Flags(env.ctx, types.Goal2Flags{V2Live: true})
	for _, tc := range []struct {
		name                string
		index, mark         int64
		oldest, newest, seq uint64
	}{
		{"unchanged_at_activation", 10000, 10000, ts, ts, 0},
		{"index_change", 10001, 10001, ts, ts, 1},
		{"repeat", 10001, 10001, ts, ts, 1},
		{"mark_only", 10001, 10002, ts, ts, 1},
		{"newest_only", 10001, 10002, ts, ts + 1, 1},
		{"timestamp_change", 10001, 10002, ts + 1, ts + 1, 2},
		{"both_change", 10002, 10002, ts + 2, ts + 2, 3},
		{"timestamp_regression", 10002, 10002, ts + 1, ts + 2, 4},
	} {
		t.Run(tc.name, func(t *testing.T) {
			write(tc.index, tc.mark, tc.oldest, tc.newest)
			env.k.Aggregate(env.ctx)
			ext, found := env.k.GetAggregateExt(env.ctx, 0)
			require.True(t, found)
			require.Equal(t, tc.seq, ext.RoundSeq)
			require.Equal(t, tc.newest, ext.NewestSourceMs)
		})
	}
}

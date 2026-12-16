package keeper_test

import (
	"github.com/Sidiora-Labs/Paxeer-X-Network/modules/pricefeed/types"
	sdk "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/types"
	"github.com/stretchr/testify/require"
	"testing"
)

type aggregateSink struct {
	logs  []types.AggregateLog
	calls int
}

func (s *aggregateSink) EmitAggregateLogs(_ sdk.Context, logs []types.AggregateLog) {
	s.logs = logs
	s.calls++
}
func TestPricefeedLogsChangeDetection(t *testing.T) {
	env := newAggregateEnv(t, 1, 8, aggregateParams(1, 100))
	k, ctx := env.k, env.ctx
	sink := &aggregateSink{}
	k.SetAggregateLogSink(sink)
	before := k.SnapshotAggregates(ctx)
	require.Empty(t, before)
	for _, id := range []uint64{9, 1, 3} {
		k.Set(ctx, types.AggregateKey(id), types.Aggregate{IndexPrice: sdk.NewInt(100), MarkPrice: sdk.NewInt(101), Basis: sdk.ZeroInt(), TimestampMs: 10, Sources: 2})
		k.SetAggregateExt(ctx, id, types.AggregateExt{DispersionBps: 7, RoundSeq: 2})
	}
	k.EmitAggregateLogs(ctx, before)
	require.Zero(t, sink.calls)
	k.SetGoal2Flags(ctx, types.Goal2Flags{V2Live: true})
	k.EmitAggregateLogs(ctx, before)
	require.Equal(t, 1, sink.calls)
	require.Len(t, sink.logs, 3)
	for i, id := range []uint64{1, 3, 9} {
		require.Equal(t, id, sink.logs[i].MarketID)
		require.Equal(t, uint64(2), sink.logs[i].RoundSeq)
		require.Equal(t, uint32(7), sink.logs[i].DispersionBps)
	}
	before = k.SnapshotAggregates(ctx)
	k.EmitAggregateLogs(ctx, before)
	require.Equal(t, 1, sink.calls)
	var a types.Aggregate
	require.True(t, k.Get(ctx, types.AggregateKey(1), &a))
	a.MarkPrice = sdk.NewInt(102)
	a.Height++
	a.Sources++
	k.Set(ctx, types.AggregateKey(1), a)
	k.EmitAggregateLogs(ctx, before)
	require.Equal(t, 1, sink.calls)
	a.TimestampMs++
	k.Set(ctx, types.AggregateKey(1), a)
	k.EmitAggregateLogs(ctx, before)
	require.Len(t, sink.logs, 1)
	require.Equal(t, uint64(1), sink.logs[0].MarketID)
	before = k.SnapshotAggregates(ctx)
	a.IndexPrice = sdk.NewInt(103)
	k.Set(ctx, types.AggregateKey(1), a)
	k.EmitAggregateLogs(ctx, before)
	require.Equal(t, 3, sink.calls)
	require.True(t, sink.logs[0].IndexPrice.Equal(a.IndexPrice))
	k.SetAggregateLogSink(nil)
	require.NotPanics(t, func() { k.EmitAggregateLogs(ctx, before) })
}

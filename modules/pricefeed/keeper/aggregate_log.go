package keeper

import (
	"encoding/binary"
	"encoding/json"
	"sort"

	"github.com/Sidiora-Labs/Paxeer-X-Network/modules/pricefeed/types"
	sdk "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/types"
)

func (k *Keeper) SetAggregateLogSink(s types.AggregateLogSink) {
	k.aggregateLogSink = s
}

func (k Keeper) SnapshotAggregates(ctx sdk.Context) map[uint64]types.AggregateSnapshot {
	snapshot := make(map[uint64]types.AggregateSnapshot)
	iter := sdk.KVStorePrefixIterator(ctx.KVStore(k.storeKey), types.AggregatePrefix)
	defer func() { _ = iter.Close() }()
	for ; iter.Valid(); iter.Next() {
		var aggregate types.Aggregate
		if err := json.Unmarshal(iter.Value(), &aggregate); err != nil {
			panic(err)
		}
		id := binary.BigEndian.Uint64(iter.Key()[len(types.AggregatePrefix):])
		snapshot[id] = types.AggregateSnapshot{IndexPrice: aggregate.IndexPrice, TimestampMs: aggregate.TimestampMs}
	}
	return snapshot
}

func (k Keeper) EmitAggregateLogs(ctx sdk.Context, before map[uint64]types.AggregateSnapshot) {
	if k.aggregateLogSink == nil || !k.IsV2Live(ctx) {
		return
	}
	after := k.SnapshotAggregates(ctx)
	ids := make([]uint64, 0, len(after))
	for id, current := range after {
		previous, found := before[id]
		if found && previous.TimestampMs == current.TimestampMs && previous.IndexPrice.Equal(current.IndexPrice) {
			continue
		}
		ids = append(ids, id)
	}
	sort.Slice(ids, func(i, j int) bool { return ids[i] < ids[j] })
	logs := make([]types.AggregateLog, 0, len(ids))
	for _, id := range ids {
		var aggregate types.Aggregate
		k.get(ctx, types.AggregateKey(id), &aggregate)
		ext, _ := k.GetAggregateExt(ctx, id)
		logs = append(logs, types.AggregateLog{
			MarketID: id, IndexPrice: aggregate.IndexPrice, MarkPrice: aggregate.MarkPrice,
			TimestampMs: aggregate.TimestampMs, Sources: aggregate.Sources,
			DispersionBps: ext.DispersionBps, RoundSeq: ext.RoundSeq,
		})
	}
	if len(logs) != 0 {
		k.aggregateLogSink.EmitAggregateLogs(ctx, logs)
	}
}

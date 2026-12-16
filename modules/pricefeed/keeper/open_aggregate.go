package keeper

import (
	"bytes"

	"github.com/Sidiora-Labs/Paxeer-X-Network/modules/pricefeed/types"
	sdk "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/types"
)

// OpenAggregate refreshes the oracle after the block's price lane. MidBlock
// still aggregates observations submitted during the remainder of the block.
func (k Keeper) OpenAggregate(ctx sdk.Context) {
	if !k.IsOpenAggregationLive(ctx) {
		return
	}
	branch, write := ctx.CacheContext()
	branch = branch.WithEventManager(sdk.NewEventManager())
	before := k.SnapshotAggregates(branch)
	k.Aggregate(branch)
	changed := false
	for _, market := range k.GetParams(ctx).Markets {
		for _, key := range [][]byte{types.AggregateKey(market.ID), types.AggregateExtKey(market.ID)} {
			if !bytes.Equal(ctx.KVStore(k.storeKey).Get(key), branch.KVStore(k.storeKey).Get(key)) {
				changed = true
			}
		}
	}
	if changed {
		if k.IsV2Live(branch) {
			k.EmitAggregateLogs(branch, before)
		}
		write()
		ctx.EventManager().EmitEvents(branch.EventManager().Events())
	}
}

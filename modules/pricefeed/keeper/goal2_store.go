package keeper

import (
	"github.com/Sidiora-Labs/Paxeer-X-Network/modules/pricefeed/types"
	sdk "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/types"
)

// Goal-2 store accessors (shared seam: exact bytes in every goal-2 task that needs them).

// Goal2Flags returns the goal-2 live flags; all false until the plan handler sets them.
func (k Keeper) Goal2Flags(ctx sdk.Context) types.Goal2Flags {
	var flags types.Goal2Flags
	// Feature probes must never charge the execution meter.
	k.get(ctx.WithGasMeter(sdk.NewInfiniteGasMeter(1, 1)), types.Goal2FlagsKey, &flags)
	return flags
}

// SetGoal2Flags stores the goal-2 live flags (only the plan handler calls it).
func (k Keeper) SetGoal2Flags(ctx sdk.Context, flags types.Goal2Flags) {
	k.set(ctx, types.Goal2FlagsKey, flags)
}

// IsV2Live reports whether the stage-2b behaviour is on.
func (k Keeper) IsV2Live(ctx sdk.Context) bool { return k.Goal2Flags(ctx).V2Live }

// IsOpenAggregationLive reports whether the first-in-block refresh is on.
func (k Keeper) IsOpenAggregationLive(ctx sdk.Context) bool {
	return k.Goal2Flags(ctx).OpenAggregationLive
}

// GetAggregateExt returns a market's aggregate extension.
func (k Keeper) GetAggregateExt(ctx sdk.Context, marketID uint64) (types.AggregateExt, bool) {
	var ext types.AggregateExt
	found := k.get(ctx, types.AggregateExtKey(marketID), &ext)
	return ext, found
}

// SetAggregateExt stores a market's aggregate extension.
func (k Keeper) SetAggregateExt(ctx sdk.Context, marketID uint64, ext types.AggregateExt) {
	k.set(ctx, types.AggregateExtKey(marketID), ext)
}

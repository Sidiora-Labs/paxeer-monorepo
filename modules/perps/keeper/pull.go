package keeper

import (
	"bytes"
	"errors"
	"slices"

	"github.com/Sidiora-Labs/Paxeer-X-Network/modules/perps/types"
	sdk "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/types"
	"github.com/ethereum/go-ethereum/common"
	"github.com/holiman/uint256"
)

const (
	MaxPullScan    = 1000
	MaxPullMarkets = 32
)

var ErrBatchLimit = errors.New("perps: atomic pull exceeds scan bound")

type PullRequest struct {
	Markets        []uint64
	Sides, Scope   uint8
	Through, After uint256.Int
	MaxScan        uint16
	Page           bool
}

type PullResult struct {
	Cutoff, Last uint256.Int
	More         bool
	Events       []types.EventRecord
}

func (k *Keeper) OrderWatermark(ctx sdk.Context) (uint256.Int, error) {
	var next uint256.Int
	b := k.store(ctx).Get(types.SequenceKey(types.SequenceOrderID))
	if b == nil {
		return next, nil
	}
	if len(b) != 32 || next.SetBytes32(b).IsZero() {
		return uint256.Int{}, types.ErrInvalidParams
	}
	next.SubUint64(&next, 1)
	return next, nil
}

// PullOrders stages the withdrawals in one cache. The optional finalizer packs
// the receipt and return data before any changes reach the caller's context.
func (k *Keeper) PullOrders(ctx sdk.Context, owner common.Address, r PullRequest, finalize func(PullResult) error) (PullResult, error) {
	var zero PullResult
	if ctx.BlockTime().Unix() < 0 {
		return zero, types.ErrInvalidParams
	}
	if r.MaxScan == 0 || r.MaxScan > MaxPullScan || r.Sides < 1 || r.Sides > 3 || r.Scope > 2 || len(r.Markets) > MaxPullMarkets ||
		(!r.Page && !r.After.IsZero()) || (r.Page && r.Through.IsZero()) || r.After.Gt(&r.Through) {
		return zero, types.ErrInvalidParams
	}
	for i, m := range r.Markets {
		if i > 0 && m <= r.Markets[i-1] {
			return zero, types.ErrInvalidParams
		}
	}
	high, err := k.OrderWatermark(ctx)
	if err != nil {
		return zero, err
	}
	if r.Through.Gt(&high) {
		return zero, types.ErrInvalidParams
	}
	if r.Through.IsZero() {
		r.Through = high
	}
	ids, more, err := k.pullIDs(ctx, owner, r)
	if err != nil {
		return zero, err
	}
	if more && !r.Page {
		return zero, ErrBatchLimit
	}
	holder, _, err := loadBookedAccount(k.store(ctx), owner)
	if err != nil {
		return zero, err
	}
	count := uint64(len(ids))
	if more {
		count++
	}
	fullScan := !more && r.After.IsZero() && r.Through == high
	if holder.Address != owner || count > holder.OpenOrderCount || (fullScan && count != holder.OpenOrderCount) {
		return zero, types.ErrInvalidParams
	}
	result := PullResult{Cutoff: r.Through, Last: r.After, More: more}
	cache, commit := ctx.CacheContext()
	for _, id := range ids {
		o, err := k.openOrder(cache, id)
		if err != nil {
			return zero, err
		}
		if o.ID != id || o.Account != owner || !o.FilledBase.Lt(&o.SizeBase) {
			return zero, types.ErrInvalidParams
		}
		result.Last = id
		if types.SideOf(o.IsLong)&r.Sides == 0 || (r.Scope == 1 && o.ReduceOnly) {
			continue
		}
		if len(r.Markets) > 0 {
			if _, ok := slices.BinarySearch(r.Markets, o.MarketID); !ok {
				continue
			}
		}
		if r.Scope == 2 {
			epoch, err := k.GetQuoteEpoch(cache, id)
			if err != nil {
				return zero, err
			}
			if epoch == 0 {
				continue
			}
		}
		if !pullIndexesValid(k.store(cache), o) {
			return zero, types.ErrInvalidParams
		}
		event, err := k.CancelOrder(cache, owner, id)
		if err != nil {
			return zero, err
		}
		result.Events = append(result.Events, event)
	}
	if finalize != nil {
		if err := finalize(result); err != nil {
			return zero, err
		}
	}
	commit()
	return result, nil
}

// BookRemove already checks the book pointer. Check the other secondary
// keys before the single-cancel path deletes them.
func pullIndexesValid(store sdk.KVStore, o types.Order) bool {
	word := o.ID.Bytes32()
	if o.Cloid != [16]byte{} && !bytes.Equal(store.Get(types.CloidKey(o.Account, o.MarketID, o.Cloid)), word[:]) {
		return false
	}
	if o.Deadline != 0 && !store.Has(types.ExpiryKey(o.Deadline, o.ID)) {
		return false
	}
	if o.Status == types.OrderStatusUntriggered {
		if _, err := TriggerDirection(o); err != nil || !bytes.Equal(store.Get(triggerKey(o)), word[:]) {
			return false
		}
		if o.ReduceOnly && !bytes.Equal(store.Get(protectiveTriggerKey(o)), word[:]) {
			return false
		}
	}
	return true
}

// Scan (after, through] in creation order. The extra key is lookahead only.
func (k *Keeper) pullIDs(ctx sdk.Context, owner common.Address, r PullRequest) ([]uint256.Int, bool, error) {
	prefix := types.AccountOrderPrefixFor(owner)
	start := prefix
	if !r.After.IsZero() {
		start = sdk.PrefixEndBytes(types.AccountOrderKey(owner, r.After))
	}
	end := sdk.PrefixEndBytes(types.AccountOrderKey(owner, r.Through))
	if bytes.Equal(start, end) {
		return nil, false, nil
	}
	it := k.store(ctx).Iterator(start, end)
	defer it.Close()
	ids := make([]uint256.Int, 0, r.MaxScan)
	for ; it.Valid(); it.Next() {
		key := it.Key()
		if len(key) != len(prefix)+32 || !bytes.HasPrefix(key, prefix) || len(it.Value()) != 0 {
			return nil, false, types.ErrInvalidParams
		}
		var id uint256.Int
		id.SetBytes32(key[len(prefix):])
		if !id.Gt(&r.After) || id.Gt(&r.Through) {
			return nil, false, types.ErrInvalidParams
		}
		if len(ids) == int(r.MaxScan) {
			return ids, true, nil
		}
		ids = append(ids, id)
	}
	return ids, false, nil
}

// Preserve the activated rule on genesis export, where plan history is lost.
var pullVersionKey = []byte{0x1b}

func (k *Keeper) EnablePull(ctx sdk.Context) { k.store(ctx).Set(pullVersionKey, []byte{2}) }
func (k *Keeper) PullEnabled(ctx sdk.Context) bool {
	return bytes.Equal(k.store(ctx).Get(pullVersionKey), []byte{2})
}

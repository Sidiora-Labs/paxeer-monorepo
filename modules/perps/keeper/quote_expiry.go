package keeper

import (
	"bytes"
	"encoding/binary"
	"math/big"

	"github.com/Sidiora-Labs/Paxeer-X-Network/modules/perps/types"
	sdk "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/types"
	"github.com/ethereum/go-ethereum/common"
)

type leaseSnapshot struct {
	owner  common.Address
	lease  QuoteLease
	orders []types.Order
}

// readMembers only reads the selected owner's current epoch. Closing an
// iterator before the first mutation also keeps the revoke path bounded.
func (k *Keeper) readMembers(ctx sdk.Context, a common.Address, l QuoteLease) ([]types.Order, error) {
	s := k.store(ctx)
	prefix := binary.BigEndian.AppendUint64(leaseKey(members, a), l.Epoch)
	it := sdk.KVStorePrefixIterator(s, prefix)
	defer it.Close()
	orders := make([]types.Order, 0, l.Count)
	for ; it.Valid(); it.Next() {
		if len(orders) >= int(l.Count) || len(it.Key()) != len(prefix)+32 || len(it.Value()) != 0 {
			return nil, errLeaseState
		}
		id := wordOf(it.Key()[len(prefix):])
		o, err := k.GetOrder(ctx, *id)
		if err != nil || o.Account != a || !o.Taggable() {
			return nil, errLeaseState
		}
		e, err := k.GetQuoteEpoch(ctx, *id)
		if err != nil || e != l.Epoch || !s.Has(types.AccountOrderKey(a, *id)) || !s.Has(types.ExpiryKey(o.Deadline, *id)) ||
			!bytes.Equal(s.Get(types.CloidKey(a, o.MarketID, o.Cloid)), wordBytes(*id)) || !bytes.Equal(s.Get(bookKey(o)), wordBytes(*id)) {
			return nil, errLeaseState
		}
		orders = append(orders, o)
	}
	if len(orders) != int(l.Count) {
		return nil, errLeaseState
	}
	return orders, nil
}

// Count both directions independently to catch orphan keys even when no
// lease is due. All scans have hard stops even on corrupt input.
func (k *Keeper) snapshotLeases(ctx sdk.Context) ([]leaseSnapshot, error) {
	n, m, err := k.QuoteCounts(ctx)
	if err != nil {
		return nil, err
	}
	s := k.store(ctx)
	for _, p := range [][]byte{members, tags} {
		it := sdk.KVStorePrefixIterator(s, p)
		count := 0
		for ; it.Valid() && count <= int(m); it.Next() {
			count++
		}
		it.Close()
		if count != int(m) {
			return nil, errLeaseState
		}
	}
	it := sdk.KVStorePrefixIterator(s, activeLeases)
	defer it.Close()
	var result []leaseSnapshot
	total := 0
	for ; it.Valid(); it.Next() {
		if len(result) >= int(n) || len(it.Key()) != 21 {
			return nil, errLeaseState
		}
		a := common.BytesToAddress(it.Key()[1:])
		l, err := k.GetQuoteLease(ctx, a)
		if err != nil || l.EndHeight == 0 || total+int(l.Count) > int(m) {
			return nil, errLeaseState
		}
		holder, ok, err := loadBookedAccount(s, a)
		if err != nil || !ok || !holder.Created || holder.OpenOrderCount < uint64(l.Count) {
			return nil, errLeaseState
		}
		orders, err := k.readMembers(ctx, a, l)
		if err != nil {
			return nil, err
		}
		total += len(orders)
		result = append(result, leaseSnapshot{a, l, orders})
	}
	if len(result) != int(n) || total != int(m) {
		return nil, errLeaseState
	}
	return result, nil
}

func (k *Keeper) drainLease(ctx sdk.Context, snap leaseSnapshot, reason uint8) ([]types.EventRecord, error) {
	events := make([]types.EventRecord, 0, len(snap.orders)+1)
	for _, o := range snap.orders {
		if reason == 3 {
			event, err := k.CancelOrder(ctx, snap.owner, o.ID)
			if err != nil {
				return nil, err
			}
			events = append(events, event)
		} else {
			if err := k.withdrawOrder(ctx, o, types.OrderStatusExpired); err != nil {
				return nil, err
			}
			events = append(events, types.EventRecord{Name: types.EventOrderExpired, Args: []any{o.ID.ToBig(), snap.owner, new(big.Int).SetUint64(o.MarketID)}})
		}
	}
	n, m, err := k.QuoteCounts(ctx)
	if err != nil || n == 0 || n == 1 && m != 0 {
		return nil, errLeaseState
	}
	s := k.store(ctx)
	s.Delete(leaseKey(activeLeases, snap.owner))
	setCounts(s, n-1, m)
	return append(events, types.EventRecord{Name: "QuoteLeaseEnded", Args: []any{snap.owner, snap.lease.Epoch, reason, snap.lease.Count}}), nil
}

func (k *Keeper) RevokeQuoteLease(ctx sdk.Context, a common.Address, epoch uint64) ([]types.EventRecord, error) {
	if err := k.leaseReady(ctx); err != nil {
		return nil, err
	}
	l, err := k.GetQuoteLease(ctx, a)
	if err != nil {
		return nil, err
	}
	if epoch == 0 || epoch != l.Epoch {
		return nil, ErrLeaseInactive
	}
	if l.EndHeight == 0 {
		return nil, nil
	}
	if !l.Active(ctx) {
		return nil, ErrLeaseInactive
	}
	orders, err := k.readMembers(ctx, a, l)
	if err != nil {
		return nil, err
	}
	c, write := ctx.CacheContext()
	events, err := k.drainLease(c, leaseSnapshot{a, l, orders}, 3)
	if err != nil {
		return nil, err
	}
	write()
	return events, nil
}

// BeginQuotes is run after EVM receipt initialization, before activity zero.
// The marker belongs to the same cache as all withdrawals and their receipt.
func (k *Keeper) BeginQuotes(ctx sdk.Context) error {
	if !k.QuoteRules(ctx) {
		return nil
	}
	if ctx.BlockHeight() < 1 || ctx.BlockTime().Unix() < 0 {
		return errLeaseState
	}
	h := uint64(ctx.BlockHeight())
	b := k.store(ctx).Get(leaseHeight)
	if len(b) != 8 {
		return errLeaseState
	}
	last := binary.BigEndian.Uint64(b)
	if last == h {
		return nil
	}
	if last != 0 && last != h-1 {
		return errLeaseState
	}
	c, write := ctx.CacheContext()
	snaps, err := k.snapshotLeases(c)
	if err != nil {
		return err
	}
	var records []types.EventRecord
	for _, snap := range snaps {
		if snap.lease.Active(c) {
			continue
		}
		reason := uint8(1)
		if h < snap.lease.EndHeight {
			reason = 2
		}
		events, err := k.drainLease(c, snap, reason)
		if err != nil {
			return err
		}
		records = append(records, events...)
	}
	if len(records) > 0 {
		header := types.EventRecord{Name: "QuoteExpiryPass", Args: []any{h, uint32(len(records))}}
		if err := k.WriteEndBlockReceipt(c, append([]types.EventRecord{header}, records...)); err != nil {
			return err
		}
	}
	k.store(c).Set(leaseHeight, binary.BigEndian.AppendUint64(nil, h))
	write()
	return nil
}

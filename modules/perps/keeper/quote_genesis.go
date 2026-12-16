package keeper

import (
	"encoding/binary"

	"github.com/Sidiora-Labs/Paxeer-X-Network/modules/perps/types"
	sdk "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/types"
	"github.com/ethereum/go-ethereum/common"
)

// MigrateQuotes initializes V2 in the existing store without scanning V1.
func (k *Keeper) MigrateQuotes(ctx sdk.Context) error {
	s := k.store(ctx)
	it := s.Iterator(leaseRules, []byte{0x37})
	if it.Valid() {
		it.Close()
		return errLeaseState
	}
	it.Close()
	if ctx.BlockHeight() < 1 {
		return errLeaseState
	}
	k.EnablePull(ctx)
	k.initQuotes(ctx, &types.QuoteGenesis{Version: 2, ActivationHeight: uint64(ctx.BlockHeight())})
	return nil
}

func (k *Keeper) initQuotes(ctx sdk.Context, q *types.QuoteGenesis) {
	if q == nil {
		return
	}
	s := k.store(ctx)
	s.Set(leaseRules, binary.BigEndian.AppendUint64([]byte{2}, q.ActivationHeight))
	s.Set(leaseHeight, binary.BigEndian.AppendUint64(nil, q.LastHeight))
	var n, m uint16
	for _, a := range q.Accounts {
		b := binary.BigEndian.AppendUint64(nil, a.Epoch)
		s.Set(leaseKey(lastEpoch, a.Owner), b)
		if a.EndHeight == 0 {
			continue
		}
		writeLease(s, a.Owner, QuoteLease{a.Epoch, a.EndHeight, a.EndUnix, uint16(len(a.Orders))})
		n++
		for _, id := range a.Orders {
			s.Set(memberKey(a.Owner, a.Epoch, id), []byte{})
			s.Set(tagKey(id), b)
			m++
		}
	}
	setCounts(s, n, m)
}

func (k *Keeper) exportQuotes(ctx sdk.Context) (*types.QuoteGenesis, error) {
	s := k.store(ctx)
	if !k.QuoteRules(ctx) {
		return nil, nil
	}
	snaps, err := k.snapshotLeases(ctx)
	if err != nil {
		return nil, err
	}
	b := s.Get(leaseHeight)
	if len(b) != 8 {
		return nil, errLeaseState
	}
	q := &types.QuoteGenesis{Version: 2, ActivationHeight: binary.BigEndian.Uint64(s.Get(leaseRules)[1:]), LastHeight: binary.BigEndian.Uint64(b)}
	it := sdk.KVStorePrefixIterator(s, lastEpoch)
	defer it.Close()
	for ; it.Valid(); it.Next() {
		if len(it.Key()) != 21 {
			return nil, errLeaseState
		}
		a := common.BytesToAddress(it.Key()[1:])
		holder, ok, err := loadBookedAccount(s, a)
		if err != nil || !ok || !holder.Created {
			return nil, errLeaseState
		}
		l, err := k.GetQuoteLease(ctx, a)
		if err != nil {
			return nil, err
		}
		item := types.QuoteAccount{Owner: a, Epoch: l.Epoch, EndHeight: l.EndHeight, EndUnix: l.EndUnix}
		if l.EndHeight != 0 {
			if l.EndHeight <= q.LastHeight || l.EndHeight-q.LastHeight > 10 || len(snaps) == 0 || snaps[0].owner != a {
				return nil, errLeaseState
			}
			for _, o := range snaps[0].orders {
				item.Orders = append(item.Orders, o.ID)
			}
			snaps = snaps[1:]
		}
		q.Accounts = append(q.Accounts, item)
	}
	if len(snaps) > 0 {
		return nil, errLeaseState
	}
	return q, nil
}

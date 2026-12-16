package keeper

import (
	"bytes"
	"encoding/binary"
	"errors"
	"math"

	"github.com/Sidiora-Labs/Paxeer-X-Network/modules/perps/types"
	sdk "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/types"
	"github.com/ethereum/go-ethereum/common"
	"github.com/holiman/uint256"
)

const (
	MaxQuoteLeases = types.MaxQuoteLeases
	MaxQuoteTags   = types.MaxQuoteTags
	MaxAccountTags = types.MaxAccountTags
)

var (
	ErrLeaseInactive = errors.New("quote lease inactive or mismatched")
	ErrCapacity      = errors.New("quote capacity exhausted")
	errLeaseState    = errors.New("inconsistent quote lease state")
	leaseRules       = []byte{0x30}
	leaseHeight      = []byte{0x31}
	leaseCounts      = []byte{0x32}
	lastEpoch        = []byte{0x33}
	activeLeases     = []byte{0x34}
	members          = []byte{0x35}
	tags             = []byte{0x36}
)

type QuoteLease struct {
	Epoch, EndHeight, EndUnix uint64
	Count                     uint16
}

func (l QuoteLease) Active(ctx sdk.Context) bool {
	return ctx.BlockHeight() >= 0 && ctx.BlockTime().Unix() >= 0 && uint64(ctx.BlockHeight()) < l.EndHeight && uint64(ctx.BlockTime().Unix()) < l.EndUnix
}

func leaseKey(prefix []byte, owner common.Address) []byte { return append(prefix, owner[:]...) }
func memberKey(owner common.Address, epoch uint64, id uint256.Int) []byte {
	return append(binary.BigEndian.AppendUint64(leaseKey(members, owner), epoch), wordBytes(id)...)
}

func tagKey(id uint256.Int) []byte { return append(tags, wordBytes(id)...) }
func writeLease(s sdk.KVStore, a common.Address, l QuoteLease) {
	b := binary.BigEndian.AppendUint64(nil, l.Epoch)
	b = binary.BigEndian.AppendUint64(b, l.EndHeight)
	b = binary.BigEndian.AppendUint64(b, l.EndUnix)
	s.Set(leaseKey(activeLeases, a), binary.BigEndian.AppendUint16(b, l.Count))
}

func setCounts(s sdk.KVStore, n, m uint16) {
	s.Set(leaseCounts, binary.BigEndian.AppendUint16(binary.BigEndian.AppendUint16(nil, n), m))
}

// QuoteCounts returns active accounts and live tags, in that order.
func (k *Keeper) QuoteCounts(ctx sdk.Context) (uint16, uint16, error) {
	b := k.store(ctx).Get(leaseCounts)
	if len(b) != 4 {
		return 0, 0, errLeaseState
	}
	n, m := binary.BigEndian.Uint16(b), binary.BigEndian.Uint16(b[2:])
	if n > MaxQuoteLeases || m > MaxQuoteTags || n == 0 && m != 0 {
		return 0, 0, errLeaseState
	}
	return n, m, nil
}

// QuoteRules reads the version of this layer, including historical contexts.
// The activation probe must not add metered reads to pre-fork transactions.
func (k *Keeper) QuoteRules(ctx sdk.Context) bool {
	b := k.store(ctx.WithGasMeter(sdk.NewInfiniteGasMeter(1, 1))).Get(leaseRules)
	if b == nil {
		return false
	}
	if len(b) != 9 || b[0] != 2 {
		panic(errLeaseState)
	}
	return ctx.BlockHeight() >= 0 && uint64(ctx.BlockHeight()) >= binary.BigEndian.Uint64(b[1:])
}

func (k *Keeper) leaseReady(ctx sdk.Context) error {
	if !k.QuoteRules(ctx) || ctx.BlockHeight() < 1 || ctx.BlockTime().Unix() < 0 || !bytes.Equal(k.store(ctx).Get(leaseHeight), binary.BigEndian.AppendUint64(nil, uint64(ctx.BlockHeight()))) {
		return errLeaseState
	}
	return nil
}

func (k *Keeper) GetQuoteLease(ctx sdk.Context, a common.Address) (QuoteLease, error) {
	s := k.store(ctx)
	var l QuoteLease
	if b := s.Get(leaseKey(lastEpoch, a)); b != nil {
		if len(b) != 8 || binary.BigEndian.Uint64(b) == 0 {
			return l, errLeaseState
		}
		l.Epoch = binary.BigEndian.Uint64(b)
	}
	b := s.Get(leaseKey(activeLeases, a))
	if b == nil {
		return l, nil
	}
	if len(b) != 26 || l.Epoch == 0 || binary.BigEndian.Uint64(b) != l.Epoch {
		return l, errLeaseState
	}
	l.EndHeight = binary.BigEndian.Uint64(b[8:])
	l.EndUnix = binary.BigEndian.Uint64(b[16:])
	l.Count = binary.BigEndian.Uint16(b[24:])
	if l.Count > MaxAccountTags || l.EndHeight == 0 || l.EndUnix == 0 {
		return l, errLeaseState
	}
	return l, nil
}

func (k *Keeper) GetQuoteEpoch(ctx sdk.Context, id uint256.Int) (uint64, error) {
	b := k.store(ctx).Get(tagKey(id))
	if b == nil {
		return 0, nil
	}
	if len(b) != 8 || binary.BigEndian.Uint64(b) == 0 {
		return 0, errLeaseState
	}
	return binary.BigEndian.Uint64(b), nil
}

// SetQuoteLease compares the signed epoch and prior height before either
// allocating the next epoch or extending the existing lease in place.
func (k *Keeper) SetQuoteLease(ctx sdk.Context, a common.Address, epoch, expectedEnd, anchor, end, unix uint64) (QuoteLease, error) {
	var zero QuoteLease
	if err := k.leaseReady(ctx); err != nil {
		return zero, err
	}
	if err := k.CheckPause(ctx, "setQuoteLease"); err != nil {
		return zero, err
	}
	s := k.store(ctx)
	holder, ok, err := loadBookedAccount(s, a)
	if err != nil {
		return zero, err
	}
	if !ok || !holder.Created {
		return zero, types.ErrNoAccount
	}
	h, t := uint64(ctx.BlockHeight()), uint64(ctx.BlockTime().Unix())
	if anchor > math.MaxUint64-10 || t > math.MaxUint64-6 {
		return zero, types.ErrOverflow
	}
	if anchor > h || h-anchor > 2 || end <= h || end > anchor+10 || unix <= t || unix > t+6 {
		return zero, types.ErrInvalidParams
	}
	l, err := k.GetQuoteLease(ctx, a)
	if err != nil {
		return zero, err
	}
	if epoch != l.Epoch || expectedEnd != l.EndHeight {
		return zero, ErrLeaseInactive
	}
	if expectedEnd == 0 {
		if epoch == math.MaxUint64 {
			return zero, types.ErrOverflow
		}
		n, m, err := k.QuoteCounts(ctx)
		if err != nil {
			return zero, err
		}
		if n == MaxQuoteLeases {
			return zero, ErrCapacity
		}
		l.Epoch++
		s.Set(leaseKey(lastEpoch, a), binary.BigEndian.AppendUint64(nil, l.Epoch))
		setCounts(s, n+1, m)
	} else if !l.Active(ctx) || end <= expectedEnd || unix < l.EndUnix {
		return zero, ErrLeaseInactive
	}
	l.EndHeight, l.EndUnix = end, unix
	writeLease(s, a, l)
	return l, nil
}

func validateQuote(p OrderParams, now uint64) error {
	if p.OrderType != uint8(types.OrderTypeLimit) || p.TimeInForce != uint8(types.TimeInForcePostOnly) ||
		p.Cloid == ([16]byte{}) || p.Deadline <= now || !p.TriggerPrice.IsZero() ||
		!p.AcceptablePrice.IsZero() || !p.TakeProfitPrice.IsZero() ||
		!p.StopLossPrice.IsZero() || !p.SizeBase.IsZero() {
		return types.ErrInvalidParams
	}
	return nil
}

func (k *Keeper) PlaceLeasedOrder(ctx sdk.Context, a common.Address, p OrderParams, epoch uint64) (PlaceResult, error) {
	var zero PlaceResult
	if err := k.leaseReady(ctx); err != nil {
		return zero, err
	}
	if err := k.CheckPause(ctx, "placeLeasedOrder"); err != nil {
		return zero, err
	}
	l, err := k.GetQuoteLease(ctx, a)
	if err != nil {
		return zero, err
	}
	if epoch == 0 || l.Epoch != epoch || !l.Active(ctx) {
		return zero, ErrLeaseInactive
	}
	if err := validateQuote(p, uint64(ctx.BlockTime().Unix())); err != nil {
		return zero, err
	}
	n, m, err := k.QuoteCounts(ctx)
	if err != nil {
		return zero, err
	}
	if n == 0 || m < l.Count {
		return zero, errLeaseState
	}
	if l.Count == MaxAccountTags || m == MaxQuoteTags {
		return zero, ErrCapacity
	}
	c, write := ctx.CacheContext()
	r, err := k.placeOrder(c, a, p)
	if err != nil {
		return zero, err
	}
	s := k.store(c)
	key := memberKey(a, epoch, r.OrderID)
	if s.Has(key) || s.Has(tagKey(r.OrderID)) || len(r.Fills) != 0 {
		return zero, errLeaseState
	}
	s.Set(key, []byte{})
	s.Set(tagKey(r.OrderID), binary.BigEndian.AppendUint64(nil, epoch))
	l.Count++
	writeLease(s, a, l)
	setCounts(s, n, m+1)
	r.Events = append(r.Events, types.EventRecord{Name: "QuoteTagged", Args: []any{r.OrderID.ToBig(), a, epoch}})
	write()
	return r, nil
}

func (k *Keeper) releaseQuote(ctx sdk.Context, o types.Order) error {
	epoch, err := k.GetQuoteEpoch(ctx, o.ID)
	if err != nil || epoch == 0 {
		return err
	}
	s := k.store(ctx)
	l, err := k.GetQuoteLease(ctx, o.Account)
	key := memberKey(o.Account, epoch, o.ID)
	if err != nil || l.Epoch != epoch || l.Count == 0 || !s.Has(key) {
		return errLeaseState
	}
	n, m, err := k.QuoteCounts(ctx)
	if err != nil || n == 0 || m < l.Count {
		return errLeaseState
	}
	s.Delete(key)
	s.Delete(tagKey(o.ID))
	l.Count--
	writeLease(s, o.Account, l)
	setCounts(s, n, m-1)
	return nil
}

func (k *Keeper) executableQuote(ctx sdk.Context, o types.Order) (bool, error) {
	e, err := k.GetQuoteEpoch(ctx, o.ID)
	if err != nil || e == 0 {
		return e == 0, err
	}
	l, err := k.GetQuoteLease(ctx, o.Account)
	if err != nil || l.Epoch != e || !l.Active(ctx) || l.Count == 0 || !o.Taggable() || !k.store(ctx).Has(memberKey(o.Account, e, o.ID)) {
		return false, errLeaseState
	}
	return o.Deadline >= uint64(ctx.BlockTime().Unix()), nil
}

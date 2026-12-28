package quoter

import (
	"context"
	"math/big"
	"time"

	"github.com/ethereum/go-ethereum"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/core/types"
)

// Keep only completed log ranges. A restart reconstructs them from the node.
// The archive baseline is the last committed block at or before now - 24h.
type lossHistory struct {
	floor         uint64
	from, through uint64
	flows         []cashFlow
}

type cashFlow struct {
	height uint64
	amount *big.Int
}

func (r *RPC) accountResult(ctx context.Context, reset *accountPoint, maxAge time.Duration) (accountPoint, *big.Int, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	var point accountPoint
	if err := r.settle(ctx); err != nil {
		return point, nil, err
	}
	head, err := r.client.HeaderByNumber(ctx, nil)
	if err != nil || !head.Number.IsUint64() || head.Time < 86400 {
		return point, nil, errGuardState
	}
	point.Height = head.Number.Uint64()
	point.Time = time.Unix(int64(head.Time), 0).UTC()
	cutoff := point.Time.Add(-24 * time.Hour)
	var base accountPoint
	if reset != nil && reset.Time.After(cutoff) {
		if reset.Height > point.Height || reset.Time.After(point.Time) {
			return point, nil, errGuardState
		}
		base = *reset
	} else {
		past, err := r.historyBlock(ctx, head, uint64(cutoff.Unix()))
		if err != nil {
			return point, nil, err
		}
		base.Height = past.Number.Uint64()
		base.Equity, err = r.indexEquity(ctx, past, maxAge)
		if err != nil {
			return point, nil, err
		}
	}
	flow, err := r.netFlows(ctx, base.Height+1, point.Height)
	if err != nil {
		return point, nil, err
	}
	point.Equity, err = r.indexEquity(ctx, head, maxAge)
	if err != nil {
		return point, nil, err
	}
	result := new(big.Int).Sub(point.Equity, base.Equity)
	return point, result.Sub(result, flow), nil
}

func (r *RPC) historyBlock(ctx context.Context, head *types.Header, cutoff uint64) (*types.Header, error) {
	high := head.Number.Uint64()
	low := max(uint64(1), r.history.floor)
	read := func(height uint64) (*types.Header, error) {
		n := new(big.Int).SetUint64(height)
		h, err := r.client.HeaderByNumber(ctx, n)
		if err != nil || h.Number.Cmp(n) != 0 || h.Time == 0 {
			return nil, errGuardState
		}
		return h, nil
	}
	if low >= high {
		return nil, errGuardState
	}
	best, err := read(low)
	if err != nil || best.Time > cutoff {
		return nil, errGuardState
	}
	// Gallop forward from the previous floor to bracket the new boundary.
	for step := uint64(1); low+step < high; step *= 2 {
		h, err := read(low + step)
		if err != nil {
			return nil, err
		}
		if h.Time > cutoff {
			high = low + step
			break
		}
		low += step
		best = h
	}
	for low+1 < high {
		mid := low + (high-low)/2
		h, err := read(mid)
		if err != nil {
			return nil, err
		}
		if h.Time <= cutoff {
			low, best = mid, h
		} else {
			high = mid
		}
	}
	r.history.floor = low
	return best, nil
}

// AccountMargin already includes fees, deficits, realized trades and unsettled
// funding. Replace only the signed mark component, using keeper floor division
// on each leg so the (integer USD) cost basis cancels exactly.
func indexAdjustment(p *positionTuple, mark, index *big.Int) *big.Int {
	size := clone(p.SizeBase)
	if !p.IsLong {
		size.Neg(size)
	}
	value := func(price *big.Int) *big.Int { return new(big.Int).Div(new(big.Int).Mul(size, price), unit) }
	return new(big.Int).Sub(value(index), value(mark))
}

func (r *RPC) indexEquity(ctx context.Context, h *types.Header, maxAge time.Duration) (*big.Int, error) {
	at := h.Number
	var a, positions []any
	reads := []func(context.Context) error{
		r.read(at, &a, venueABI, venueAddress, "getAccount", r.account),
		r.read(at, &positions, venueABI, venueAddress, "getUserPositionIds", r.account),
	}
	if err := readWave(ctx, r.openReadLimit(), reads); err != nil {
		return nil, err
	}
	account := tuple[accountTuple](a)
	ids := positions[0].([]*big.Int)
	if !account.PositionCount.IsUint64() || account.PositionCount.Uint64() != uint64(len(ids)) {
		return nil, errGuardState
	}
	details := make([][]any, len(ids))
	reads = nil
	for i, id := range ids {
		reads = append(reads, r.read(at, &details[i], venueABI, venueAddress, "getPositionDetails", id))
	}
	if err := readWave(ctx, r.openReadLimit(), reads); err != nil {
		return nil, err
	}
	marks, prices := make([][]any, len(ids)), make([][]any, len(ids))
	seen := map[uint64]bool{}
	reads = nil
	for i, id := range ids {
		p := tuple[positionTuple](details[i])
		if p.User != r.account || p.PositionId.Cmp(id) != 0 || !valid(p.SizeBase) || !p.MarketId.IsUint64() || seen[p.MarketId.Uint64()] {
			return nil, errGuardState
		}
		seen[p.MarketId.Uint64()] = true
		reads = append(reads, r.read(at, &marks[i], venueABI, venueAddress, "getMarkPriceDetails", p.MarketId), r.read(at, &prices[i], feedABI, feedAddress, "getPrice", p.MarketId))
	}
	if err := readWave(ctx, r.openReadLimit(), reads); err != nil {
		return nil, err
	}
	equity := clone(account.EquityUsd)
	for i, m := range marks {
		mark, index := m[0].(*big.Int), m[1].(*big.Int)
		feed := tuple[priceTuple](prices[i])
		block := time.Unix(int64(h.Time), 0)
		price := Price{Mark: mark, Index: index, Time: time.UnixMilli(int64(feed.TimestampMs)), BlockTime: block, Fresh: feed.Fresh && m[3].(bool)}
		if !valid(mark) || !price.fresh(block, maxAge) || feed.IndexPrice.Cmp(index) != 0 {
			return nil, errGuardState
		}
		equity.Add(equity, indexAdjustment(tuple[positionTuple](details[i]), mark, index))
	}
	return equity, nil
}

var depositID = venueABI.Events["CollateralDeposited"].ID
var withdrawalID = venueABI.Events["CollateralWithdrawn"].ID
var transferID = venueABI.Events["CollateralTransferred"].ID

func externalFlow(account common.Address, l types.Log) (*big.Int, error) {
	if l.Address != venueAddress || l.Removed || len(l.Topics) < 2 {
		return nil, errGuardState
	}
	who := common.BytesToHash(account.Bytes())
	var credit, debit bool
	switch l.Topics[0] {
	case depositID, withdrawalID:
		if len(l.Topics) != 2 || len(l.Data) != 64 {
			return nil, errGuardState
		}
		credit = l.Topics[1] == who && l.Topics[0] == depositID
		debit = l.Topics[1] == who && l.Topics[0] == withdrawalID
	case transferID:
		if len(l.Topics) != 3 || len(l.Data) != 32 {
			return nil, errGuardState
		}
		credit, debit = l.Topics[2] == who, l.Topics[1] == who
	default:
		return nil, errGuardState
	}
	if credit == debit {
		return new(big.Int), nil
	}
	amount := new(big.Int).SetBytes(l.Data[:32])
	amount.Mul(amount, big.NewInt(1_000_000_000_000)) // six-decimal USDL
	if debit {
		amount.Neg(amount)
	}
	return amount, nil
}

func (r *RPC) netFlows(ctx context.Context, from, to uint64) (*big.Int, error) {
	c := &r.history
	if c.from == 0 || from < c.from || c.through < from-1 || c.through > to {
		c.flows = nil
		c.through = from - 1
	}
	c.from = from
	for c.through < to {
		first, last := c.through+1, to
		if last-c.through > 2000 {
			last = c.through + 2000
		}
		logs, err := r.client.FilterLogs(ctx, ethereum.FilterQuery{FromBlock: new(big.Int).SetUint64(first), ToBlock: new(big.Int).SetUint64(last), Addresses: []common.Address{venueAddress}, Topics: [][]common.Hash{{depositID, withdrawalID, transferID}}})
		if err != nil || logs == nil {
			return nil, errGuardState
		}
		var page []cashFlow
		for _, l := range logs {
			amount, err := externalFlow(r.account, l)
			if err != nil || l.BlockNumber < first || l.BlockNumber > last {
				return nil, errGuardState
			}
			if amount.Sign() != 0 {
				page = append(page, cashFlow{l.BlockNumber, amount})
			}
		}
		c.flows = append(c.flows, page...)
		c.through = last
	}
	kept := c.flows[:0]
	total := new(big.Int)
	for _, flow := range c.flows {
		if flow.height >= from {
			kept = append(kept, flow)
			total.Add(total, flow.amount)
		}
	}
	c.flows = kept
	return total, nil
}

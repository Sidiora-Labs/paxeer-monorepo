package quoter

import (
	"context"
	"math/big"
	"sort"
	"time"

	"github.com/ethereum/go-ethereum"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/core/types"
)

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

// Commit a page only after validating every event. The journal contains
// only blocks with net external flows for this account, in height order.
func (r *RPC) scanFlows(ctx context.Context, record *lossRecord, through, to uint64) error {
	for through < to {
		first, last := through+1, minHeight(through+2000, to)
		logs, err := r.client.FilterLogs(ctx, ethereum.FilterQuery{FromBlock: new(big.Int).SetUint64(first), ToBlock: new(big.Int).SetUint64(last), Addresses: []common.Address{venueAddress}, Topics: [][]common.Hash{{depositID, withdrawalID, transferID}}})
		if err != nil || logs == nil {
			return errGuardState
		}
		sort.Slice(logs, func(i, j int) bool { return logs[i].BlockNumber < logs[j].BlockNumber })
		for _, l := range logs {
			amount, err := externalFlow(r.account, l)
			if err != nil || l.BlockNumber < first || l.BlockNumber > last {
				return errGuardState
			}
			if amount.Sign() == 0 {
				continue
			}
			n := len(record.Changes)
			if n > 0 && record.Changes[n-1].Height == l.BlockNumber {
				change := &record.Changes[n-1]
				change.Amount.Add(change.Amount, amount)
			} else {
				if n >= maxChanges {
					return errGuardState
				}
				record.Changes = append(record.Changes, flowChange{l.BlockNumber, amount})
			}
		}
		through = last
	}
	return nil
}

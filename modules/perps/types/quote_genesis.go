package types

import (
	"math"

	"github.com/ethereum/go-ethereum/common"
	"github.com/holiman/uint256"
)

const (
	MaxQuoteLeases = 64
	MaxQuoteTags   = 256
	MaxAccountTags = 200
)

// QuoteGenesis is absent on V1. Member IDs are authoritative. Rebuild the
// reverse index and all counts on import, never infer tags from orders.
type QuoteGenesis struct {
	ActivationHeight uint64         `json:"activation_height"`
	Version          uint64         `json:"version"`
	LastHeight       uint64         `json:"last_height"`
	Accounts         []QuoteAccount `json:"accounts"`
}

type QuoteAccount struct {
	Owner     common.Address `json:"owner"`
	Epoch     uint64         `json:"epoch"`
	EndHeight uint64         `json:"end_height"`
	EndUnix   uint64         `json:"end_unix"`
	Orders    []uint256.Int  `json:"orders"`
}

func (o Order) Taggable() bool {
	return o.Status == OrderStatusResting && o.Type == OrderTypeLimit &&
		o.TimeInForce == TimeInForcePostOnly && o.Cloid != ([16]byte{}) && o.Deadline != 0 &&
		o.FilledBase.Lt(&o.SizeBase) && o.TakeProfitPrice.IsZero() && o.StopLossPrice.IsZero() &&
		o.AcceptablePrice.IsZero() && o.TriggerPrice.Eq(&o.LimitPrice)
}

func (idx genesisIndex) validateQuotes(gs GenesisState) error {
	q := gs.Quotes
	if gs.PullV2 != (q != nil) {
		return invalidGenesis("inconsistent perps V2 rules")
	}
	if q == nil {
		return nil
	}
	if q.Version != 2 || q.ActivationHeight == 0 || q.ActivationHeight > math.MaxInt64 ||
		q.LastHeight > math.MaxInt64 || q.LastHeight != 0 && q.LastHeight < q.ActivationHeight ||
		q.LastHeight == 0 && len(q.Accounts) != 0 {
		return invalidGenesis("unknown quote version")
	}
	seen := make(map[common.Address]bool)
	ids := make(map[uint256.Int]bool)
	n := 0
	for _, a := range q.Accounts {
		if !idx.accounts[a.Owner].Created || seen[a.Owner] || a.Epoch == 0 {
			return invalidGenesis("invalid quote owner or epoch")
		}
		seen[a.Owner] = true
		if a.EndHeight == 0 {
			if a.EndUnix != 0 || len(a.Orders) != 0 {
				return invalidGenesis("retired epoch with active data")
			}
			continue
		}
		n++
		if n > MaxQuoteLeases || len(a.Orders) > MaxAccountTags || a.EndHeight <= q.LastHeight || a.EndHeight-q.LastHeight > 10 || a.EndUnix == 0 {
			return invalidGenesis("invalid quote lease")
		}
		for _, id := range a.Orders {
			o, ok := idx.orders[id]
			if !ok || ids[id] || len(ids) >= MaxQuoteTags || o.Account != a.Owner || !o.Taggable() {
				return invalidGenesis("invalid quote tag")
			}
			ids[id] = true
		}
	}
	return nil
}

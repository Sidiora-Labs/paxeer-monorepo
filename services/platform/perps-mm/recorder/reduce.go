package recorder

import (
	"fmt"
	"maps"
	"math/big"
	"reflect"
	"strconv"

	c "github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/contract"
)

type State struct {
	Head   Head
	Orders map[string]Order
	Rules  string
	Keeper Fields
	Digest string
}

func (s State) check() error {
	if s.Orders == nil || s.Head.Hash == "" {
		return ErrEvidence
	}
	priority := map[uint64]bool{}
	for id, o := range s.Orders {
		if !o.valid() || o.ID != id || o.Status > resting || priority[o.Sequence] {
			return fmt.Errorf("%w: invalid checkpoint order %s", ErrEvidence, id)
		}
		priority[o.Sequence] = true
	}
	return nil
}

func Checksum(orders map[string]Order) string { return digest(orders) }

func Reduce(s State, b Capture) (Batch, error) {
	if err := s.check(); err != nil {
		return Batch{}, err
	}
	block, requests, err := b.block()
	if err != nil {
		return Batch{}, err
	}
	h := block.Head
	if h.Height != s.Head.Height+1 || h.Parent != s.Head.Hash || h.Unix < s.Head.Unix {
		return Batch{}, ErrFork
	}
	e := b.Evidence
	if (s.Rules != e.Rules || h.Unix/86400 != s.Head.Unix/86400) && len(e.Keeper) == 0 {
		return Batch{}, fmt.Errorf("%w: missing keeper checkpoint", ErrEvidence)
	}
	var records []Record
	emit := func(r Record) { r.Clock = e.Clock; records = append(records, r) }
	emit(Record{Block: &block})
	emitRequests := func(through uint64) {
		for len(requests) > 0 && requests[0].At.Tx <= through {
			emit(Record{Lifecycle: &requests[0]})
			requests = requests[1:]
		}
	}
	events := make([]any, len(b.Logs))
	for i, l := range b.Logs {
		events[i], err = decode(l)
		if err != nil {
			return Batch{}, fmt.Errorf("log %d: %w", l.LogIndex, err)
		}
	}
	after := map[string]Order{}
	for id, raw := range b.Details {
		o, err := detail(id, raw)
		if err != nil {
			return Batch{}, err
		}
		after[id] = o
	}
	amounts, err := exact(events, b, s.Orders, after)
	if err != nil {
		return Batch{}, err
	}
	work := maps.Clone(s.Orders)
	placed := map[string]uint64{}
	triggered := map[string]bool{}
	delta := func(at Location, reason string, o Order) {
		work[o.ID] = o
		emit(Record{Book: &Book{At: at, Reason: reason, Order: &o}})
	}
	for i, x := range events {
		l := b.Logs[i]
		emitRequests(uint64(l.TransactionIndex))
		at := Location{h.Height, h.Hash, uint64(l.TransactionIndex), uint64(l.LogIndex), 0}
		life := Lifecycle{At: at, Name: reflect.TypeOf(x).Name(), Fields: fields(x)}
		if amounts[i] != nil {
			life.ExactBase = amounts[i].String()
		}
		emit(Record{Lifecycle: &life})
		ids := orderIDs(x)
		if len(ids) == 0 {
			continue
		}
		id := ids[0]
		end, ok := after[id]
		if !ok {
			return Batch{}, fmt.Errorf("%w: missing detail %s", ErrEvidence, id)
		}
		o, exists := work[id]
		at.Sub = 1
		switch event := x.(type) {
		case c.OrderPlaced:
			if exists {
				return Batch{}, ErrEvidence
			}
			o = end
			if raw, ok := e.Initial[id]; ok {
				o, err = detail(id, raw)
				if err != nil {
					return Batch{}, err
				}
			}
			if o.Owner != Participant(event.User) || o.Buy != event.IsLong || o.Market != event.MarketId.String() || o.Type != event.OrderType || o.Trigger != event.TriggerPrice.String() {
				return Batch{}, ErrEvidence
			}
			if o.Type <= 1 {
				usd, err := c.MarkedUSD(num(o.Size), num(o.Limit))
				if err != nil || usd.Cmp(event.SizeUsd) != 0 {
					return Batch{}, ErrAmbiguous
				}
			}
			o.Status = resting
			if o.Type != 0 && o.Type != 4 {
				o.Status = waiting
			}
			o.Filled = "0"
			o.Remaining = o.Size
			placed[id] = at.Tx
			delta(at, "placed", o)
		case c.OrderOptions:
			if tx, ok := placed[id]; !ok || tx != at.Tx || o.Limit != event.LimitPrice.String() || o.Acceptable != event.AcceptablePrice.String() || o.ReduceOnly != event.ReduceOnly || o.TIF != event.TimeInForce || o.Deadline != event.Deadline || o.ClientID != fmt.Sprintf("%x", event.Cloid) {
				return Batch{}, ErrEvidence
			}
			delete(placed, id)
		case c.OrderTriggered:
			if !exists || o.Status != waiting || event.MarketId.String() != o.Market || triggered[id] {
				return Batch{}, ErrEvidence
			}
			triggered[id] = true
			if o.Type == 1 && end.Status != cancelled && end.Sequence <= o.Sequence {
				return Batch{}, ErrAmbiguous
			}
			o.Status = resting
			o.Sequence = end.Sequence
			delta(at, "triggered", o)
		case c.OrderCancelled, c.OrderExpired:
			if !exists || o.Status > resting {
				return Batch{}, ErrEvidence
			}
			reason := "expired"
			if v, ok := x.(c.OrderExpired); ok {
				if o.Deadline == 0 || o.Deadline >= h.Unix || o.Owner != Participant(v.User) || o.Market != v.MarketId.String() {
					return Batch{}, ErrEvidence
				}
				o.Status = expired
			} else {
				if o.Owner != Participant(x.(c.OrderCancelled).User) {
					return Batch{}, ErrEvidence
				}
				o.Status = cancelled
				reason = e.Reasons[strconv.FormatUint(at.Log, 10)]
				if reason == "" {
					reason = "cancelled:unknown"
				}
			}
			delta(at, reason, o)
		case c.OrderExecuted:
			if !exists || !positive(o.Filled) {
				return Batch{}, ErrEvidence
			}
		case c.Fill:
			if event.Maker == event.Taker {
				return Batch{}, ErrEvidence
			}
			for j, key := range ids {
				order, ok := work[key]
				// liquidationClose admits an IOC without placement events. Require
				// the matching liquidation fact in this receipt before using its details.
				if j == 1 && !ok && liquidationTaker(after[key], events[i+1:], b.Logs[i+1:], at.Tx) {
					order = after[key]
					order.Status = resting
					order.Filled = "0"
					order.Remaining = order.Size
					ok = true
				}
				if _, pending := placed[key]; !ok || order.Status != resting || order.Market != event.MarketId.String() || pending {
					return Batch{}, ErrAmbiguous
				}
				if j == 0 && (order.Owner != Participant(event.Maker) || order.Buy == event.TakerIsLong || order.Limit != event.Price.String()) ||
					j == 1 && (order.Owner != Participant(event.Taker) || order.Buy != event.TakerIsLong) {
					return Batch{}, ErrEvidence
				}
				qty := amounts[i]
				remaining := new(big.Int).Sub(num(order.Remaining), qty)
				if remaining.Sign() < 0 {
					return Batch{}, ErrAmbiguous
				}
				order.Remaining = remaining.String()
				order.Filled = new(big.Int).Add(num(order.Filled), qty).String()
				if remaining.Sign() == 0 {
					order.Status = filled
				}
				at.Sub = uint64(j + 1)
				delta(at, "fill", order)
			}
		}
	}
	emitRequests(uint64(len(b.Body.Transactions)))
	if len(placed) > 0 || len(work) != len(after) {
		return Batch{}, fmt.Errorf("%w: unmatched placement or detail", ErrEvidence)
	}
	endAt := Location{Height: h.Height, Hash: h.Hash, Tx: uint64(len(b.Body.Transactions)) + 3}
	if n := len(b.Logs); n > 0 {
		endAt.Tx = max(endAt.Tx, uint64(b.Logs[n-1].TransactionIndex)+1)
	}
	for _, id := range keys(work) {
		got, want := work[id], after[id]
		if got != want && got.ReduceOnly && got.Filled == want.Filled && positive(want.Size) && num(got.Size).Cmp(num(want.Size)) > 0 {
			got.Size, got.Remaining = want.Size, want.Remaining
			endAt.Sub++
			delta(endAt, "shrink observed at audit", got)
		}
		if got != want {
			return Batch{}, fmt.Errorf("%w: detail mismatch %s", ErrEvidence, id)
		}
		if got.Status > resting {
			delete(work, id)
		}
	}
	depth, unknown, err := bands(work, e.Fair, e.House)
	if err != nil {
		return Batch{}, err
	}
	if e.Checksum == "" {
		unknown = append(unknown, "no independent book checksum")
	} else if Checksum(work) != e.Checksum {
		return Batch{}, fmt.Errorf("%w: keeper checksum", ErrEvidence)
	}
	if e.House == "" {
		unknown = append(unknown, "no house identity")
	}
	endAt.Sub++
	emit(Record{Book: &Book{At: endAt, Reason: "block depth", Depth: depth, Unknown: unknown, Checksum: e.Checksum}})
	emit(Record{Input: &Input{Source: "fair", Sequence: h.Height, Normalized: e.Fair}})
	// Optional complete account views are pinned to this capture. Count both
	// waiting and resting orders, including non-house owners.
	if e.Accounts != nil {
		counts := map[string]uint64{}
		for _, o := range work {
			counts[o.Owner]++
		}
		for _, owner := range keys(e.Accounts) {
			x, err := c.Venue.DecodeResult(c.GetAccountArgs{}, e.Accounts[owner])
			if err != nil {
				return Batch{}, fmt.Errorf("%w: account %s: %v", ErrEvidence, owner, err)
			}
			a := x.(c.GetAccountResult).State
			if owner == "" || !a.OpenOrderCount.IsUint64() || a.OpenOrderCount.Uint64() != counts[owner] {
				return Batch{}, fmt.Errorf("%w: account order count %s", ErrEvidence, owner)
			}
			delete(counts, owner)
			emit(Record{Input: &Input{Source: "getAccount", Sequence: h.Height, Provenance: Fields{"owner": owner}, Raw: fields(a)}})
			if owner == e.House {
				emit(Record{Portfolio: &Portfolio{Frame: h.Hash, Margin: Fields{"initial": a.InitialMarginUsd.String(), "maintenance": a.MaintenanceMarginUsd.String()}, EquityBridge: Fields{"equity": a.EquityUsd.String(), "collateral": a.Collateral.String(), "withdrawable": a.Withdrawable.String()}, Pending: Fields{"orders": a.OpenOrderCount.String()}}})
			}
		}
		if len(counts) != 0 || e.Accounts[e.House] == nil {
			return Batch{}, fmt.Errorf("%w: missing account", ErrEvidence)
		}
	}
	for _, r := range e.Extra {
		if r.Block != nil || r.Book != nil || r.Lifecycle != nil {
			return Batch{}, ErrEvidence
		}
		if r.Transaction != nil && r.Transaction.Inclusion != nil {
			a := r.Transaction.Inclusion
			if a.Hash != h.Hash || a.Height != h.Height || a.Tx >= uint64(len(block.Transactions)) || block.Transactions[a.Tx].Hash != r.Transaction.Hash || block.Transactions[a.Tx].From != r.Transaction.Account || block.Transactions[a.Tx].Nonce != r.Transaction.Nonce {
				return Batch{}, ErrEvidence
			}
		}
		records = append(records, r)
	}
	next := State{Head: h, Orders: work, Rules: e.Rules, Keeper: e.Keeper}
	if err := next.check(); err != nil {
		return Batch{}, err
	}
	batch := Batch{Records: records, Checkpoint: &next}
	if err := batch.validate(); err != nil {
		return Batch{}, err
	}
	next.Digest = digest(struct {
		Previous string
		Batch    Batch
	}{s.Digest, batch})
	return batch, nil
}

func liquidationTaker(o Order, events []any, logs []Log, tx uint64) bool {
	if o.Type != 4 || o.TIF != 1 || !o.ReduceOnly || o.Status < filled {
		return false
	}
	for i, x := range events {
		if uint64(logs[i].TransactionIndex) != tx {
			break
		}
		if e, ok := x.(c.Liquidation); ok {
			return e.MarketId.String() == o.Market && Participant(e.User) == o.Owner
		}
	}
	return false
}

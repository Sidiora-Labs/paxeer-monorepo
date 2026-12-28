package quoter

import (
	"context"
	"errors"
	"math/big"
	"slices"
	"time"
)

func (p Price) risk() *big.Int {
	if p.Index.Cmp(p.Mark) > 0 {
		return p.Index
	}
	return p.Mark
}

// Compare before division so even one unit beyond the band is rejected.
func outside(price, index *big.Int, bps uint64) bool {
	if !valid(price) || !valid(index) {
		return true
	}
	delta := new(big.Int).Sub(price, index)
	delta.Abs(delta).Mul(delta, big.NewInt(10000))
	return delta.Cmp(new(big.Int).Mul(index, new(big.Int).SetUint64(bps))) > 0
}

func (e *Engine) outside(o Order, index *big.Int) bool {
	q := e.cfg
	return outside(o.Price, index, q.SpreadBPS+uint64(q.Levels-1)*q.StepBPS+q.InventoryOffsetBPS+q.MaxIndexGapBPS)
}

func (e *Engine) ladder(s *marketRound, snap Snapshot) []Order {
	orders := ladderWithOffset(snap.Market, s.anchor, e.cfg, s.round, s.offset)
	return slices.DeleteFunc(orders, func(o Order) bool { return e.outside(o, snap.Price.Index) })
}

func (e *Engine) snapshot(ctx context.Context, id uint64) (Snapshot, error) {
	snap, err := e.chain.Snapshot(ctx, id)
	if err == nil {
		err = validateSnapshot(snap)
	}
	return snap, err
}

// A single unreadable snapshot freezes placements. The last successful
// timestamp still expires during an outage.
func (e *Engine) readFailed(ctx context.Context, s *marketRound, err error, now, at time.Time, transactions *int) error {
	e.record(s, err, now)
	s.readFailures++
	if s.agreeing > 0 {
		s.sampleRound = 0
	}
	result := failed(reason(err))
	if s.readFailures >= 2 || (!s.lastPrice.Time.IsZero() && !s.lastPrice.fresh(at, e.cfg.MaxPriceAge)) {
		s.anchor = nil
		return errors.Join(result, e.cancelMarket(ctx, s.health.Market, now, transactions))
	}
	return result
}

// unsafeOrders includes the entire book when the market cannot quote.
func (e *Engine) unsafeOrders(s *marketRound, snap Snapshot, at time.Time) []Order {
	if !e.quotable(s, snap, at) {
		return snap.Orders
	}
	var bad []Order
	for _, o := range snap.Orders {
		if e.outside(o, snap.Price.Index) {
			bad = append(bad, o)
		}
	}
	return bad
}

func (e *Engine) withdrawUnsafe(ctx context.Context, s *marketRound, orders []Order, now time.Time, transactions *int) error {
	s.anchor = nil
	var result error
	for _, o := range orders {
		if e.roundLimit(o.Market, *transactions) {
			break
		}
		e.log.Info("quoter cancel", "mode", e.cfg.Mode, "order", orderText(o))
		if e.cfg.Mode == "live" {
			*transactions++
			if err := e.chain.Cancel(ctx, o); err != nil && (!isRefusal(err) || !e.orderGone(ctx, o)) {
				e.record(s, err, now)
				result = errors.Join(result, failed(reason(err)))
			}
		}
	}
	return result
}

// The jump observation is sample one. Rereading a market within a round
// may restart the wait but cannot supply a second confirmation.
func (e *Engine) sampleIndex(s *marketRound, snap Snapshot, now time.Time) {
	if !fresh(snap, now, e.cfg.MaxPriceAge) {
		if s.agreeing > 0 {
			s.sampleRound = 0
		}
		return
	}
	index := snap.Price.Index
	if s.lastIndex != nil && outside(index, s.lastIndex, 1000) {
		if s.agreeing == 0 {
			e.log.Warn("quoter index jump", "market", snap.Market.ID, "previous", s.lastIndex.String(), "index", index.String())
		}
		s.agreeing = 1
		s.anchor = nil
	} else if s.agreeing > 0 && s.sampleRound != e.roundID {
		if s.sampleRound+1 == e.roundID {
			s.agreeing++
		} else {
			s.agreeing = 1
		}
		if s.agreeing == 3 {
			s.agreeing = 0
		}
	}
	s.sampleRound = e.roundID
	s.lastIndex = clone(index)
}

func (e *Engine) quotable(s *marketRound, snap Snapshot, at time.Time) bool {
	return s.agreeing == 0 && fresh(snap, at, e.cfg.MaxPriceAge)
}

func priceString(value *big.Int) string {
	if !valid(value) {
		return ""
	}
	return value.String()
}

func (e *Engine) prices(s *marketRound, snap Snapshot, now time.Time) {
	var bid, ask *big.Int
	for _, o := range snap.Orders {
		if o.Buy && (bid == nil || o.Price.Cmp(bid) > 0) {
			bid = o.Price
		}
		if !o.Buy && (ask == nil || o.Price.Cmp(ask) < 0) {
			ask = o.Price
		}
	}
	index, mark := snap.Price.Index, snap.Price.Mark
	p := &s.health.MarketPrices
	p.Index, p.Mark, p.BestBid, p.BestAsk = priceString(index), priceString(mark), priceString(bid), priceString(ask)
	p.MarkGapBPS = 0
	if !valid(index) || !valid(mark) {
		return
	}
	delta := new(big.Int).Sub(mark, index)
	p.MarkGapBPS, _ = new(big.Rat).SetFrac(delta.Mul(delta, big.NewInt(10000)), index).Float64()
	if outside(mark, index, 50) {
		if s.warned.IsZero() || now.Sub(s.warned) >= 10*time.Minute {
			e.log.Warn("quoter mark apart", "market", p.Market, "index", p.Index, "mark", p.Mark, "markGapBps", p.MarkGapBPS)
			s.warned = now
		}
		s.apart = true
	} else if s.apart {
		e.log.Info("quoter mark recovered", "market", p.Market, "markGapBps", p.MarkGapBPS)
		s.apart = false
	}
}

// Discovery and account reads can fail before a market snapshot is attempted.
// Keep enough of the last confirmed book to attempt cancellation even then.
func (e *Engine) accountReadFailed(ctx context.Context, err error, now time.Time, transactions *int) error {
	result := failed(reason(err))
	ids := make([]uint64, 0, len(e.states))
	for id := range e.states {
		ids = append(ids, id)
	}
	slices.Sort(ids)
	for _, id := range ids {
		state := e.state(id)
		result = errors.Join(result, e.readFailed(ctx, state, err, now, now.Add(time.Since(e.roundStarted)), transactions))
	}
	e.publish(now)
	return result
}

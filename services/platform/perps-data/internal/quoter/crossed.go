package quoter

import (
	"context"
	"errors"
	"math/big"
	"os"
	"slices"
	"strconv"
	"time"
)

const crossedGapEnv = "PERPS_QUOTER_MAX_CROSSED_GAP_BPS"

func crossedGapSetting(fill bool) (uint64, error) {
	raw, ok := os.LookupEnv(crossedGapEnv)
	if !ok {
		return 0, nil
	}
	n, err := strconv.ParseUint(raw, 10, 64)
	if err != nil || n > 1000 {
		return 0, errors.New(crossedGapEnv + " must be a whole number in [0,1000]")
	}
	if n != 0 && fill {
		return 0, errors.New(crossedGapEnv + " requires PERPS_QUOTER_FILL_CROSSED=false")
	}
	return n, nil
}

// A missing side uses the ordinary ladder. A positive shift moves all its
// levels out by that many price units. Zero means no tick fits the gap.
type shifts map[bool]*big.Int

func outward(price, distance *big.Int, buy bool) *big.Int {
	if buy {
		return new(big.Int).Sub(price, distance)
	}
	return new(big.Int).Add(price, distance)
}

type crossingBook interface {
	WouldCross(context.Context, *big.Int, Order) bool
}

// firstClear locates the first non-crossing tick using post-only calls at
// one height. Only probe beyond our own opposite orders. A crossing there
// must belong to another account.
func (e *Engine) firstClear(ctx context.Context, snap Snapshot, first Order, previous *big.Int) (*big.Int, error) {
	tick := snap.Market.Tick
	start := first.Price
	for _, o := range snap.Orders {
		if first.Buy == o.Buy {
			continue
		}
		if (first.Buy && o.Price.Cmp(start) <= 0) || (!first.Buy && o.Price.Cmp(start) >= 0) {
			start = outward(o.Price, tick, first.Buy)
		}
	}
	if !valid(start) {
		return nil, nil
	}
	probe := first
	probe.Cloid = [16]byte{} // A resting client ID would fail before the matching check.
	crosses := func(price *big.Int) (bool, error) {
		probe.Price = price
		if book, ok := e.chain.(interface {
			probeCross(context.Context, *big.Int, Order) (bool, error)
		}); ok {
			return book.probeCross(ctx, snap.Block, probe)
		}
		if book, ok := e.chain.(crossingBook); ok {
			return book.WouldCross(ctx, snap.Block, probe), nil
		}
		return false, failed("invalid chain response")
	}
	// An unchanged book takes two probes regardless of the number of ticks.
	if previous != nil && previous.Sign() > 0 && start.Cmp(first.Price) == 0 {
		old := outward(first.Price, previous, first.Buy)
		if !outside(old, snap.Price.Index, e.maxCrossedGapBPS) {
			hit, err := crosses(outward(old, tick, !first.Buy))
			if err != nil {
				return nil, err
			}
			if hit {
				hit, err = crosses(old)
				if err != nil {
					return nil, err
				}
				if !hit {
					return previous, nil
				}
			}
		}
	}
	hit, err := crosses(start)
	if !hit || err != nil {
		return nil, err
	}
	gap := new(big.Int).Mul(snap.Price.Index, new(big.Int).SetUint64(e.maxCrossedGapBPS))
	gap.Quo(gap, big.NewInt(10000))
	limit := outward(snap.Price.Index, gap, first.Buy)
	span := new(big.Int).Sub(limit, start)
	if first.Buy {
		span.Neg(span)
	}
	high := span.Quo(span, tick)
	if high.Sign() <= 0 {
		return new(big.Int), nil
	}
	at := func(n *big.Int) *big.Int { return outward(start, new(big.Int).Mul(n, tick), first.Buy) }
	if hit, err = crosses(at(high)); err != nil || hit {
		return new(big.Int), err
	}
	// Low crosses, high clears. Search in integer ticks, including equality.
	low, mid := new(big.Int), new(big.Int)
	for new(big.Int).Sub(high, low).Cmp(big.NewInt(1)) > 0 {
		mid.Add(low, high).Rsh(mid, 1)
		hit, err = crosses(at(mid))
		if err != nil {
			return nil, err
		}
		if hit {
			low.Set(mid)
		} else {
			high.Set(mid)
		}
	}
	distance := new(big.Int).Sub(at(high), first.Price)
	return distance.Abs(distance), nil
}

// Reuse the ordinary anchor and refresh threshold for book movements.
func (e *Engine) bookShifts(ctx context.Context, s *marketRound, snap Snapshot) (shifts, bool, error) {
	next := shifts{}
	changed := false
	visited := map[bool]bool{}
	for _, o := range ladderWithOffset(snap.Market, s.anchor, e.cfg, s.round, s.offset) {
		if visited[o.Buy] {
			continue
		}
		visited[o.Buy] = true
		old := s.shifts[o.Buy]
		// A resting post-only first level already clears.
		if old == nil && s.seen[o.Cloid] {
			continue
		}
		move, err := e.firstClear(ctx, snap, o, old)
		if err != nil {
			return nil, false, err
		}
		if move != nil {
			next[o.Buy] = move
		}
		switch {
		case old == nil:
			changed = changed || move != nil
		case old.Sign() == 0 || (move != nil && move.Sign() == 0):
			changed = changed || move == nil || old.Sign() != move.Sign()
		default:
			candidate := o.Price
			if move != nil {
				candidate = outward(o.Price, move, o.Buy)
			}
			changed = changed || priceMoved(outward(o.Price, old, o.Buy), candidate, e.cfg.RefreshBPS)
		}
	}
	return next, changed, nil
}

func (e *Engine) alignBook(ctx context.Context, s *marketRound, snap Snapshot, now time.Time) error {
	next, changed, err := e.bookShifts(ctx, s, snap)
	if err != nil {
		return err
	}
	if s.shifts != nil {
		if !changed {
			return nil
		}
		anchor, offset := s.anchor, s.offset
		e.renew(s, snap, now)
		if anchor.Cmp(s.anchor) != 0 || offset != s.offset {
			next, _, err = e.bookShifts(ctx, s, snap)
			if err != nil {
				return err
			}
		}
	}
	s.shifts = next
	// Only the exact moved prices get the alternative band. Keep old ones
	// through replacement so the successor can rest before cancellation.
	moved := map[[16]byte]*big.Int{}
	for _, o := range snap.Orders {
		if price := s.moved[o.Cloid]; price != nil && price.Cmp(o.Price) == 0 {
			moved[o.Cloid] = price
		}
	}
	for _, o := range e.ladder(s, snap) {
		if next[o.Buy] != nil {
			moved[o.Cloid] = o.Price
		}
	}
	s.moved = moved
	return nil
}

// A handover can include prices beyond the ordinary band. Recognize only
// complete ladders reproduced at today's index. The normal book check then
// verifies the inferred displacement against the current maker.
func (e *Engine) restoreMoved(s *marketRound, snap Snapshot, now time.Time) {
	generation := snap.Orders[0].Round
	born := time.UnixMilli(int64(generation)).UTC()
	if born.After(now.Add(clockSkew)) || now.Sub(born) >= e.cfg.MaxQuoteAge {
		return
	}
	trial := &marketRound{anchor: snap.Price.Index, offset: inventoryOffset(snap.PositionBase, snap.Price.Index, e.cfg.MaxPositionUSD, e.cfg.InventoryOffsetBPS), round: generation, shifts: shifts{}}
	for _, plain := range ladderWithOffset(snap.Market, trial.anchor, e.cfg, generation, trial.offset) {
		for _, o := range snap.Orders {
			if o.Cloid != plain.Cloid || o.Price.Cmp(plain.Price) == 0 {
				continue
			}
			d := new(big.Int).Sub(o.Price, plain.Price)
			if plain.Buy {
				d.Neg(d)
			}
			if d.Sign() < 0 {
				return
			}
			trial.shifts[o.Buy] = d
		}
	}
	if len(trial.shifts) == 0 {
		return
	}
	wanted := withinCap(e.ladder(trial, snap), snap.PositionBase, snap.Price.risk(), e.cfg.MaxPositionUSD)
	if len(wanted) != len(snap.Orders) {
		return
	}
	seen := map[[16]byte]bool{}
	moved := map[[16]byte]*big.Int{}
	for _, target := range wanted {
		if !slices.ContainsFunc(snap.Orders, func(o Order) bool { return sameOrder(o, target) }) {
			return
		}
		seen[target.Cloid] = true
		if trial.shifts[target.Buy] != nil {
			moved[target.Cloid] = target.Price
		}
	}
	s.shifts, s.moved, s.seen = trial.shifts, moved, seen
	s.anchor, s.offset, s.round, s.born = clone(trial.anchor), trial.offset, generation, born
	e.generation = max(e.generation, generation)
	e.log.Info("quoter keep", "market", snap.Market.ID, "round", generation, "orders", len(wanted))
}

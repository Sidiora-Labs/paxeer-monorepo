package quoter

import (
	"context"
	"math/big"
	"time"
)

func (e *Engine) roundLimit(id uint64, transactions int) bool {
	if e.cfg.Mode != "live" || transactions < e.cfg.MaxTransactionsPerRound {
		return false
	}
	e.nextMarket = &id
	return true
}

func (e *Engine) closeMarket(ctx context.Context, id uint64, state *marketRound, now time.Time, changed bool) error {
	if !changed {
		return nil
	}
	current, err := e.chain.Snapshot(ctx, id)
	if err == nil {
		err = validateSnapshot(current)
	}
	if err != nil {
		e.record(state, err, now)
		return failed(reason(err))
	}
	e.observe(state, current, now)
	return nil
}

// carryOver intersects the exact integer anchor intervals of the resting
// prices, then checks the complete position-bounded ladder at those prices.
func (e *Engine) carryOver(snap Snapshot, now time.Time) (*big.Int, int64, uint64, bool) {
	start := inventoryOffset(snap.PositionBase, snap.Price.Mark, e.cfg.MaxPositionUSD, e.cfg.InventoryOffsetBPS)
	if anchor, generation, ok := e.carryOverOffset(snap, now, start); ok {
		return anchor, start, generation, true
	}
	if snap.PositionBase.Sign() == 0 || e.cfg.InventoryOffsetBPS == 0 || len(snap.Orders) == 0 {
		return nil, 0, 0, false
	}
	direction := int64(1)
	if snap.PositionBase.Sign() > 0 {
		direction = -1
	}
	magnitude := start * direction
	bound := int64(e.cfg.InventoryOffsetBPS)
	// Search neighboring magnitudes outward from the current estimate. The
	// anchor and offset must reproduce the complete resting ladder together.
	for delta := int64(1); delta <= max(magnitude, bound-magnitude); delta++ {
		for _, candidate := range []int64{magnitude - delta, magnitude + delta} {
			if candidate < 0 || candidate > bound {
				continue
			}
			offset := candidate * direction
			if anchor, generation, ok := e.carryOverOffset(snap, now, offset); ok {
				return anchor, offset, generation, true
			}
		}
	}
	return nil, 0, 0, false
}

func (e *Engine) carryOverOffset(snap Snapshot, now time.Time, offset int64) (*big.Int, uint64, bool) {
	if len(snap.Orders) == 0 {
		return nil, 0, false
	}
	one, scale := big.NewInt(1), big.NewInt(10000)
	low := big.NewInt(1)
	var high *big.Int
	var generation uint64
	seen := map[[16]byte]bool{}
	for i, o := range snap.Orders {
		market, buy, level, round, ok := decodeClientID(o.Cloid)
		if !ok || market != snap.Market.ID || level > e.cfg.Levels || seen[o.Cloid] || (i > 0 && round != generation) {
			return nil, 0, false
		}
		seen[o.Cloid] = true
		generation = round
		distance := e.cfg.SpreadBPS + uint64(level-1)*e.cfg.StepBPS
		factor := quoteFactor(distance, buy, offset)
		var lo, hi *big.Int
		if buy {
			lo = ceilDiv(new(big.Int).Mul(o.Price, scale), factor)
			hi = new(big.Int).Sub(ceilDiv(new(big.Int).Mul(new(big.Int).Add(o.Price, snap.Market.Tick), scale), factor), one)
		} else {
			lo = new(big.Int).Add(new(big.Int).Quo(new(big.Int).Mul(new(big.Int).Sub(o.Price, snap.Market.Tick), scale), factor), one)
			hi = new(big.Int).Quo(new(big.Int).Mul(o.Price, scale), factor)
		}
		if lo.Cmp(low) > 0 {
			low = lo
		}
		if high == nil || hi.Cmp(high) < 0 {
			high = hi
		}
	}
	born := time.UnixMilli(int64(generation)).UTC()
	if born.After(now) || now.Sub(born) >= e.cfg.MaxQuoteAge {
		return nil, 0, false
	}
	// Strict bounds match priceMoved, including equality at the refresh band.
	mark := new(big.Int).Mul(snap.Price.Mark, scale)
	bandLow := new(big.Int).Add(new(big.Int).Quo(mark, new(big.Int).SetUint64(10000+e.cfg.RefreshBPS)), one)
	bandHigh := new(big.Int).Sub(ceilDiv(mark, new(big.Int).SetUint64(10000-e.cfg.RefreshBPS)), one)
	if low.Cmp(bandLow) < 0 {
		low = bandLow
	}
	if high.Cmp(bandHigh) > 0 {
		high = bandHigh
	}
	if low.Cmp(high) > 0 {
		return nil, 0, false
	}
	matches := func(anchor *big.Int) bool {
		wanted := withinCap(ladderWithOffset(snap.Market, anchor, e.cfg, generation, offset), snap.PositionBase, snap.Price.Mark, e.cfg.MaxPositionUSD)
		if len(wanted) != len(snap.Orders) {
			return false
		}
		for _, actual := range snap.Orders {
			found := false
			for _, target := range wanted {
				if sameOrder(actual, target) {
					found = true
					break
				}
			}
			if !found {
				return false
			}
		}
		return !priceMoved(anchor, snap.Price.Mark, e.cfg.RefreshBPS)
	}
	anchor := clone(snap.Price.Mark)
	if anchor.Cmp(low) < 0 {
		anchor.Set(low)
	}
	if anchor.Cmp(high) > 0 {
		anchor.Set(high)
	}
	if matches(anchor) {
		return anchor, generation, true
	}
	// Omitted levels can cross a lot, minimum or position bound within the
	// interval. Visit each distinct ladder, rather than each integer anchor.
	for anchor = clone(low); anchor.Cmp(high) <= 0; {
		if matches(anchor) {
			return anchor, generation, true
		}
		next := new(big.Int).Add(high, one)
		for level := 1; level <= e.cfg.Levels; level++ {
			distance := e.cfg.SpreadBPS + uint64(level-1)*e.cfg.StepBPS
			for _, buy := range []bool{true, false} {
				factor := quoteFactor(distance, buy, offset)
				numerator := new(big.Int).Mul(anchor, factor)
				denominator := new(big.Int).Mul(scale, snap.Market.Tick)
				ticks := new(big.Int).Quo(numerator, denominator)
				var boundary *big.Int
				if buy {
					boundary = ceilDiv(new(big.Int).Mul(new(big.Int).Add(ticks, one), denominator), factor)
				} else {
					ticks = ceilDiv(numerator, denominator)
					boundary = new(big.Int).Add(new(big.Int).Quo(new(big.Int).Mul(ticks, denominator), factor), one)
				}
				if boundary.Cmp(next) < 0 {
					next = boundary
				}
			}
		}
		anchor = next
	}
	return nil, 0, false
}

func (e *Engine) handover(ctx context.Context) error {
	e.work.Lock()
	defer e.work.Unlock()
	left := -1
	orders, err := e.chain.Orders(ctx)
	if err == nil {
		left = len(orders)
	} else {
		err = failed(reason(err))
	}
	e.mu.Lock()
	e.health.Stopped = true
	e.health.OrdersLeft = left
	e.mu.Unlock()
	e.log.Info("quoter stopped", "mode", e.cfg.Mode, "ordersLeft", left, "handover", true)
	return err
}

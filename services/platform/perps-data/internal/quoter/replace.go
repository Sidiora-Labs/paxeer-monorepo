package quoter

import (
	"context"
	"errors"
	"math/big"
	"slices"
	"time"
)

// replace brings one market from its resting orders to the wanted ladder. An
// order without a successor goes first. Every other one stays until its own
// successor rests, so a side is empty only when the two do not fit together.
// The bounds count both. It reports true when the round has no room left for
// the next step; the next round then starts at this market.
func (e *Engine) replace(ctx context.Context, id uint64, state *marketRound, snap Snapshot, wanted []Order, now, started time.Time, transactions, positionLimited *int, drySpent *big.Int) (bool, error) {
	live := e.cfg.Mode == "live"
	resting := snap.Orders
	limited, placeRefused := false, false
	var result error
	cancelled := map[string]bool{}
	remaining := func(all []Order) []Order {
		return slices.DeleteFunc(slices.Clone(all), func(o Order) bool { return o.ID != nil && cancelled[o.ID.String()] })
	}
	planned := func(o Order) bool {
		return slices.ContainsFunc(wanted, func(target Order) bool { return sameOrder(o, target) })
	}
	predecessors := func(target Order) []Order {
		return slices.DeleteFunc(remaining(resting), func(o Order) bool { return !sameSlot(o, target) || planned(o) })
	}
	cancel := func(o Order) bool {
		if e.roundLimit(id, *transactions) {
			limited = true
			return false
		}
		e.log.Info("quoter cancel", "mode", e.cfg.Mode, "order", orderText(o))
		if live {
			*transactions++
			if err := e.chain.Cancel(ctx, o); err != nil {
				if !isRefusal(err) || !e.orderGone(ctx, o) {
					e.record(state, err, now)
					result = errors.Join(result, failed(reason(err)))
					return false
				}
				e.log.Info("quoter order had already left the book", "market", id, "order", o.ID.String())
			} else if !placeRefused {
				state.health.Consecutive = 0
			}
		}
		cancelled[o.ID.String()] = true
		return true
	}
	// withdraw takes every order out that the plan does not hold.
	withdraw := func() {
		for _, o := range remaining(resting) {
			if limited {
				return
			}
			if !planned(o) {
				cancel(o)
			}
		}
	}

	var targets []Order
	for _, target := range wanted {
		if slices.ContainsFunc(resting, func(o Order) bool { return sameOrder(o, target) }) {
			state.seen[target.Cloid] = true
		} else {
			targets = append(targets, target)
		}
	}
	complete := true
	for _, o := range snap.Orders {
		if planned(o) || slices.ContainsFunc(targets, func(target Order) bool { return sameSlot(o, target) }) {
			continue
		}
		if !cancel(o) {
			complete = false
		}
		if limited {
			return true, result
		}
	}
	if !complete {
		withdraw()
		return limited, result
	}

	buysFirst := buysGoFirst(targets, remaining(resting))
	slices.SortStableFunc(targets, func(a, b Order) int {
		if a.Buy == b.Buy {
			return 0
		}
		if a.Buy == buysFirst {
			return -1
		}
		return 1
	})
	for _, target := range targets {
		// Both steps of a replacement fit into this round, or it does not begin.
		// A bound too small for that ever leaves the cancellation first.
		need := 1 + len(predecessors(target))
		beside := !live || need <= e.cfg.MaxTransactionsPerRound
		if beside && live && *transactions+need > e.cfg.MaxTransactionsPerRound {
			e.nextMarket = &id
			return true, result
		}
		place := false
		for {
			current := snap
			if live {
				var err error
				current, err = e.chain.Snapshot(ctx, id)
				if err == nil {
					err = validateSnapshot(current)
				}
				if err != nil {
					e.record(state, err, now)
					result = errors.Join(result, failed(reason(err)))
					withdraw()
					return limited, result
				}
				e.observe(state, current, now)
				resting = current.Orders
				if !fresh(current, now.Add(time.Since(started)), e.cfg.MaxPriceAge) {
					result = errors.Join(result, e.cancelMarket(ctx, id, now, transactions))
					state.anchor = nil
					state.offset = 0
					return e.nextMarket != nil, result
				}
			}
			resting = remaining(resting)
			current.Orders = resting
			inPosition := fitsPosition(current, target, e.cfg.MaxPositionUSD)
			crossing := !noSelfCross(target, current.Orders)
			inCollateral := new(big.Int).Sub(current.FreeUSD, drySpent).Cmp(reserveUSD(target, current.Price.Mark, current.TakerFeePPM)) >= 0
			if (beside || len(predecessors(target)) == 0) && inPosition && !crossing && inCollateral {
				place = true
				break
			}
			// Not beside the old orders: one of them makes room at a time.
			old := slices.DeleteFunc(slices.Clone(resting), planned)
			victim, found := makesRoom(target, old, crossing)
			if found {
				if cancel(victim) {
					continue
				}
				if !limited {
					withdraw()
				}
				return limited, result
			}
			if !inPosition {
				*positionLimited++
			} else if !crossing {
				e.log.Info("quoter level omitted", "market", id, "level", target.Level, "reason", "free collateral bound")
			}
			break
		}
		if place {
			if e.roundLimit(id, *transactions) {
				return true, result
			}
			e.log.Info("quoter place", "mode", e.cfg.Mode, "order", orderText(target))
			if live {
				*transactions++
				if err := e.chain.Place(ctx, target); err != nil {
					placeRefused = true
					e.record(state, err, now)
					result = errors.Join(result, failed(reason(err)))
					if !isPriceRefusal(err) {
						withdraw()
						return limited, result
					}
				} else {
					state.seen[target.Cloid] = true
					state.health.Consecutive = 0
				}
			} else {
				drySpent.Add(drySpent, reserveUSD(target, snap.Price.Mark, snap.TakerFeePPM))
				resting = append(resting, target)
			}
		}
		for _, o := range predecessors(target) {
			if !cancel(o) {
				if !limited {
					withdraw()
				}
				return limited, result
			}
		}
	}
	return false, result
}

func sameSlot(a, b Order) bool { return a.Buy == b.Buy && a.Level == b.Level }

// buysGoFirst reads the direction of the move from the prices. After a move up
// the new asks stand above every old bid, after a move down the new bids stand
// below every old ask. Without a move the side with no order is filled first.
func buysGoFirst(targets, old []Order) bool {
	for _, target := range targets {
		for _, o := range old {
			if sameSlot(o, target) && o.Price.Cmp(target.Price) != 0 {
				return target.Price.Cmp(o.Price) < 0
			}
		}
	}
	rests := func(buy bool) bool { return slices.ContainsFunc(old, func(o Order) bool { return o.Buy == buy }) }
	return !rests(true) || rests(false)
}

// makesRoom picks the old order that goes before its successor stands: the one
// in the way of the price, the target's own predecessor, then the outermost
// level of that side.
func makesRoom(target Order, old []Order, crossing bool) (Order, bool) {
	var victim Order
	found := false
	for _, o := range old {
		if crossing && !noSelfCross(target, []Order{o}) {
			return o, true
		}
		if o.Buy != target.Buy {
			continue
		}
		if sameSlot(o, target) {
			if !found || !sameSlot(victim, target) {
				victim, found = o, true
			}
		} else if !found || !sameSlot(victim, target) && o.Level > victim.Level {
			victim, found = o, true
		}
	}
	return victim, found
}

// orderGone reports that a fresh read no longer holds an order whose
// cancellation was refused: a trader had taken it in the meantime.
func (e *Engine) orderGone(ctx context.Context, o Order) bool {
	current, err := e.chain.Snapshot(ctx, o.Market)
	if err != nil || validateSnapshot(current) != nil {
		return false
	}
	return !slices.ContainsFunc(current.Orders, func(other Order) bool { return other.ID.Cmp(o.ID) == 0 })
}

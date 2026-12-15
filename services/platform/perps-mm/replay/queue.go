package replay

import (
	"fmt"
	"math/big"
)

// LevelQueue is a sensitivity bound for a single price with no individual
// order IDs. Use either this model or the keeper for a print, never both.
type LevelQueue struct {
	ahead, remaining big.Int
	last             uint64
}

func Join(displayed, size *big.Int, ahead bool) (*LevelQueue, error) {
	if displayed == nil || size == nil || displayed.Sign() < 0 || size.Sign() <= 0 {
		return nil, fmt.Errorf("invalid queue")
	}
	q := new(LevelQueue)
	if !ahead {
		q.ahead.Set(displayed)
	}
	q.remaining.Set(size)
	return q, nil
}
func (q *LevelQueue) Position() (ahead, remaining *big.Int) {
	return new(big.Int).Set(&q.ahead), new(big.Int).Set(&q.remaining)
}

// Apply consumes each sequenced update once. A cancellation is attributed to
// orders ahead using a frozen rational fraction (zero, fitted, or one).
// Only aggressive base exceeding the remaining queue can trade with us.
func (q *LevelQueue) Apply(sequence uint64, cancel, volume *big.Int, fraction *big.Rat) (*big.Int, error) {
	if sequence <= q.last || volume == nil || cancel == nil || fraction == nil || fraction.Sign() < 0 || fraction.Cmp(big.NewRat(1, 1)) > 0 || cancel.Sign() < 0 || volume.Sign() < 0 {
		return nil, fmt.Errorf("invalid or duplicate print")
	}
	q.last = sequence
	removed := times(cancel, fraction.Num())
	removed.Quo(removed, fraction.Denom())
	q.ahead.Sub(&q.ahead, removed)
	if q.ahead.Sign() < 0 {
		q.ahead.SetInt64(0)
	}
	q.ahead.Sub(&q.ahead, volume)
	if q.ahead.Sign() >= 0 {
		return new(big.Int), nil
	}
	filled := new(big.Int).Neg(&q.ahead)
	q.ahead.SetInt64(0)
	if filled.Cmp(&q.remaining) > 0 {
		filled.Set(&q.remaining)
	}
	q.remaining.Sub(&q.remaining, filled)
	return filled, nil
}

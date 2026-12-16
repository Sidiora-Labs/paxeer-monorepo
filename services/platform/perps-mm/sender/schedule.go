// Package sender implements the offline, single-account perps outbox.
package sender

import (
	"cmp"
	"errors"
	"math"
	"math/big"
	"slices"
	"time"
)

var (
	ErrCapacity = errors.New("insufficient measured capacity")
	ErrBudget   = errors.New("rolling attempt limit")
	ErrInvalid  = errors.New("invalid maker call")
	ErrBusy     = errors.New("unresolved nonce")
	ErrStopped  = errors.New("account stopped")
	ErrApproval = errors.New("approval expired or denied")
)

// Rates are thousandths of an action per second. Tail includes ordinary
// work already in flight. Burst is the largest successfully replayed book.
type Capacity struct {
	Mixed, Cancel, Churn int64
	Tail                 time.Duration
	Burst                int
}
type Config struct {
	Head, Decision, Drain, Ack, TTL, Renew   time.Duration
	MarketCap, AccountCap, AckBlocks, Window int
	VerifiedWidth                            int
	Account                                  Capacity
	Markets                                  map[uint64]Capacity
}

func Defaults(head time.Duration) Config {
	return Config{Head: head, Decision: min(100*time.Millisecond, head/4), Drain: 6 * time.Second, Ack: 1200 * time.Millisecond, TTL: 30 * time.Second, Renew: 10 * time.Second, MarketCap: 8, AccountCap: 60, AckBlocks: 2, Window: 1, VerifiedWidth: 1}
}
func (c Config) validate() error {
	if c.Head <= 0 || c.Decision <= 0 || c.Decision > min(100*time.Millisecond, c.Head/4) || c.Drain <= 0 || c.Drain > 6*time.Second || c.Ack <= 0 || c.Ack > 1200*time.Millisecond || c.TTL < 15*time.Second || c.TTL > 30*time.Second || c.Renew < 8*time.Second || c.Renew >= c.TTL || c.TTL%time.Second != 0 || c.Renew%time.Second != 0 || c.MarketCap < 1 || c.MarketCap > 8 || c.AccountCap < 1 || c.AccountCap > 60 || c.AckBlocks < 1 || c.AckBlocks > 2 || c.Window < 1 || c.Window > c.VerifiedWidth || c.VerifiedWidth > 16 {
		return ErrCapacity
	}
	for _, p := range c.Markets {
		if !p.valid() {
			return ErrCapacity
		}
	}
	if !c.Account.valid() {
		return ErrCapacity
	}
	return nil
}
func (p Capacity) valid() bool {
	return p.Mixed >= 0 && p.Cancel >= 0 && p.Churn >= 0 && p.Tail >= 0 && p.Burst >= 0
}

// DrainTime rounds the last fractional nanosecond up.
func DrainTime(n int, rate int64, tail time.Duration) (time.Duration, error) {
	if n < 0 || rate <= 0 || tail < 0 {
		return 0, ErrCapacity
	}
	t := new(big.Int).Mul(big.NewInt(int64(n)), big.NewInt(1000*int64(time.Second)))
	t.Add(t, big.NewInt(rate-1)).Quo(t, big.NewInt(rate)).Add(t, big.NewInt(int64(tail)))
	if !t.IsInt64() {
		return 0, ErrCapacity
	}
	return time.Duration(t.Int64()), nil
}

type stamp struct {
	At        int64
	Market    uint64
	Emergency bool
}

func (p Capacity) limit(cap int) int64 { return min(int64(cap)*1000, p.Mixed) }

func (c Config) allowed(history []stamp, next stamp) bool {
	var account, market, ordinary, local int64
	for _, s := range history {
		if s.At <= next.At-int64(time.Second) {
			continue
		}
		account++
		if !s.Emergency {
			ordinary++
		}
		if s.Market == next.Market {
			market++
			if !s.Emergency {
				local++
			}
		}
	}
	a, m := c.Account.limit(c.AccountCap), c.Markets[next.Market].limit(c.MarketCap)
	return (account+1)*1000 <= a && (market+1)*1000 <= m && (next.Emergency || (ordinary+1)*2000 <= a && (local+1)*2000 <= m)
}

type slot struct {
	Market   uint64
	Deadline int64
}

func (c Config) screen(book []slot, now int64, history []stamp) error {
	slices.SortStableFunc(book, func(a, b slot) int {
		return cmp.Or(cmp.Compare(a.Deadline, b.Deadline), cmp.Compare(a.Market, b.Market))
	})
	counts := map[uint64]int{}
	for _, s := range book {
		counts[s.Market]++
	}
	check := func(p Capacity, cap, n int) error {
		rate := p.limit(cap)
		d, err := DrainTime(n, min(rate, p.Cancel), p.Tail)
		if err != nil || n > p.Burst || d > c.Drain || d >= time.Duration(book[0].Deadline-now) || p.Churn >= rate/2 {
			return ErrCapacity
		}
		renew, err := DrainTime(2*n, rate/2-p.Churn, 0)
		if err != nil || renew >= c.TTL-c.Renew {
			return ErrCapacity
		}
		return nil
	}
	if len(book) == 0 {
		return nil
	}
	if err := check(c.Account, c.AccountCap, len(book)); err != nil {
		return err
	}
	for m, n := range counts {
		if err := check(c.Markets[m], c.MarketCap, n); err != nil {
			return err
		}
	}
	// Replay a joint pull and a separate earliest-deadline renewal queue.
	for _, pull := range []bool{true, false} {
		used := slices.Clone(history)
		at := now
		actions := 2
		if pull {
			actions = 1
		}
		accountReady := now
		marketReady := map[uint64]int64{}
		for _, s := range book {
			if !pull {
				at = max(at, s.Deadline-int64(c.Renew))
			}
			for range actions {
				for !c.allowed(used, stamp{at, s.Market, pull}) {
					next := int64(math.MaxInt64)
					for _, u := range used {
						if u.At > at-int64(time.Second) {
							next = min(next, u.At+int64(time.Second))
						}
					}
					if next <= at || next >= s.Deadline {
						return ErrCapacity
					}
					at = next
				}
				// A rolling-cap delay can leave measured service idle. Start
				// each scope at its later of admission and prior completion.
				service := func(p Capacity, cap int) int64 {
					rate := p.limit(cap)/2 - p.Churn
					if pull {
						rate = min(p.limit(cap), p.Cancel)
					}
					d, _ := DrainTime(1, rate, 0) // both rates passed check above
					return int64(d)
				}
				market := c.Markets[s.Market]
				accountReady = max(at, accountReady) + service(c.Account, c.AccountCap)
				marketReady[s.Market] = max(at, marketReady[s.Market]) + service(market, c.MarketCap)
				finish := max(accountReady+int64(c.Account.Tail), marketReady[s.Market]+int64(market.Tail))
				if finish >= s.Deadline || pull && finish-now > int64(c.Drain) {
					return ErrCapacity
				}
				used = append(used, stamp{at, s.Market, pull})
			}
		}
	}
	return nil
}

type Priority uint8

const (
	Emergency Priority = iota
	Exit
	MissingSide
	Renewal
	Outer
)

// Rank returns a detached queue. Loss is an unsigned raw USD18 estimate.
func Rank(queue []Request, firstMarket uint64) []Request {
	q := slices.Clone(queue)
	due := func(r Request) uint64 {
		if r.Due == 0 {
			return r.Deadline
		}
		return r.Due
	}
	slices.SortStableFunc(q, func(a, b Request) int {
		if a.Priority != b.Priority {
			return cmp.Compare(a.Priority, b.Priority)
		}
		if a.Priority == Emergency {
			x, _ := amount(a.Loss)
			y, _ := amount(b.Loss)
			if d := y.Cmp(x); d != 0 {
				return d
			}
		}
		return cmp.Or(cmp.Compare(due(a), due(b)), cmp.Compare(a.Market-firstMarket, b.Market-firstMarket), cmp.Compare(a.Level, b.Level))
	})
	return q
}

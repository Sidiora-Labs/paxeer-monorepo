package quoter

import (
	"context"
	"fmt"
	"math/big"
	"math/rand"
	"testing"
	"time"

	"github.com/ethereum/go-ethereum/common"
	"github.com/stretchr/testify/require"

	perpskeeper "github.com/Sidiora-Labs/Paxeer-X-Network/modules/perps/keeper"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-data/internal/config"
)

// stepChain reads the account's orders after every single transaction.
type stepChain struct {
	*keeperChain
	t        *testing.T
	capUSD   *big.Int
	steps    int
	least    [2]int // the fewest orders seen on the sell and on the buy side
	fewest   int    // the fewest orders seen on both sides together
	peak     *big.Int
	after    func(step int)
	onPlace  func(Order) error
	onCancel func(Order) error
}

func watch(t *testing.T, c *keeperChain, capUSD *big.Int) *stepChain {
	s := &stepChain{keeperChain: c, t: t, capUSD: capUSD}
	s.reset()
	return s
}
func (s *stepChain) reset() {
	s.steps, s.least, s.fewest, s.peak = 0, [2]int{1000, 1000}, 1000, new(big.Int)
}
func sides(list []Order) [2]int {
	var n [2]int
	for _, o := range list {
		if o.Buy {
			n[1]++
		} else {
			n[0]++
		}
	}
	return n
}
func (s *stepChain) Place(ctx context.Context, o Order) error {
	if s.onPlace != nil {
		if err := s.onPlace(o); err != nil {
			return err
		}
	}
	err := s.keeperChain.Place(ctx, o)
	s.record(err == nil)
	return err
}
func (s *stepChain) Cancel(ctx context.Context, o Order) error {
	if s.onCancel != nil {
		if err := s.onCancel(o); err != nil {
			return err
		}
	}
	err := s.keeperChain.Cancel(ctx, o)
	s.record(false)
	return err
}

// record keeps the least counts and, after a placement, the position plus
// everything resting on each side at the mark.
func (s *stepChain) record(placed bool) {
	s.steps++
	snap, err := s.keeperChain.Snapshot(context.Background(), 0)
	require.NoError(s.t, err)
	n := sides(snap.Orders)
	if len(snap.Orders) < s.fewest {
		s.fewest = len(snap.Orders)
	}
	for i := range n {
		if n[i] < s.least[i] {
			s.least[i] = n[i]
		}
	}
	if placed {
		capBase := new(big.Int).Quo(new(big.Int).Mul(s.capUSD, unit), snap.Price.Mark)
		for _, buy := range []bool{true, false} {
			exposure, resting := clone(snap.PositionBase), 0
			if !buy {
				exposure.Neg(exposure)
			}
			for _, o := range snap.Orders {
				if o.Buy == buy {
					exposure.Add(exposure, o.Base)
					resting++
				}
			}
			if resting == 0 || exposure.Sign() <= 0 {
				continue
			}
			if exposure.Cmp(s.peak) > 0 {
				s.peak = exposure
			}
			if s.steps > 0 && exposure.Cmp(capBase) > 0 {
				s.t.Errorf("step %d: exposure %s above the limit %s", s.steps, exposure, capBase)
			}
		}
	}
	if s.after != nil {
		s.after(s.steps)
	}
}

// replaceEngine quotes with the figures of the live service.
func replaceEngine(t *testing.T, c *keeperChain, levels int, edit func(*config.QuoterConfig)) (*Engine, *stepChain) {
	t.Helper()
	if _, open := c.k.GetAccount(c.ctx, c.account); open == nil && len(orders(t, c)) == 0 {
		c.fund(t, c.account, 50_000)
	}
	e, _ := testEngine(t, c, func(q *config.QuoterConfig) {
		// Continuity is expected only while the old ladder is inside the safety band.
		q.MaxIndexGapBPS = 1000
		q.Levels, q.LevelUSD, q.MaxPositionUSD = levels, usd(t, "1000"), usd(t, "3000")
		q.SpreadBPS, q.StepBPS, q.RefreshBPS, q.MaxTransactionsPerRound = 25, 10, 12, 72
		if edit != nil {
			edit(q)
		}
	})
	s := watch(t, c, e.cfg.MaxPositionUSD)
	e.chain = s
	return e, s
}
func (s *stepChain) move(price string) {
	s.ctx = s.ctx.WithBlockTime(s.ctx.BlockTime().Add(time.Second))
	s.price(s.t, price, s.ctx.BlockTime())
}
func requirePlan(t *testing.T, c Chain, plan []Order) {
	t.Helper()
	open := orders(t, c)
	require.Len(t, open, len(plan))
	for _, target := range plan {
		found := false
		for _, o := range open {
			found = found || sameOrder(o, target)
		}
		require.True(t, found, orderText(target))
	}
}

func TestReplacementKeepsBothSides(t *testing.T) {
	for levels := 1; levels <= 3; levels++ {
		for _, price := range []string{"60072", "59928", "60480", "59520", "66000", "55000"} {
			t.Run(fmt.Sprintf("%d levels to %s", levels, price), func(t *testing.T) {
				e, s := replaceEngine(t, newKeeperChain(t), levels, nil)
				requirePlan(t, s, round(t, e, s.keeperChain)[0])
				before := sides(orders(t, s))
				s.reset()
				s.move(price)
				plan := round(t, e, s.keeperChain)[0]
				requirePlan(t, s, plan)
				require.NotZero(t, s.steps)
				require.Zero(t, e.Health().Markets[0].Refusals)
				for i := range before {
					want := before[i]
					if levels > 1 {
						want = 1 // the limit of 3,000 USD has no room for one more
					}
					require.GreaterOrEqual(t, s.least[i], want)
				}
			})
		}
	}
}

// trade fills a new account against the quotes.
func trade(t *testing.T, c *keeperChain, account byte, buy bool, size string) {
	t.Helper()
	other := common.BytesToAddress([]byte{account})
	c.fund(t, other, 5000)
	result, err := c.k.PlaceOrder(c.ctx, other, perpskeeper.OrderParams{MarketID: 0, IsLong: buy, OrderType: 4, TimeInForce: 1, SizeUsd: word(usd(t, size)), Leverage: word(unit)})
	require.NoError(t, err)
	require.NotEmpty(t, result.Fills)
}

func TestReplacementOverRandomMovesAndFills(t *testing.T) {
	for _, levels := range []int{1, 3} {
		t.Run(fmt.Sprint(levels), func(t *testing.T) {
			e, s := replaceEngine(t, newKeeperChain(t), levels, nil)
			random := rand.New(rand.NewSource(20261225))
			round(t, e, s.keeperChain)
			mark, whole, tight := 60000, 0, 0
			for i := 0; i < 200; i++ {
				if i%5 == 4 {
					buy := random.Intn(2) == 0
					if n := sides(orders(t, s)); buy && n[0] == 0 || !buy && n[1] == 0 {
						buy = !buy // the position limit took that side out
					}
					trade(t, s.keeperChain, byte(3+i/5), buy, fmt.Sprint(100+random.Intn(1500)))
				}
				mark += random.Intn(601) - 300
				s.move(fmt.Sprint(mark))
				start, err := s.Snapshot(context.Background(), 0)
				require.NoError(t, err)
				before := sides(start.Orders)
				s.reset()
				plan := round(t, e, s.keeperChain)[0]
				requirePlan(t, s, plan)
				planned := sides(plan)
				if s.steps == 0 {
					continue
				}
				for side := range before {
					if before[side] == 0 || planned[side] == 0 {
						continue
					}
					var next Order
					for _, target := range plan {
						if target.Buy == (side == 1) && (next.Base == nil || target.Level < next.Level) {
							next = target
						}
					}
					if before[side] == 1 && !fitsPosition(start, next, e.cfg.MaxPositionUSD) {
						tight++
						require.Positive(t, s.fewest, "move %d: the other side stands", i)
						continue
					}
					whole++
					require.Positive(t, s.least[side], "move %d side %d", i, side)
				}
			}
			require.Zero(t, e.Health().Markets[0].Refusals)
			t.Logf("%d sides replaced beside the old order, %d without room for both", whole, tight)
			require.Greater(t, whole, 100)
		})
	}
}

func TestReplacementWithoutRoomBesideTheOldOrder(t *testing.T) {
	t.Run("position", func(t *testing.T) {
		e, s := replaceEngine(t, newKeeperChain(t), 1, func(q *config.QuoterConfig) { q.MaxPositionUSD = usd(t, "1500") })
		round(t, e, s.keeperChain)
		for _, price := range []string{"60300", "59900"} {
			s.reset()
			s.move(price)
			requirePlan(t, s, round(t, e, s.keeperChain)[0])
			require.Equal(t, [2]int{0, 0}, s.least)
			require.Equal(t, 4, s.steps)
		}
	})
	for _, funds := range []int64{3100, 2050, 1100} {
		t.Run(fmt.Sprint("collateral ", funds), func(t *testing.T) {
			e, s := replaceEngine(t, newKeeperChain(t), 1, nil)
			s.fund(t, s.account, funds)
			round(t, e, s.keeperChain)
			before := len(orders(t, s))
			require.NotZero(t, before)
			for _, price := range []string{"60300", "59900", "59000"} {
				empty := false
				s.after = func(int) { empty = empty || len(orders(t, s)) == 0 }
				s.move(price)
				round(t, e, s.keeperChain)
				require.Len(t, orders(t, s), before)
				require.Equal(t, before == 1, empty, "the other side stands")
			}
			require.Zero(t, e.Health().Markets[0].Refusals)
		})
	}
}

func TestReplacementRefusedTakesTheOldOrderOut(t *testing.T) {
	t.Run("price", func(t *testing.T) {
		e, s := replaceEngine(t, newKeeperChain(t), 1, nil)
		round(t, e, s.keeperChain)
		s.move("60480")
		s.onPlace = func(o Order) error {
			if o.Buy {
				return refused(postOnlyWouldCrossReason)
			}
			return nil
		}
		plans, err := e.Round(context.Background(), s.ctx.BlockTime())
		require.ErrorContains(t, err, postOnlyWouldCrossReason)
		open := orders(t, s)
		require.Len(t, open, 1)
		require.True(t, sameOrder(open[0], plans[0][1]))
	})
	for _, failure := range []error{refused("PerpsPaused"), failed("transaction pending")} {
		t.Run(failure.Error(), func(t *testing.T) {
			e, s := replaceEngine(t, newKeeperChain(t), 2, nil)
			round(t, e, s.keeperChain)
			s.onPlace = func(Order) error { return failure }
			for i := 1; i <= 3; i++ {
				s.move(fmt.Sprint(60000 + 100*i))
				_, err := e.Round(context.Background(), s.ctx.BlockTime())
				require.Error(t, err)
				require.Empty(t, orders(t, s))
				if isRefusal(failure) {
					require.Equal(t, i, e.Health().Markets[0].Consecutive)
				}
			}
			require.Equal(t, isRefusal(failure), e.Health().Markets[0].RestUntil.After(s.ctx.BlockTime()))
		})
	}
}

func TestReplacementStalePriceWithdrawsEverything(t *testing.T) {
	for stop := 1; stop <= 3; stop++ {
		t.Run(fmt.Sprint(stop), func(t *testing.T) {
			e, s := replaceEngine(t, newKeeperChain(t), 1, nil)
			round(t, e, s.keeperChain)
			s.reset()
			s.move("60480")
			s.after = func(step int) {
				if step == stop {
					s.price(t, "60480", s.ctx.BlockTime().Add(-time.Minute))
				}
			}
			round(t, e, s.keeperChain)
			if stop < 3 { // the last read of the round precedes the third step
				require.Empty(t, orders(t, s))
				require.Nil(t, e.state(0).anchor)
			}
			round(t, e, s.keeperChain)
			require.Empty(t, orders(t, s))
		})
	}
}

func TestReplacementHonorsTheRoundBound(t *testing.T) {
	for levels := 1; levels <= 2; levels++ {
		for bound := 1; bound <= 4*levels+1; bound++ {
			t.Run(fmt.Sprintf("%d levels bound %d", levels, bound), func(t *testing.T) {
				e, s := replaceEngine(t, newKeeperChain(t), levels, func(q *config.QuoterConfig) { q.MaxTransactionsPerRound, q.MaxPositionUSD = bound, usd(t, "5000") })
				settle := func() {
					var plan []Order
					for i := 0; i < 10*levels; i++ {
						s.steps = 0
						plan = round(t, e, s.keeperChain)[0]
						require.LessOrEqual(t, s.steps, bound)
						if s.steps == 0 {
							requirePlan(t, s, plan)
							return
						}
					}
					t.Fatal("the ladder never settled")
				}
				settle()
				s.reset()
				s.move("60480")
				settle()
				if bound > 1 {
					require.GreaterOrEqual(t, s.least[0], levels)
					require.GreaterOrEqual(t, s.least[1], levels)
				}
			})
		}
	}
}

func TestReplacementRestartAtEveryStep(t *testing.T) {
	for levels := 1; levels <= 2; levels++ {
		for _, next := range []string{"60480", "60900", "59000"} {
			for stop := 0; stop < 4*levels; stop++ {
				t.Run(fmt.Sprintf("%d levels then %s after %d", levels, next, stop), func(t *testing.T) {
					c := newKeeperChain(t)
					e, s := replaceEngine(t, c, levels, nil)
					round(t, e, c)
					s.reset()
					s.move("60480")
					halt := func(Order) error {
						if s.steps >= stop {
							return failed("transaction pending")
						}
						return nil
					}
					s.onPlace, s.onCancel = halt, halt
					_, err := e.Round(context.Background(), c.ctx.BlockTime())
					require.Error(t, err)
					e, s = replaceEngine(t, c, levels, nil)
					s.move(next)
					plan := round(t, e, c)[0]
					requirePlan(t, s, plan)
					require.Positive(t, s.least[0])
					require.Positive(t, s.least[1])
				})
			}
		}
	}
}

func TestReplacementOldOrderTakenMeanwhile(t *testing.T) {
	e, s := replaceEngine(t, newKeeperChain(t), 1, nil)
	round(t, e, s.keeperChain)
	s.move("60480")
	taken := false
	s.onCancel = func(o Order) error {
		if !taken {
			taken = true
			_, err := s.k.CancelOrder(s.ctx, s.account, word(o.ID))
			require.NoError(t, err)
			return refused("transaction reverted")
		}
		return nil
	}
	requirePlan(t, s, round(t, e, s.keeperChain)[0])
	require.Zero(t, e.Health().Markets[0].Refusals)
	// A refusal while the order still rests stays a refusal.
	s.move("60900")
	s.onCancel = func(Order) error { return refused("transaction refused") }
	_, err := e.Round(context.Background(), s.ctx.BlockTime())
	require.Error(t, err)
	require.NotZero(t, e.Health().Markets[0].Refusals)
}

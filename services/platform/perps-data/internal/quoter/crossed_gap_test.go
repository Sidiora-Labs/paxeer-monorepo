package quoter

import (
	"context"
	"fmt"
	"math/big"
	"slices"
	"testing"
	"time"

	"github.com/ethereum/go-ethereum/accounts/abi"
	"github.com/stretchr/testify/require"
)

const gapSetting = "PERPS_QUOTER_MAX_CROSSED_GAP_BPS"

func TestCrossedGapSetting(t *testing.T) {
	old, b := newReplay(t, 1)
	for _, raw := range []string{"0", "1", "300", "1000", "1001", "-1", "+1", "3.5", "", " 1", "18446744073709551616"} {
		t.Run("value="+raw, func(t *testing.T) {
			t.Setenv(gapSetting, raw)
			_, err := New(b, old.cfg, old.log)
			if slices.Contains([]string{"0", "1", "300", "1000"}, raw) {
				require.NoError(t, err)
			} else {
				require.ErrorContains(t, err, gapSetting)
			}
		})
	}
	t.Run("fill", func(t *testing.T) {
		t.Setenv(gapSetting, "1")
		old.cfg.FillCrossed = true
		_, err := New(b, old.cfg, old.log)
		require.ErrorContains(t, err, "FILL_CROSSED")
	})
}

type gapBook struct {
	*replayBook
	bid, ask       map[uint64]*big.Int
	reads, probes  int
	free, position *big.Int
	race           bool
}

func newGapBook(t *testing.T, setting string, count int) (*Engine, *gapBook) {
	t.Helper()
	t.Setenv(gapSetting, setting)
	e, b := newReplay(t, count)
	b.price.Index = usd(t, "1529.41")
	b.price.Mark = b.price.Index
	book := &gapBook{replayBook: b, bid: map[uint64]*big.Int{}, ask: map[uint64]*big.Int{}}
	e.chain = book
	return e, book
}
func (b *gapBook) Snapshot(ctx context.Context, id uint64) (Snapshot, error) {
	b.reads++
	s, err := b.replayBook.Snapshot(ctx, id)
	s.Market.Tick = big.NewInt(10000000000000000)
	s.Block = big.NewInt(42)
	if b.free != nil {
		s.FreeUSD = b.free
	}
	if b.position != nil {
		s.PositionBase = b.position
	}
	return s, err
}
func (b *gapBook) crosses(o Order) bool {
	if o.Buy {
		return b.ask[o.Market] != nil && b.ask[o.Market].Cmp(o.Price) <= 0
	}
	return b.bid[o.Market] != nil && b.bid[o.Market].Cmp(o.Price) >= 0
}
func (b *gapBook) WouldCross(_ context.Context, block *big.Int, o Order) bool {
	b.probes++
	if block.Int64() != 42 || o.Take || o.Price.Sign() <= 0 || new(big.Int).Mod(o.Price, big.NewInt(10000000000000000)).Sign() != 0 {
		panic("invalid post-only probe")
	}
	for _, own := range b.orders {
		if own.Market == o.Market && !noSelfCross(o, []Order{own}) {
			return true
		}
	}
	return b.crosses(o)
}
func (b *gapBook) Place(ctx context.Context, o Order) error {
	if o.Take || !noSelfCross(o, ordersFor(b.orders, o.Market)) {
		panic("unsafe placement")
	}
	if !o.Buy && b.race {
		delete(b.bid, o.Market)
		b.race = false
		b.actions = append(b.actions, "race")
		return refused(postOnlyWouldCrossReason)
	}
	if b.crosses(o) {
		b.sent = append(b.sent, o)
		b.actions = append(b.actions, "refused")
		return refused(postOnlyWouldCrossReason)
	}
	return b.replayBook.Place(ctx, o)
}
func ordersFor(all []Order, id uint64) []Order {
	return slices.DeleteFunc(slices.Clone(all), func(o Order) bool { return o.Market != id })
}

func TestCrossedGapETH(t *testing.T) {
	for _, buy := range []bool{false, true} {
		for _, setting := range []string{"300", "0", "100"} {
			t.Run(fmt.Sprintf("buy=%t/gap=%s", buy, setting), func(t *testing.T) {
				e, b := newGapBook(t, setting, 1)
				want := usd(t, "1562.14")
				if buy {
					b.ask[0] = usd(t, "1496.69")
					want = usd(t, "1496.68")
				} else {
					b.bid[0] = usd(t, "1562.13")
				}
				snap, err := b.Snapshot(t.Context(), 0)
				require.NoError(t, err)
				b.reads = 0
				plans, err := e.Round(t.Context(), b.price.Time)
				original := Ladder(snap.Market, b.price.Index, e.cfg, uint64(b.price.Time.UnixMilli()))
				if setting == "0" {
					require.ErrorContains(t, err, postOnlyWouldCrossReason)
					require.Equal(t, original, plans[0])
					require.Zero(t, b.probes)
					require.Equal(t, 6, b.reads)
					require.Equal(t, []Order{original[0], original[2], original[1], original[3]}, b.sent)
					require.Len(t, b.orders, 2)
					return
				}
				require.NoError(t, err)
				if setting == "100" {
					require.Len(t, b.sent, 2)
					for _, o := range b.sent {
						require.NotEqual(t, buy, o.Buy)
					}
					return
				}
				require.Len(t, b.orders, 4)
				for i, o := range plans[0] {
					before := original[i]
					if o.Buy != buy {
						require.Equal(t, before, o)
						continue
					}
					if o.Level == 1 {
						require.Equal(t, want, o.Price)
					} else {
						require.Equal(t, new(big.Int).Sub(before.Price, original[i-2].Price), new(big.Int).Sub(o.Price, want))
					}
					require.Zero(t, new(big.Int).Mod(o.Base, snap.Market.Lot).Sign())
					require.True(t, o.SizeUSD.Cmp(e.cfg.LevelUSD) <= 0)
					require.Equal(t, o.Base, new(big.Int).Quo(new(big.Int).Mul(o.SizeUSD, unit), o.Price))
					require.False(t, outside(o.Price, b.price.Index, 300))
				}
				t.Logf("reads=%d probes=%d transactions=%d", b.reads, b.probes, e.Health().TransactionsLastRound)
			})
		}
	}
}

func TestCrossedGapRenewal(t *testing.T) {
	e, b := newGapBook(t, "300", 1)
	b.bid[0] = usd(t, "1562.13")
	e.cfg.MaxQuoteAge = time.Hour
	for i := range 200 {
		b.set(b.price.Time.Add(2*time.Second), b.price.Index, b.price.Mark)
		b.round(t, e, b.price.Time)
		require.Len(t, b.orders, 4)
		if i > 0 {
			require.Zero(t, e.Health().TransactionsLastRound)
		}
	}
	t.Logf("200 rounds, %d actions, %d probes", len(b.actions), b.probes)
	for _, tc := range []struct {
		bid, want string
		renew     bool
	}{
		{"1561.20", "1562.14", false},
		{"1559.90", "1559.91", true},
		{"1563.01", "1563.02", true},
		{"", "1533.24", true},
	} {
		if tc.bid == "" {
			delete(b.bid, 0)
		} else {
			b.bid[0] = usd(t, tc.bid)
		}
		b.round(t, e, b.price.Time)
		_, ask := best(b.orders)
		require.Equal(t, usd(t, tc.want), ask)
		require.Equal(t, tc.renew, e.Health().TransactionsLastRound > 0)
	}
}

func TestCrossedGapOwn(t *testing.T) {
	e, b := newGapBook(t, "300", 1)
	snap, _ := b.Snapshot(t.Context(), 0)
	own := Ladder(snap.Market, b.price.Index, e.cfg, 42)[0]
	own.ID = big.NewInt(123)
	own.Price = usd(t, "1535")
	b.orders = []Order{own}
	b.round(t, e, b.price.Time)
	_, ask := best(b.orders)
	require.Equal(t, usd(t, "1533.24"), ask)
	require.Len(t, b.orders, 4)
}

func TestCrossedGapRace(t *testing.T) {
	e, b := newGapBook(t, "300", 1)
	b.bid[0] = usd(t, "1562.13")
	b.race = true
	e.cfg.RefusalLimit = 1
	plans, err := e.Round(t.Context(), b.price.Time)
	require.ErrorContains(t, err, postOnlyWouldCrossReason)
	require.Equal(t, usd(t, "1562.14"), plans[0][1].Price)
	h := e.Health().Markets[0]
	require.Zero(t, h.Consecutive)
	require.True(t, h.RestUntil.IsZero())
	b.round(t, e, b.price.Time)
	_, ask := best(b.orders)
	require.Equal(t, usd(t, "1533.24"), ask)
	require.Len(t, b.orders, 4)
}

func TestCrossedGapMarketsAndBudget(t *testing.T) {
	e, b := newGapBook(t, "300", 3)
	b.bid[0] = usd(t, "1562.13")
	b.ask[1] = usd(t, "1496.69")
	e.cfg.MaxTransactionsPerRound = 3
	for range 6 {
		b.round(t, e, b.price.Time)
	}
	require.Len(t, b.orders, 12)
	for i, prices := range [][2]string{{"1525.58", "1562.14"}, {"1496.68", "1533.24"}, {"1525.58", "1533.24"}} {
		bid, ask := best(ordersFor(b.orders, uint64(i)))
		require.Equal(t, usd(t, prices[0]), bid)
		require.Equal(t, usd(t, prices[1]), ask)
	}
}

func TestCrossedGapKeeper(t *testing.T) {
	for _, buy := range []bool{true, false} {
		t.Run(fmt.Sprint(buy), func(t *testing.T) {
			t.Setenv(gapSetting, "300")
			c := newKeeperChain(t)
			price := "59400"
			if buy {
				price = "60600"
			}
			maker := restCrossedOrder(t, c, buy, price)
			e, _ := testEngine(t, c, nil)
			round(t, e, c)
			open := orders(t, c)
			require.Len(t, open, 4)
			bid, ask := best(open)
			if buy {
				require.Equal(t, usd(t, "60600.1"), ask)
			} else {
				require.Equal(t, usd(t, "59399.9"), bid)
			}
			stored, err := c.k.GetOrder(c.ctx, maker.ID)
			require.NoError(t, err)
			require.Equal(t, maker, stored)
			round(t, e, c)
			require.Equal(t, open, orders(t, c))
			_, err = c.k.CancelOrder(c.ctx, maker.Account, maker.ID)
			require.NoError(t, err)
			round(t, e, c)
			bid, ask = best(orders(t, c))
			require.Equal(t, usd(t, "59940"), bid)
			require.Equal(t, usd(t, "60060"), ask)
		})
	}
}

func TestCrossedGapOutwardOnly(t *testing.T) {
	for _, buy := range []bool{false, true} {
		for _, pos := range []string{"flat", "long", "short"} {
			t.Run(fmt.Sprintf("buy=%t/%s", buy, pos), func(t *testing.T) {
				e, b := newGapBook(t, "300", 1)
				e.cfg.Levels = 16
				e.cfg.MaxTransactionsPerRound = 64
				e.cfg.InventoryOffsetBPS = 10
				b.position = new(big.Int)
				if pos != "flat" {
					b.position = usd(t, "0.2")
					if pos == "short" {
						b.position.Neg(b.position)
					}
				}
				e.cfg.Mode = "dry"
				snap, _ := b.Snapshot(t.Context(), 0)
				offset := inventoryOffset(b.position, b.price.Index, e.cfg.MaxPositionUSD, 10)
				plain := ladderWithOffset(snap.Market, b.price.Index, e.cfg, 1, offset)
				first := plain[1]
				if buy {
					first = plain[0]
				}
				for _, ticks := range []int64{-1, 0, 1, 55, 701, 2307, 3900, 5000} {
					delta := new(big.Int).Mul(big.NewInt(ticks), snap.Market.Tick)
					if buy {
						b.ask[0] = new(big.Int).Sub(first.Price, delta)
					} else {
						b.bid[0] = new(big.Int).Add(first.Price, delta)
					}
					e.state(0).anchor = nil
					plans, err := e.Round(t.Context(), b.price.Time)
					require.NoError(t, err)
					for _, o := range plans[0] {
						i := 2 * (o.Level - 1)
						if !o.Buy {
							i++
						}
						outward := new(big.Int).Sub(o.Price, plain[i].Price)
						if o.Buy {
							outward.Neg(outward)
						}
						require.GreaterOrEqual(t, outward.Sign(), 0)
						if o.Buy == buy && ticks >= 0 {
							require.Equal(t, new(big.Int).Add(delta, snap.Market.Tick), outward)
							require.False(t, outside(o.Price, b.price.Index, 300))
						} else {
							require.Zero(t, outward.Sign())
						}
						require.False(t, b.crosses(o))
					}
				}
			})
		}
	}
}

func TestCrossedGapLimits(t *testing.T) {
	for _, kind := range []string{"cap", "collateral", "edge", "beyond", "stale", "jump", "stop", "handover"} {
		t.Run(kind, func(t *testing.T) {
			e, b := newGapBook(t, "300", 1)
			b.price.Index = usd(t, "1500")
			b.price.Mark = b.price.Index
			b.bid[0] = usd(t, "1544.99")
			if kind == "beyond" {
				b.bid[0] = usd(t, "1545")
			}
			if kind == "cap" {
				b.position = new(big.Int).Neg(usd(t, "0.34"))
			}
			if kind == "collateral" {
				b.free = usd(t, "12")
			}
			b.round(t, e, b.price.Time)
			bid, ask := best(b.orders)
			if kind == "collateral" {
				require.Empty(t, b.sent)
				return
			}
			require.NotNil(t, bid)
			if kind == "beyond" || kind == "cap" {
				require.Nil(t, ask)
				require.Len(t, b.sent, 2)
				return
			}
			require.Equal(t, usd(t, "1545"), ask)
			require.Len(t, b.orders, 3)
			switch kind {
			case "edge":
				b.round(t, e, b.price.Time)
				require.Len(t, b.actions, 3)
				return
			case "stale":
				b.price.Time = b.price.Time.Add(-11 * time.Second)
				b.round(t, e, b.price.BlockTime)
			case "jump":
				b.price.Index = usd(t, "1800")
				b.round(t, e, b.price.Time)
			default:
				e.cfg.Handover = kind == "handover"
				ctx, cancel := context.WithCancel(t.Context())
				cancel()
				require.NoError(t, e.Run(ctx, nil, func() bool { return true }))
				if e.cfg.Handover {
					require.Len(t, b.orders, 3)
					return
				}
			}
			require.Empty(t, b.orders)
		})
	}
}

func TestCrossedGapRPC(t *testing.T) {
	for _, reason := range []string{postOnlyWouldCrossReason, "PerpsPaused"} {
		t.Run(reason, func(t *testing.T) {
			t.Setenv(gapSetting, "300")
			r, n := newReadWaveRPC(t)
			n.fail = "placeOrder"
			n.failReason = reason
			e, _ := newReplay(t, 1)
			e.chain = r
			e.cfg.Mode = "dry"
			plans, err := e.Round(t.Context(), time.Now())
			if reason == postOnlyWouldCrossReason {
				require.NoError(t, err)
				require.Empty(t, plans[0], "even the boundary would cross")
			} else {
				require.ErrorContains(t, err, reason)
			}
			n.mu.Lock()
			defer n.mu.Unlock()
			probes := 0
			for _, call := range n.calls {
				if call.method != "placeOrder" {
					continue
				}
				probes++
				probe := abi.ConvertType(call.args[0], new(orderParams)).(*orderParams)
				require.Equal(t, "0xc", call.block)
				require.Equal(t, uint8(3), probe.TimeInForce)
				require.Zero(t, probe.Cloid)
				require.Equal(t, r.account, call.from)
			}
			require.Positive(t, probes)
			require.Zero(t, e.Health().TransactionsLastRound)
		})
	}
}

func TestCrossedGapHandoverKeepsPrices(t *testing.T) {
	first, b := newGapBook(t, "300", 1)
	b.bid[0] = usd(t, "1562.13")
	b.round(t, first, b.price.Time)
	require.Len(t, b.orders, 4)
	saved := slices.Clone(b.orders)
	first.cfg.Handover = true
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	require.NoError(t, first.Run(ctx, nil, func() bool { return true }))
	second, err := New(b, first.cfg, first.log)
	require.NoError(t, err)
	b.round(t, second, b.price.Time.Add(time.Second))
	require.Zero(t, second.Health().TransactionsLastRound)
	require.Equal(t, saved, b.orders)
}

func TestCrossedGapSmallWithdrawal(t *testing.T) {
	e, b := newGapBook(t, "300", 1)
	b.bid[0] = usd(t, "1533.24")
	b.round(t, e, b.price.Time)
	_, ask := best(b.orders)
	require.Equal(t, usd(t, "1533.25"), ask)
	delete(b.bid, 0)
	b.round(t, e, b.price.Time)
	require.Zero(t, e.Health().TransactionsLastRound)
	b.set(b.price.Time.Add(e.cfg.MaxQuoteAge), b.price.Index, b.price.Mark)
	b.round(t, e, b.price.Time)
	_, ask = best(b.orders)
	require.Equal(t, usd(t, "1533.24"), ask)
}

func TestCrossedGapSweep(t *testing.T) {
	t.Setenv(gapSetting, "300")
	c := newKeeperChain(t)
	maker := restCrossedOrder(t, c, true, "60600")
	e, _ := testEngine(t, c, nil)
	s := &sweepChain{keeperChain: c}
	e.chain = s
	round(t, e, c)
	round(t, e, c)
	require.Zero(t, e.Health().TransactionsLastRound)
	_, err := c.k.CancelOrder(c.ctx, maker.Account, maker.ID)
	require.NoError(t, err)
	round(t, e, c)
	_, ask := best(orders(t, c))
	require.Equal(t, usd(t, "60060"), ask)
}

func TestCrossedGapNoWiderOrdinaryBand(t *testing.T) {
	e, b := newGapBook(t, "300", 1)
	b.bid[0] = usd(t, "1562.13")
	b.round(t, e, b.price.Time)
	require.Len(t, b.orders, 4)
	for i, o := range b.orders {
		if o.Buy && o.Level == 1 {
			b.orders[i].Price = usd(t, "1499")
		}
	}
	b.actions = nil
	b.round(t, e, b.price.Time)
	require.Equal(t, "cancel", b.actions[0])
	require.Len(t, b.orders, 4)
	b.actions = nil
	b.price.Index = usd(t, "1516.5")
	b.round(t, e, b.price.Time)
	require.Equal(t, "cancel", b.actions[0])
	for _, o := range b.orders {
		require.True(t, o.Buy)
	}
}

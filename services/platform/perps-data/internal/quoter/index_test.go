package quoter

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"math/big"
	"slices"
	"strings"
	"testing"
	"time"

	perpskeeper "github.com/Sidiora-Labs/Paxeer-X-Network/modules/perps/keeper"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-data/internal/config"
	"github.com/stretchr/testify/require"
)

// replayBook keeps confirmed orders in memory. The real engine decides every
// placement and cancellation, including restart, renewal and budget handling.
type replayBook struct {
	ids        []uint64
	price      Price
	orders     []Order
	next       int64
	badRead    bool
	beforeRead func(uint64)
	sent       []Order
	actions    []string
	foreignBid *big.Int
}

func newReplay(t *testing.T, count int) (*Engine, *replayBook) {
	t.Helper()
	b := &replayBook{}
	for id := range count {
		b.ids = append(b.ids, uint64(id))
	}
	b.set(time.Unix(1700000000, 0), usd(t, "50000"), usd(t, "50000"))
	q := config.DefaultQuoterConfig()
	q.Mode, q.KeyFile = "live", "unused"
	q.SpreadBPS, q.StepBPS, q.RefreshBPS = 25, 10, 12
	e, err := New(b, q, slog.New(slog.NewTextHandler(io.Discard, nil)))
	require.NoError(t, err)
	return e, b
}
func (b *replayBook) set(now time.Time, index, mark *big.Int) {
	b.price = Price{Index: index, Mark: mark, Time: now, BlockTime: now, Fresh: true}
}
func (b *replayBook) ActiveMarkets(context.Context) ([]uint64, error) {
	return slices.Clone(b.ids), nil
}
func (b *replayBook) Orders(context.Context) ([]Order, error) { return slices.Clone(b.orders), nil }
func (b *replayBook) Snapshot(_ context.Context, id uint64) (Snapshot, error) {
	if b.beforeRead != nil {
		b.beforeRead(id)
	}
	if b.badRead {
		return Snapshot{}, errors.New("unavailable")
	}
	s := Snapshot{Market: Market{ID: id, Enabled: true, Tick: big.NewInt(100000000000000000), Lot: big.NewInt(10000000000000), MinOrderUSD: minimumOrderUSD}, Price: b.price, FreeUSD: new(big.Int).Mul(unit, big.NewInt(100000)), PositionBase: new(big.Int)}
	for _, o := range b.orders {
		if o.Market == id {
			s.Orders = append(s.Orders, o)
		}
	}
	return s, nil
}
func (b *replayBook) Place(_ context.Context, o Order) error {
	b.sent = append(b.sent, o)
	b.actions = append(b.actions, "place")
	if o.Take {
		return nil
	}
	if b.foreignBid != nil && !o.Buy && o.Price.Cmp(b.foreignBid) <= 0 {
		return refused(postOnlyWouldCrossReason)
	}
	b.next++
	o.ID = big.NewInt(b.next)
	b.orders = append(b.orders, o)
	return nil
}
func (b *replayBook) Cancel(_ context.Context, o Order) error {
	b.actions = append(b.actions, "cancel")
	b.orders = slices.DeleteFunc(b.orders, func(x Order) bool { return x.ID.Cmp(o.ID) == 0 })
	return nil
}
func (b *replayBook) round(t *testing.T, e *Engine, at time.Time) {
	t.Helper()
	_, err := e.Round(context.Background(), at)
	if b.badRead {
		require.Error(t, err)
	} else if err != nil && b.foreignBid != nil {
		require.ErrorContains(t, err, postOnlyWouldCrossReason)
	} else {
		require.NoError(t, err)
	}
	require.LessOrEqual(t, e.Health().TransactionsLastRound, e.cfg.MaxTransactionsPerRound)
}
func gap(price, index *big.Int) float64 {
	r := new(big.Rat).SetFrac(new(big.Int).Sub(price, index), index)
	f, _ := r.Float64()
	return f * 10000
}
func best(orders []Order) (bid, ask *big.Int) {
	for _, o := range orders {
		if o.Buy && (bid == nil || o.Price.Cmp(bid) > 0) {
			bid = o.Price
		}
		if !o.Buy && (ask == nil || o.Price.Cmp(ask) < 0) {
			ask = o.Price
		}
	}
	return
}

// Copy the signed arithmetic of keeper/mark.go:emaBasis. ComputeMark itself
// is imported, with the previous trade fixed at the initial price.
func replayMark(previous, index, mid, bid, ask, last *big.Int) (*big.Int, *big.Int) {
	observed := new(big.Int).Sub(mid, index)
	step := new(big.Int).Sub(observed, previous)
	step.Mul(step, big.NewInt(2000)).Quo(step, big.NewInt(152000))
	basis := new(big.Int).Add(previous, step)
	signed := new(big.Int).Mod(basis, new(big.Int).Lsh(big.NewInt(1), 256))
	mark := perpskeeper.ComputeMark(word(index), word(signed), word(bid), word(ask), word(last), word(index))
	return basis, mark.ToBig()
}

func TestIndexReplay(t *testing.T) {
	for _, direction := range []int64{-1, 1, 0} {
		t.Run(map[int64]string{-1: "down", 1: "up", 0: "foreign"}[direction], func(t *testing.T) {
			e, b := newReplay(t, 1)
			start := b.price.Time
			initial := b.price.Index
			basis := new(big.Int)
			misses := 0
			worst := 0.0
			for i := int64(0); i <= 9000; i++ {
				index := new(big.Int).Mul(initial, big.NewInt(300000+i))
				if direction <= 0 {
					index.Mul(initial, big.NewInt(300000-i))
				}
				index.Quo(index, big.NewInt(300000))
				bid, ask := best(b.orders)
				mark := initial
				if direction == 0 {
					b.foreignBid = new(big.Int).Quo(new(big.Int).Mul(index, big.NewInt(1025)), big.NewInt(1000))
					mark = b.foreignBid
				} else if i > 0 {
					require.NotNil(t, bid)
					require.NotNil(t, ask)
					mid := new(big.Int).Quo(new(big.Int).Add(bid, ask), big.NewInt(2))
					basis, mark = replayMark(basis, index, mid, bid, ask, initial)
				}
				b.set(start.Add(time.Duration(i)*2*time.Second), index, mark)
				b.sent = nil
				b.round(t, e, b.price.Time)
				bid, ask = best(b.orders)
				require.NotNil(t, bid)
				center := bid
				if ask != nil {
					center = new(big.Int).Quo(new(big.Int).Add(bid, ask), big.NewInt(2))
				}
				if ask != nil {
					g := gap(center, index)
					worst = max(worst, g, -g)
				}
				if i%1800 == 0 {
					t.Logf("hour %d center %.4f bps mark %.4f bps", i/1800, gap(center, index), gap(mark, index))
				}
				if slices.ContainsFunc(append(slices.Clone(b.orders), b.sent...), func(o Order) bool { g := gap(o.Price, index); return g > 65 || g < -65 }) {
					misses++
				}
			}
			t.Logf("worst midpoint gap %.4f bps, %d band misses", worst, misses)
			require.Less(t, worst, 12.1)
			require.Zero(t, misses, "rounds with out-of-band resting orders or attempts")
		})
	}
}

func TestIndexStep(t *testing.T) {
	for _, held := range []bool{false, true} {
		t.Run(fmt.Sprintf("held=%t", held), func(t *testing.T) {
			e, b := newReplay(t, 17)
			for range 9 {
				b.round(t, e, b.price.Time)
			}
			require.Len(t, b.orders, 68)
			b.actions = nil
			index := usd(t, "48500")
			mark := index
			if held {
				mark = b.price.Mark
			}
			for round := 1; round <= 30; round++ {
				b.set(b.price.Time.Add(2*time.Second), index, mark)
				b.round(t, e, b.price.Time)
				if !slices.ContainsFunc(b.orders, func(o Order) bool { return gap(o.Price, index) > 65 || gap(o.Price, index) < -65 }) {
					t.Logf("clear round %d elapsed %ds since first observation, %ds including one interval", round, (round-1)*2, round*2)
					require.Equal(t, 9, round)
					require.NotContains(t, b.actions[:68], "place")
					return
				}
			}
			t.Fatal("still outside after 30 rounds (60s)")
		})
	}
}

func TestIndexExpiry(t *testing.T) {
	for _, kind := range []string{"old", "not fresh", "zero", "missing", "stalled block", "read errors"} {
		t.Run(kind, func(t *testing.T) {
			e, b := newReplay(t, 1)
			now := b.price.Time
			b.round(t, e, now)
			require.Len(t, b.orders, 4)
			good := b.price
			switch kind {
			case "old":
				b.price.Time = now.Add(-11 * time.Second)
			case "not fresh":
				b.price.Fresh = false
			case "zero":
				b.price.Index = new(big.Int)
			case "missing":
				b.price.Index = nil
			case "stalled block":
				b.price.BlockTime = now.Add(-11 * time.Second)
			case "read errors":
				b.badRead = true
				b.round(t, e, now)
				require.Len(t, b.orders, 4)
				require.Zero(t, e.Health().TransactionsLastRound)
			}
			b.round(t, e, now)
			require.Empty(t, b.orders)
			b.badRead = false
			b.price = good
			b.round(t, e, now)
			require.Len(t, b.orders, 4)
		})
	}
}

func TestIndexRestart(t *testing.T) {
	old, b := newReplay(t, 1)
	b.round(t, old, b.price.Time)
	b.price.Index = usd(t, "48500")
	e, err := New(b, old.cfg, old.log)
	require.NoError(t, err)
	b.actions = nil
	b.round(t, e, b.price.Time)
	require.Len(t, b.orders, 4)
	require.Equal(t, []string{"cancel", "cancel", "cancel", "cancel", "place", "place", "place", "place"}, b.actions)
}

func TestIndexPreSend(t *testing.T) {
	e, b := newReplay(t, 1)
	n := 0
	b.beforeRead = func(uint64) {
		n++
		if n == 2 {
			b.price.Index = usd(t, "48500")
		}
	}
	b.round(t, e, b.price.Time)
	require.Empty(t, b.sent)
}

func TestIndexRisk(t *testing.T) {
	for _, mark := range []string{"48000", "52000"} {
		t.Run(mark, func(t *testing.T) {
			e, b := newReplay(t, 1)
			b.price.Mark = usd(t, mark)
			s, err := b.Snapshot(context.Background(), 0)
			require.NoError(t, err)
			high := usd(t, "50000")
			if b.price.Mark.Cmp(high) > 0 {
				high = b.price.Mark
			}
			target := Order{Base: clone(unit), Price: usd(t, "47000"), Buy: true}
			require.False(t, fitsPosition(s, target, new(big.Int).Sub(high, big.NewInt(1))))
			require.True(t, fitsPosition(s, target, high))
			e.cfg.MaxPositionUSD = usd(t, "500")
			e.cfg.InventoryOffsetBPS = 10
			s.PositionBase = usd(t, "0.005")
			state := e.state(0)
			e.renew(state, s, b.price.Time)
			require.Equal(t, b.price.Index, state.anchor)
			require.Equal(t, int64(-5), state.offset)
		})
	}
}

func TestIndexJump(t *testing.T) {
	for _, transient := range []bool{false, true} {
		t.Run(fmt.Sprintf("transient=%t", transient), func(t *testing.T) {
			e, b := newReplay(t, 1)
			var log bytes.Buffer
			e.log = slog.New(slog.NewJSONHandler(&log, nil))
			b.round(t, e, b.price.Time)
			b.price.Index = usd(t, "56000")
			b.round(t, e, b.price.Time)
			require.Empty(t, b.orders)
			if transient {
				b.price.Index = usd(t, "50000")
				b.round(t, e, b.price.Time)
				require.Empty(t, b.orders)
			}
			b.round(t, e, b.price.Time)
			require.Empty(t, b.orders)
			b.round(t, e, b.price.Time)
			require.Len(t, b.orders, 4)
			require.Equal(t, 1, strings.Count(log.String(), "quoter index jump"))
		})
	}
}

type crossedReplay struct {
	*replayBook
	free, position *big.Int
	checks         int
}

func (b *crossedReplay) Snapshot(ctx context.Context, id uint64) (Snapshot, error) {
	s, err := b.replayBook.Snapshot(ctx, id)
	s.FreeUSD = b.free
	s.PositionBase = b.position
	return s, err
}
func (b *crossedReplay) WouldCross(_ context.Context, _ *big.Int, o Order) bool {
	b.checks++
	return !o.Buy && b.foreignBid.Cmp(o.Price) >= 0
}

func TestIndexCrossedLimits(t *testing.T) {
	for _, kind := range []string{"off", "on", "equal", "cap", "collateral", "exact"} {
		t.Run(kind, func(t *testing.T) {
			e, b := newReplay(t, 1)
			e.cfg.FillCrossed = kind != "off"
			b.price.Mark = usd(t, "52000")
			snap, _ := b.Snapshot(context.Background(), 0)
			sell := Ladder(snap.Market, b.price.Index, e.cfg, 1)[1]
			b.foreignBid = usd(t, "51250")
			c := &crossedReplay{replayBook: b, free: usd(t, "1000"), position: new(big.Int)}
			e.chain = c
			switch kind {
			case "equal":
				b.foreignBid = sell.Price
			case "cap":
				c.position.Neg(new(big.Int).Quo(new(big.Int).Mul(e.cfg.MaxPositionUSD, unit), b.price.Mark))
			case "collateral", "exact":
				c.free = reserveUSD(sell, b.price.Mark, 0)
				if kind == "collateral" {
					c.free.Sub(c.free, big.NewInt(1))
				}
			}
			b.round(t, e, b.price.Time)
			taken := 0
			for _, o := range b.sent {
				if o.Take {
					taken++
					require.Equal(t, sell.Price, o.Price)
					require.Equal(t, sell.Base, o.Base)
				}
			}
			if kind == "on" || kind == "exact" {
				require.Equal(t, 1, taken)
			} else {
				require.Zero(t, taken)
			}
			if kind == "off" {
				require.Zero(t, c.checks)
				require.Len(t, b.orders, 2)
			}
		})
	}
}

func TestIndexVisibility(t *testing.T) {
	e, b := newReplay(t, 2)
	var logs bytes.Buffer
	e.log = slog.New(slog.NewJSONHandler(&logs, nil))
	start := b.price.Time
	for _, minute := range []int{0, 1, 9, 10, 11, 12} {
		mark := usd(t, "49500")
		if minute > 10 {
			mark = usd(t, "50250")
		}
		b.set(start.Add(time.Duration(minute)*time.Minute), b.price.Index, mark)
		b.round(t, e, b.price.Time)
	}
	require.Equal(t, 4, strings.Count(logs.String(), `"msg":"quoter mark apart"`))
	require.Equal(t, 2, strings.Count(logs.String(), `"msg":"quoter mark recovered"`))
	for _, m := range e.Health().Markets {
		require.Equal(t, b.price.Index.String(), m.Index)
		require.Equal(t, b.price.Mark.String(), m.Mark)
		require.Equal(t, 50.0, m.MarkGapBPS)
		require.Equal(t, usd(t, "49875").String(), m.BestBid)
		require.Equal(t, usd(t, "50125").String(), m.BestAsk)
	}
	for _, line := range strings.Split(logs.String(), "\n") {
		if strings.Contains(line, `"msg":"quoter round"`) {
			for _, field := range []string{`"market":0`, `"market":1`, `"index":`, `"mark":`, `"markGapBps":`, `"bestBid":`, `"bestAsk":`} {
				require.Contains(t, line, field)
			}
			require.NotContains(t, line, "unused")
		}
	}
	require.Contains(t, logs.String(), `"markGapBps":-100`)
}

type unavailableAccount struct{ *replayBook }

func (b unavailableAccount) Orders(context.Context) ([]Order, error) {
	return nil, errors.New("unavailable")
}
func (b unavailableAccount) ActiveMarkets(context.Context) ([]uint64, error) {
	return nil, errors.New("unavailable")
}

func TestIndexAccountReadFailure(t *testing.T) {
	e, b := newReplay(t, 1)
	b.round(t, e, b.price.Time)
	e.chain = unavailableAccount{b}
	b.badRead = true
	b.round(t, e, b.price.Time)
	require.Len(t, b.orders, 4)
	b.round(t, e, b.price.Time)
	require.Empty(t, b.orders)
}

func TestIndexClosingRead(t *testing.T) {
	e, b := newReplay(t, 1)
	b.beforeRead = func(uint64) {
		if len(b.sent) == 4 {
			b.price.Index = usd(t, "48500")
		}
	}
	b.round(t, e, b.price.Time)
	require.Len(t, b.sent, 4)
	require.Empty(t, b.orders)
	require.Empty(t, e.Health().Markets[0].Orders)
}

func TestIndexPriorityAheadOfPreferredMarket(t *testing.T) {
	e, b := newReplay(t, 2)
	b.round(t, e, b.price.Time)
	first := uint64(0)
	e.cfg.FirstMarket = &first
	e.cfg.MaxTransactionsPerRound = 1
	b.actions = nil
	b.orders = slices.DeleteFunc(b.orders, func(o Order) bool { return o.Market == 0 })
	b.price.Index = usd(t, "48500")
	b.round(t, e, b.price.Time)
	require.Equal(t, []string{"cancel"}, b.actions)
	require.Len(t, b.orders, 3)
}

func TestIndexTickBoundary(t *testing.T) {
	e, b := newReplay(t, 1)
	e.cfg.MaxIndexGapBPS = 1
	e.cfg.InventoryOffsetBPS = 3
	for _, side := range []int64{-1, 1} {
		limit := new(big.Int).Mul(b.price.Index, big.NewInt(10000+side*39))
		limit.Quo(limit, big.NewInt(10000))
		require.False(t, e.outside(Order{Price: limit}, b.price.Index))
		limit.Add(limit, big.NewInt(side))
		require.True(t, e.outside(Order{Price: limit}, b.price.Index))
	}
	b.price.Index = usd(t, "10")
	b.price.Mark = b.price.Index
	b.round(t, e, b.price.Time)
	require.Empty(t, b.sent, "the tick rounds beyond the band")
}

func TestIndexReserveBothDirections(t *testing.T) {
	for _, mark := range []string{"48000", "52000"} {
		for _, mode := range []string{"dry", "live"} {
			t.Run(mode+"/"+mark, func(t *testing.T) {
				e, b := newReplay(t, 1)
				e.cfg.Mode = mode
				b.price.Mark = usd(t, mark)
				s, _ := b.Snapshot(context.Background(), 0)
				bid := Ladder(s.Market, b.price.Index, e.cfg, 1)[0]
				high := b.price.Index
				if b.price.Mark.Cmp(high) > 0 {
					high = b.price.Mark
				}
				edge := reserveUSD(bid, high, 0)
				require.GreaterOrEqual(t, edge.Cmp(reserveUSD(bid, b.price.Mark, 0)), 0)
				c := &crossedReplay{replayBook: b, free: new(big.Int).Sub(edge, big.NewInt(1)), position: new(big.Int)}
				e.chain = c
				var logs bytes.Buffer
				e.log = slog.New(slog.NewJSONHandler(&logs, nil))
				b.round(t, e, b.price.Time)
				require.NotContains(t, logs.String(), "side=buy level=1")
				logs.Reset()
				c.free = edge
				b.round(t, e, b.price.Time)
				require.Contains(t, logs.String(), "side=buy level=1")
			})
		}
	}
}

func TestIndexStopHandover(t *testing.T) {
	for _, keep := range []bool{false, true} {
		e, b := newReplay(t, 1)
		b.round(t, e, b.price.Time)
		b.price.Index = usd(t, "48500")
		e.cfg.Handover = keep
		ctx, cancel := context.WithCancel(context.Background())
		cancel()
		require.NoError(t, e.Run(ctx, nil, func() bool { return true }))
		if keep {
			require.Len(t, b.orders, 4)
		} else {
			require.Empty(t, b.orders)
		}
		require.Equal(t, len(b.orders), e.Health().OrdersLeft)
	}
}

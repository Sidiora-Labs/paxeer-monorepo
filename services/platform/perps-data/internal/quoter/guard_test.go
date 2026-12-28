package quoter

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"math/big"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-data/internal/config"
	"github.com/stretchr/testify/require"
)

type guardBook struct {
	now                time.Time
	index, mark        []*big.Int
	orders, sent       []Order
	calls              []string
	serial             int64
	stale, broken, lag bool
	failures           int
	pnl                int64
	before             func()
}

func dollarsGuard(n int64) *big.Int { return new(big.Int).Mul(big.NewInt(n), unit) }

func guardFixture(t *testing.T) (*guardBook, config.QuoterConfig) {
	t.Helper()
	q := config.DefaultQuoterConfig()
	q.Mode, q.KeyFile = "live", "unused"
	q.Levels = 1
	q.MaxTransactionsPerRound = 32
	q.Guard.MoveBPS = 1000
	q.Guard.StateDir = t.TempDir()
	require.NoError(t, os.WriteFile(filepath.Join(q.Guard.StateDir, "guard.json"), []byte("INIT\n"), 0600))
	b := &guardBook{now: time.Date(2026, 12, 14, 19, 48, 51, 0, time.UTC), index: []*big.Int{dollarsGuard(100), dollarsGuard(100)}, mark: make([]*big.Int, 2)}
	return b, q
}

func (b *guardBook) engine(t *testing.T, q config.QuoterConfig) *Engine {
	t.Helper()
	e, err := New(b, q, slog.New(slog.NewTextHandler(io.Discard, nil)))
	require.NoError(t, err)
	return e
}
func (b *guardBook) ActiveMarkets(context.Context) ([]uint64, error) {
	b.calls = append(b.calls, "markets")
	return []uint64{0, 1}, nil
}
func (b *guardBook) Orders(context.Context) ([]Order, error) {
	b.calls = append(b.calls, "orders")
	return slices.Clone(b.orders), nil
}
func (b *guardBook) snapshot(id uint64) Snapshot {
	mark := b.mark[id]
	if mark == nil {
		mark = b.index[id]
	}
	s := Snapshot{Market: Market{ID: id, Enabled: true, Tick: big.NewInt(1), Lot: big.NewInt(1), MinOrderUSD: minimumOrderUSD}, Price: Price{Index: b.index[id], Mark: mark, Fresh: !b.stale, BlockTime: b.now, Time: b.now}, FreeUSD: dollarsGuard(100000), PositionBase: new(big.Int)}
	for _, o := range b.orders {
		if o.Market == id {
			s.Orders = append(s.Orders, o)
		}
	}
	return s
}
func (b *guardBook) Snapshot(_ context.Context, id uint64) (Snapshot, error) {
	b.calls = append(b.calls, "snapshot")
	if b.before != nil {
		b.before()
	}
	return b.snapshot(id), nil
}
func (b *guardBook) Sweep(_ context.Context, ids []uint64) ([]Order, map[uint64]Snapshot, error) {
	b.calls = append(b.calls, "sweep")
	snaps := map[uint64]Snapshot{}
	for _, id := range ids {
		snaps[id] = b.snapshot(id)
	}
	return slices.Clone(b.orders), snaps, nil
}
func (b *guardBook) Place(_ context.Context, o Order) error {
	b.calls = append(b.calls, "place")
	b.serial++
	o.ID = big.NewInt(b.serial)
	b.sent = append(b.sent, o)
	b.orders = append(b.orders, o)
	return nil
}
func (b *guardBook) Cancel(_ context.Context, o Order) error {
	b.calls = append(b.calls, "cancel")
	if b.failures > 0 {
		b.failures--
		return failed("chain request failed")
	}
	b.orders = slices.DeleteFunc(b.orders, func(x Order) bool { return o.ID.Cmp(x.ID) == 0 })
	return nil
}
func (b *guardBook) accountResult(_ context.Context, reset *accountPoint, _ time.Duration) (accountPoint, *big.Int, error) {
	b.calls = append(b.calls, "loss")
	if b.broken {
		return accountPoint{}, nil, errors.New("unavailable")
	}
	p := accountPoint{Height: uint64(b.now.Unix()), Time: b.now, Equity: dollarsGuard(10000 + b.pnl)}
	if b.lag {
		p.Time = p.Time.Add(-time.Minute)
	}
	result := dollarsGuard(b.pnl)
	if reset != nil && reset.Time.After(p.Time.Add(-24*time.Hour)) {
		result.Sub(p.Equity, reset.Equity)
	}
	return p, result, nil
}

func (b *guardBook) step(t *testing.T, e *Engine, delta time.Duration, index *big.Int) *GuardHealth {
	t.Helper()
	b.now = b.now.Add(delta)
	b.index[0] = index
	_, err := e.Round(context.Background(), b.now)
	require.NoError(t, err)
	require.LessOrEqual(t, e.Health().TransactionsLastRound, e.cfg.MaxTransactionsPerRound)
	return e.Health().Guard
}

func TestGuardBoundaries(t *testing.T) {
	for _, tc := range []struct {
		label   string
		end     int64
		tick    int64
		minutes int
		held    bool
	}{
		{"exactDown", 90, 0, 29, false}, {"exactUp", 110, 0, 29, false}, {"tickDown", 90, -1, 29, true}, {"tickUp", 110, 1, 29, true},
		{"slow", 91, 0, 29, false}, {"expires", 110, 1, 31, false}, {"exact31", 90, 0, 31, false}, {"inclusive", 90, -1, 30, true},
	} {
		t.Run(tc.label, func(t *testing.T) {
			b, q := guardFixture(t)
			e := b.engine(t, q)
			b.step(t, e, 0, dollarsGuard(100))
			b.step(t, e, 15*time.Minute, dollarsGuard((100+tc.end)/2))
			end := new(big.Int).Add(dollarsGuard(tc.end), big.NewInt(tc.tick))
			h := b.step(t, e, time.Duration(tc.minutes-15)*time.Minute, end)
			require.Equal(t, tc.held, len(h.Held) > 0)
			require.NotEmpty(t, b.snapshot(1).Orders)
		})
	}
}

func TestGuardStepsAndHandover(t *testing.T) {
	for _, factor := range []int64{901, 1099} {
		for _, handover := range []bool{false, true} {
			t.Run(fmt.Sprint(factor, "/", handover), func(t *testing.T) {
				b, q := guardFixture(t)
				q.Handover = handover
				e := b.engine(t, q)
				v := dollarsGuard(100)
				b.step(t, e, 0, v)
				for i := 1; i <= 3; i++ {
					v = new(big.Int).Quo(new(big.Int).Mul(v, big.NewInt(factor)), big.NewInt(1000))
					h := b.step(t, e, time.Minute, v)
					if i == 1 {
						require.Empty(t, h.Held)
					} else {
						require.Len(t, h.Held, 1)
						require.Empty(t, b.snapshot(0).Orders)
					}
					if handover {
						require.NoError(t, e.handover(context.Background()))
					}
					e = b.engine(t, q)
				}
				h := b.step(t, e, time.Hour, dollarsGuard(100))
				require.Len(t, h.Held, 1)
				require.NotEmpty(t, b.snapshot(1).Orders)
			})
		}
	}
}

func TestGuardGaps(t *testing.T) {
	for _, gap := range []time.Duration{31 * time.Minute, 3 * time.Hour} {
		for _, price := range []int64{88, 91, 109, 112} {
			for _, restart := range []bool{false, true} {
				t.Run(fmt.Sprint(gap, "/", price, "/", restart), func(t *testing.T) {
					b, q := guardFixture(t)
					e := b.engine(t, q)
					b.step(t, e, 0, dollarsGuard(100))
					if restart {
						e = b.engine(t, q)
					} else {
						b.stale = true
						b.step(t, e, time.Second, dollarsGuard(99))
						b.stale = false
					}
					h := b.step(t, e, gap, dollarsGuard(price))
					require.Equal(t, price == 88 || price == 112, len(h.Held) > 0)
				})
			}
		}
	}
}

func TestGuardSIDAndMirror(t *testing.T) {
	for _, mirror := range []bool{false, true} {
		t.Run(fmt.Sprint(mirror), func(t *testing.T) {
			b, q := guardFixture(t)
			e := b.engine(t, q)
			var logs bytes.Buffer
			e.log = slog.New(slog.NewJSONHandler(&logs, nil))
			parse := func(s string) *big.Int { n, err := config.ParseUSD(s); require.NoError(t, err); return n }
			start := parse("0.311")
			b.step(t, e, 0, start)
			b.sent = nil
			bad := parse("0.00048")
			if mirror {
				bad.Mul(start, big.NewInt(650))
			}
			first := b.now.Add(105 * time.Second)
			var since time.Time
			for i := 0; i < 20; i++ {
				at := first.Add(time.Duration(i) * 45 * time.Second / 19)
				b.mark[0] = parse("0.129")
				if mirror {
					b.mark[0] = parse("80")
				}
				if at.Sub(first) >= 40*time.Second {
					b.mark[0] = bad
				}
				h := b.step(t, e, at.Sub(b.now), new(big.Int).Add(bad, big.NewInt(int64(i))))
				require.Len(t, h.Held, 1)
				if i == 0 {
					since = h.Held[0].Since
				}
				require.Equal(t, since, h.Held[0].Since)
				require.Empty(t, b.snapshot(0).Orders)
				require.NotEmpty(t, b.snapshot(1).Orders)
			}
			for _, o := range b.sent {
				require.Equal(t, uint64(1), o.Market)
			}
			require.Equal(t, 1, strings.Count(logs.String(), "quoter guard market hold"))
			b.mark[0] = nil
			require.Len(t, b.step(t, e, 15*time.Second, parse("0.312")).Held, 1)
			q.Guard.Clear = map[uint64]time.Time{0: since}
			e = b.engine(t, q)
			for range 4 {
				require.Empty(t, b.step(t, e, time.Second, parse("0.312")).Held)
				require.NotEmpty(t, b.snapshot(0).Orders)
			}
		})
	}
}

func TestGuardManualClearAndIsolation(t *testing.T) {
	b, q := guardFixture(t)
	e := b.engine(t, q)
	b.step(t, e, 0, dollarsGuard(100))
	b.index[1] = dollarsGuard(109)
	h := b.step(t, e, time.Minute, dollarsGuard(112))
	require.Len(t, h.Held, 1)
	first := h.Held[0].Since
	q.Guard.Clear = map[uint64]time.Time{0: first.Add(time.Second)}
	for range 4 {
		require.Len(t, b.step(t, b.engine(t, q), time.Second, dollarsGuard(112)).Held, 1)
	}
	q.Guard.Clear[0] = first
	e = b.engine(t, q)
	for range 3 {
		require.Empty(t, b.step(t, e, time.Second, dollarsGuard(112)).Held)
		require.NotEmpty(t, b.snapshot(0).Orders)
	}
	e = b.engine(t, q)
	require.Empty(t, b.step(t, e, time.Second, dollarsGuard(112)).Held)
	b.index[1] = dollarsGuard(111)
	h = b.step(t, e, time.Second, dollarsGuard(125))
	require.Len(t, h.Held, 2)
	require.NotEqual(t, first, h.Held[0].Since)
	require.Len(t, b.step(t, b.engine(t, q), time.Second, dollarsGuard(125)).Held, 2)
	for _, hold := range h.Held {
		q.Guard.Clear[hold.Market] = hold.Since
	}
	require.Empty(t, b.step(t, b.engine(t, q), time.Second, dollarsGuard(125)).Held)
	require.Len(t, b.orders, 4)
}

func TestGuardLossLimitAndClear(t *testing.T) {
	b, q := guardFixture(t)
	q.Guard.MaxLoss = dollarsGuard(3000)
	e := b.engine(t, q)
	b.pnl = -2999
	require.Nil(t, b.step(t, e, 0, dollarsGuard(100)).LossSince)
	require.Len(t, b.orders, 4)
	b.pnl = -3000
	h := b.step(t, e, time.Second, dollarsGuard(100))
	require.NotNil(t, h.LossSince)
	require.Equal(t, "-3000", h.Result)
	require.Empty(t, b.orders)
	b.pnl = -3010
	q.Guard.ClearLoss = h.LossSince.Add(time.Second)
	require.NotNil(t, b.step(t, b.engine(t, q), time.Minute, dollarsGuard(100)).LossSince)
	q.Guard.ClearLoss = *h.LossSince
	require.Equal(t, "0", b.step(t, b.engine(t, q), time.Minute, dollarsGuard(100)).Result)
	require.Len(t, b.orders, 4)
	b.pnl -= 2999
	require.Nil(t, b.step(t, b.engine(t, q), time.Minute, dollarsGuard(100)).LossSince)
	b.pnl -= 2
	h = b.step(t, b.engine(t, q), time.Minute, dollarsGuard(100))
	require.NotNil(t, h.LossSince)
	require.Equal(t, "-3001", h.Result)
	require.Empty(t, b.orders)
	b.pnl = 0
	require.NotNil(t, b.step(t, b.engine(t, q), 25*time.Hour, dollarsGuard(100)).LossSince)
}

func TestGuardTwelveSwings(t *testing.T) {
	b, q := guardFixture(t)
	q.Guard.MaxLoss = dollarsGuard(3000)
	e := b.engine(t, q)
	b.step(t, e, 0, dollarsGuard(100))
	for i := 1; i <= 12; i++ {
		b.pnl -= 250
		h := b.step(t, e, time.Minute, dollarsGuard(100+9*int64(i%2)))
		require.Empty(t, h.Held)
		require.Equal(t, i == 12, h.LossSince != nil)
	}
	require.Empty(t, b.orders)
}

func TestGuardUnreadableAndCancelBudget(t *testing.T) {
	for _, problem := range []string{"missing", "corrupt", "stale", "error", "held"} {
		t.Run(problem, func(t *testing.T) {
			b, q := guardFixture(t)
			q.Guard.MaxLoss = dollarsGuard(3000)
			e := b.engine(t, q)
			b.step(t, e, 0, dollarsGuard(100))
			b.sent = nil
			switch problem {
			case "missing":
				q.Guard.StateDir = t.TempDir()
			case "corrupt":
				require.NoError(t, os.WriteFile(filepath.Join(q.Guard.StateDir, "guard.json"), []byte("{}"), 0600))
			case "stale":
				b.lag = true
			case "error":
				b.broken = true
			case "held":
				b.pnl = -3001
			}
			b.failures = 1
			q.MaxTransactionsPerRound = 1
			e = b.engine(t, q)
			for i := 0; i < 6; i++ {
				_, err := e.Round(context.Background(), b.now)
				if i == 0 {
					require.Error(t, err)
				}
				require.LessOrEqual(t, e.Health().TransactionsLastRound, 1)
				require.Equal(t, problem != "held", e.Health().Guard.Unreadable)
			}
			require.Empty(t, b.orders)
			require.Empty(t, b.sent)
		})
	}
}

func TestGuardChangedOnFinalRead(t *testing.T) {
	b, q := guardFixture(t)
	e := b.engine(t, q)
	count := 0
	b.before = func() {
		count++
		if count == 2 {
			b.index[0] = dollarsGuard(112)
		}
	}
	h := b.step(t, e, 0, dollarsGuard(100))
	require.Len(t, h.Held, 1)
	for _, o := range b.sent {
		require.Equal(t, uint64(1), o.Market)
	}
}

func TestGuardSettingsAndPrivateHealth(t *testing.T) {
	b, q := guardFixture(t)
	for k, v := range map[string]string{"PERPS_CHAIN_ID": "125", "PERPS_RPC_URLS": "http://localhost:8545", "PERPS_QUOTER_KEY_FILE": "unused", "PERPS_QUOTER_GUARD_STATE_DIR": q.Guard.StateDir, "PERPS_QUOTER_GUARD_MOVE_BPS": "1000", "PERPS_QUOTER_MAX_LOSS_24H_USD": "3000", "PERPS_QUOTER_GUARD_MARKET_BPS": "0=1800", "PERPS_QUOTER_GUARD_CLEAR": "0=2026-12-01T01:02:03Z,1=2026-12-02T01:00:00Z"} {
		t.Setenv(k, v)
	}
	cfg, err := config.Quoter.Load()
	require.NoError(t, err)
	require.Len(t, cfg.Quoting.Guard.Clear, 2)
	require.Equal(t, 30*time.Minute, cfg.Quoting.Guard.Window)
	e := b.engine(t, *cfg.Quoting)
	b.step(t, e, 0, dollarsGuard(100))
	b.index[1] = dollarsGuard(112)
	h := b.step(t, e, time.Second, dollarsGuard(112))
	require.Len(t, h.Held, 1)
	require.Equal(t, uint64(1), h.Held[0].Market)
	require.Equal(t, "100", h.Held[0].Low)
	require.Equal(t, "112", h.Held[0].High)
	rec := httptest.NewRecorder()
	e.Handler().ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/healthz", nil))
	var health Health
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &health))
	require.Equal(t, h, health.Guard)
	require.NotContains(t, rec.Body.String(), "unused")
	require.NotContains(t, rec.Body.String(), q.Guard.StateDir)
	for _, invalid := range []string{"BTC=1000", "0=x", "0=10000", "0=1000,0=900"} {
		t.Setenv("PERPS_QUOTER_GUARD_MARKET_BPS", invalid)
		_, err := config.Quoter.Load()
		require.Error(t, err)
	}
	q.Guard.MarketBPS = map[uint64]uint64{7: 1000}
	_, err = New(b, q, slog.Default())
	require.Error(t, err)
}

func TestGuardAbsentNoExtraCalls(t *testing.T) {
	b, q := guardFixture(t)
	q.Guard = config.GuardConfig{}
	e := b.engine(t, q)
	require.Nil(t, b.step(t, e, 0, dollarsGuard(100)))
	calls := []string{"markets", "sweep"}
	for range 2 {
		calls = append(calls, "snapshot", "snapshot", "place", "snapshot", "place", "snapshot")
	}
	require.Equal(t, calls, b.calls)
}

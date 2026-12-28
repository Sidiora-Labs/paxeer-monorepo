package quoter

import (
	"bytes"
	"context"
	"log/slog"
	"math/big"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
)

func TestStartGuard(t *testing.T) {
	for _, tc := range []struct {
		name, index string
		mark        *big.Int
		first       int
	}{
		{"high", "56000", usd(t, "50000"), 3},
		{"low", "44000", usd(t, "50000"), 3},
		{"near", "54500", usd(t, "50000"), 1},
		{"edgeUp", "55000", usd(t, "50000"), 1},
		{"edgeDown", "45000", usd(t, "50000"), 1},
		{"zero", "50000", new(big.Int), 3},
		{"missing", "50000", nil, 3},
	} {
		t.Run(tc.name, func(t *testing.T) {
			e, b := newReplay(t, 1)
			var logs bytes.Buffer
			e.log = slog.New(slog.NewJSONHandler(&logs, nil))
			b.set(b.price.Time, usd(t, tc.index), tc.mark)
			for i := 1; i <= 4; i++ {
				b.round(t, e, b.price.Time)
				if i < tc.first {
					require.Empty(t, b.sent)
				} else {
					require.Len(t, b.orders, 4)
					require.Len(t, b.sent, 4)
				}
			}
			if tc.first == 3 {
				require.Equal(t, 1, strings.Count(logs.String(), `"level":"WARN"`))
				require.Contains(t, logs.String(), `"msg":"quoter index jump"`)
				require.Contains(t, logs.String(), `"mark":`)
			} else {
				require.NotContains(t, logs.String(), "quoter index jump")
			}
		})
	}
}

func TestStartGuardReversal(t *testing.T) {
	e, b := newReplay(t, 1)
	b.price.Index = usd(t, "56000")
	b.round(t, e, b.price.Time)
	b.price.Index = b.price.Mark
	for range 2 {
		b.round(t, e, b.price.Time)
	}
	require.Empty(t, b.sent)
	b.round(t, e, b.price.Time)
	require.Len(t, b.sent, 4)
	for _, o := range b.sent {
		require.False(t, e.outside(o, b.price.Index))
	}
}

func TestStartGuardRestart(t *testing.T) {
	old, b := newReplay(t, 1)
	b.round(t, old, b.price.Time)
	b.sent = nil
	b.actions = nil
	b.price.Index = usd(t, "44000")
	e, err := New(b, old.cfg, old.log)
	require.NoError(t, err)
	b.round(t, e, b.price.Time)
	require.Empty(t, b.sent)
	require.Equal(t, []string{"cancel", "cancel", "cancel", "cancel"}, b.actions)
	require.Empty(t, b.orders)
	b.round(t, e, b.price.Time)
	require.Empty(t, b.sent)
	b.round(t, e, b.price.Time)
	require.Len(t, b.orders, 4)
}

func TestClockLead(t *testing.T) {
	for _, kind := range []string{"price", "block", "both"} {
		t.Run(kind, func(t *testing.T) {
			e, b := newReplay(t, 1)
			now := b.price.Time
			lead := func(ms int) {
				if kind != "price" {
					b.price.BlockTime = now.Add(time.Duration(ms) * time.Millisecond)
				}
				if kind != "block" {
					b.price.Time = now.Add(time.Duration(ms) * time.Millisecond)
				}
				b.round(t, e, now)
			}
			lead(1900)
			require.Len(t, b.orders, 4)
			lead(2000)
			require.Zero(t, e.Health().TransactionsLastRound)
			lead(2100)
			require.Empty(t, b.orders)
			for range 10 {
				lead(1900)
				lead(2100)
			}
			require.Len(t, b.actions, 8, "oscillation must not replace and withdraw over and over")
			lead(1900)
			lead(1900)
			require.Len(t, b.orders, 4)
		})
	}
}

func TestClockLeadCarryOver(t *testing.T) {
	for _, lead := range []time.Duration{1900 * time.Millisecond, 2 * time.Second, 2001 * time.Millisecond} {
		t.Run(lead.String(), func(t *testing.T) {
			first, b := newReplay(t, 1)
			now := b.price.Time
			b.round(t, first, now.Add(lead))
			second, err := New(b, first.cfg, first.log)
			require.NoError(t, err)
			b.round(t, second, now)
			if lead <= 2*time.Second {
				require.Zero(t, second.Health().TransactionsLastRound)
			} else {
				require.Equal(t, 8, second.Health().TransactionsLastRound)
			}
		})
	}
}

func TestStartGuardSweep(t *testing.T) {
	e, s := sweepEngine(t)
	restarted, err := New(s, e.cfg, e.log)
	require.NoError(t, err)
	state, err := s.k.GetMarketState(s.ctx, 0)
	require.NoError(t, err)
	state.MarkPrice = word(usd(t, "50000"))
	s.k.SetMarketState(s.ctx, state)
	for i := 1; i <= 3; i++ {
		plans, err := restarted.Round(context.Background(), s.ctx.BlockTime())
		require.NoError(t, err)
		require.Len(t, plans[1], 4)
		if i < 3 {
			require.Empty(t, plans[0])
		} else {
			require.Len(t, plans[0], 4)
		}
	}
}

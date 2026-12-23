package sender

import (
	"fmt"
	"testing"
	"time"
)

func TestQuoteDeadline(t *testing.T) {
	cfg := PilotDefaults()
	head := time.Unix(30, 0)

	t.Run("renews the due level at the full horizon", func(t *testing.T) {
		got := quoteDeadline(cfg, head, 3, map[byte]uint64{1: 60, 2: 50})
		if got != 90 {
			t.Fatalf("deadline=%d, want 90", got)
		}
	})

	t.Run("first fill is staggered", func(t *testing.T) {
		taken := make(map[byte]uint64)
		for _, entry := range []struct {
			level byte
			want  uint64
		}{{1, 60}, {2, 50}, {3, 40}} {
			level, want := entry.level, entry.want
			got := quoteDeadline(cfg, time.Unix(0, 0), level, taken)
			if got != want {
				t.Fatalf("level %d deadline=%d, want %d", level, got, want)
			}
			taken[level] = got
		}
	})

	t.Run("uses a resting partner or refuses an expired one", func(t *testing.T) {
		if got := quoteDeadline(cfg, time.Unix(30, 0), 2, map[byte]uint64{2: 50, 1: 90}); got != 50 {
			t.Fatalf("partner deadline=%d, want 50", got)
		}
		if got := quoteDeadline(cfg, time.Unix(30, 0), 2, map[byte]uint64{2: 41}); got != 0 {
			t.Fatalf("expired partner deadline=%d, want 0", got)
		}
	})

	for _, start := range [][]byte{{1, 2, 3}, {1, 3, 2}, {2, 1, 3}, {2, 3, 1}, {3, 1, 2}, {3, 2, 1}} {
		t.Run(fmt.Sprintf("simulation-%d%d%d", start[0], start[1], start[2]), func(t *testing.T) {
			simulateDeadlineRenewals(t, cfg, start)
		})
	}
}

func simulateDeadlineRenewals(t *testing.T, cfg PilotConfig, start []byte) {
	t.Helper()
	deadlines := make(map[byte]uint64, 3)
	for _, level := range start {
		deadlines[level] = quoteDeadline(cfg, time.Unix(0, 0), level, deadlines)
	}
	now := uint64(0)
	for renewal := 0; renewal < 200; renewal++ {
		var level byte
		var due uint64
		for candidate, deadline := range deadlines {
			ready := deadline - cfg.renewLead()
			if level == 0 || ready < due {
				level, due = candidate, ready
			}
		}
		if due > now {
			now = due
		}
		delete(deadlines, level)
		if len(deadlines) < 2 {
			t.Fatalf("renewal %d left fewer than two resting levels at second %d", renewal, now)
		}
		now += uint64(renewal%6 + 1)
		got := quoteDeadline(cfg, time.Unix(int64(now), 0), level, deadlines)
		if got == 0 {
			t.Fatalf("renewal %d returned no deadline at second %d, resting=%v", renewal, now, deadlines)
		}
		if got > now+cfg.QuoteSeconds {
			t.Fatalf("renewal %d deadline %d exceeds 60 seconds from %d", renewal, got, now)
		}
		deadlines[level] = got
		for a, first := range deadlines {
			for b, second := range deadlines {
				if a != b && (first > second && first-second < 10 || second > first && second-first < 10) {
					t.Fatalf("renewal %d levels %d=%d and %d=%d are too close", renewal, a, first, b, second)
				}
			}
		}
	}
}

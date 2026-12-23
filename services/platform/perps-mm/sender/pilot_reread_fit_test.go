package sender

import (
	"os"
	"strings"
	"testing"
	"time"
)

func fitReadDuration(t *testing.T, r *joinRun, status string) int64 {
	t.Helper()
	for _, line := range strings.Split(r.text(), "\n") {
		if !strings.Contains(line, "price reread "+status) {
			continue
		}
		fields := joinFields(line)
		if took, ok := fields["took_ms"]; ok {
			return took
		}
	}
	t.Fatalf("missing price reread %s line", status)
	return 0
}

func fitStart(t *testing.T, latency time.Duration, after func(int, joinCall) joinAct) (*joinRun, *joinFeed, *int) {
	t.Helper()
	f := new(joinFeed)
	r := joinNew(t, func(r *joinRun) { r.n.feedMS = f.at })
	r.start()
	r.six()
	armed := false
	idx, _ := r.staleStep(f, 10, 0, 9300*time.Millisecond, 1300*time.Millisecond, func(i int, k joinCall) joinAct {
		if !armed {
			armed = true
			r.n.mu.Lock()
			r.n.readLatency = latency
			r.n.mu.Unlock()
		}
		if after != nil {
			return after(i, k)
		}
		return joinAct{}
	}, nil)
	return r, f, idx
}

func TestPilotRereadFit(t *testing.T) {
	joinNeeds(t)
	switch strings.ToLower(strings.TrimSpace(getenv("REREAD_FIT_CASE"))) {
	case "a", "b":
		latency := 434 * time.Millisecond
		if getenv("REREAD_FIT_CASE") == "b" {
			latency = 600 * time.Millisecond
		}
		r, _, _ := fitStart(t, latency, nil)
		before := r.resting()
		r.until("a fresh read", 20*time.Second, func() bool { return r.count("price reread ") > 0 })
		if r.count(joinOK) != 1 || r.count("halt=") != 0 {
			t.Fatalf("reread ok %d, halts %d", r.count(joinOK), r.count("halt="))
		}
		t.Logf("ok reread took_ms=%d orders=%d", fitReadDuration(t, r, "ok"), len(r.resting()))
		after := r.resting()
		if len(after) != 6 {
			t.Fatalf("resting orders %d, want 6", len(after))
		}
		for id := range before {
			if _, ok := after[id]; !ok {
				t.Fatalf("order %s was lost", id)
			}
		}
	case "c":
		r, _, idx := fitStart(t, 0, func(_ int, k joinCall) joinAct {
			if strings.Contains(k.Sig, "getPrice") || strings.Contains(k.Sig, "getMarkPriceDetails") {
				return joinAct{Delay: 5 * time.Second}
			}
			return joinAct{}
		})
		r.until("the stale halt", 20*time.Second, func() bool { return r.count(`halt="stale price"`) > 0 })
		r.until("verified zero", 20*time.Second, func() bool { return r.count("halt verified zero") > 0 })
		if len(r.resting()) != 0 {
			t.Fatalf("resting orders after pull: %d", len(r.resting()))
		}
		if len(joinSent(r.since(*idx), "cancel")) != 6 {
			t.Fatalf("cancellations %d, want 6", len(joinSent(r.since(*idx), "cancel")))
		}
		if r.count("price reread failed") != 1 {
			t.Fatalf("failed rereads %d, want 1", r.count("price reread failed"))
		}
		took := fitReadDuration(t, r, "failed")
		if took < 2000 || took > 2300 {
			t.Fatalf("reread took %d ms, want 2000..2300", took)
		}
		t.Logf("failed reread took_ms=%d cancellations=%d", took, len(joinSent(r.since(*idx), "cancel")))
	case "d":
		f := new(joinFeed)
		r := joinNew(t, func(r *joinRun) { r.n.feedMS = f.at })
		r.start()
		r.six()
		idx, _ := r.staleStep(f, 14, 0, 9300*time.Millisecond, 1300*time.Millisecond, nil, nil)
		r.joinPull(idx, 2300*time.Millisecond, "old")
		t.Logf("old reread took_ms=%d cancellations=%d", fitReadDuration(t, r, "old"), len(joinSent(r.since(*idx), "cancel")))
	case "e":
		changed, feedSeen, markSeen := false, false, false
		r, _, idx := fitStart(t, 0, func(_ int, k joinCall) joinAct {
			if strings.Contains(k.Sig, "getPrice") {
				feedSeen = true
			}
			if strings.Contains(k.Sig, "getMarkPriceDetails") {
				markSeen = true
			}
			if !changed && feedSeen && markSeen && k.Method == "eth_getBlockByNumber" && k.Tag != "latest" && strings.HasPrefix(k.Tag, "0x") {
				changed = true
				return joinAct{Head: func(h map[string]any) {
					h["hash"] = "0x" + strings.Repeat("cd", 32)
				}}
			}
			return joinAct{}
		})
		r.joinPull(idx, 2300*time.Millisecond, "failed")
		t.Logf("fork reread took_ms=%d cancellations=%d", fitReadDuration(t, r, "failed"), len(joinSent(r.since(*idx), "cancel")))
	case "f":
		for _, fail := range []string{"getPrice", "getMarkPriceDetails"} {
			failed := false
			r, _, idx := fitStart(t, 0, func(_ int, k joinCall) joinAct {
				if !failed && strings.Contains(k.Sig, fail) {
					failed = true
					return joinAct{Body: "internal failure"}
				}
				return joinAct{}
			})
			r.until("the stale halt", 20*time.Second, func() bool { return r.count(`halt="stale price"`) > 0 })
			r.until("verified zero", 20*time.Second, func() bool { return r.count("halt verified zero") > 0 })
			if len(r.resting()) != 0 || len(joinSent(r.since(*idx), "cancel")) != 6 {
				t.Fatalf("pull left %d orders after %s failure", len(r.resting()), fail)
			}
			if r.count("price reread failed") != 1 {
				t.Fatalf("failed rereads %d after %s failure", r.count("price reread failed"), fail)
			}
			t.Logf("%s reread failed cancellations=%d", fail, len(joinSent(r.since(*idx), "cancel")))
		}
	default:
		t.Skip("REREAD_FIT_CASE=a|b|c|d|e|f")
	}
}

func getenv(key string) string {
	return strings.TrimSpace(os.Getenv(key))
}

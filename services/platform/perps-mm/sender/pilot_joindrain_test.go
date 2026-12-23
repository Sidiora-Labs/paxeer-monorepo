package sender

// Cases for a drain that meets a stalled node. JOIN_CASE names one; JOIN=1 is needed.
import (
	"os"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"
)

// ends waits for serve to end by itself and leaves the result for finish.
func (r *joinRun) ends(d time.Duration) {
	r.t.Helper()
	select {
	case err := <-r.done:
		r.done <- err
	case <-time.After(d):
		r.t.Fatalf("serve did not end by itself within %s", d)
	}
	if r.count("halt verified zero") == 0 || r.count("resuming") != 0 {
		r.t.Fatalf("ended with verified zero %d, resuming %d", r.count("halt verified zero"), r.count("resuming"))
	}
}

// rides waits for a proven zero, a resumption and six orders, and wants no placement between halt and resumption
// and no nonce used by two transactions.
func (r *joinRun) rides(d time.Duration, dirtyRounds int) {
	r.t.Helper()
	r.until("resuming", d, func() bool { return r.count("resuming") > 0 })
	r.until("six orders again", 30*time.Second, func() bool { return len(r.resting()) == 6 })
	if n := r.count("unverified drain"); n < dirtyRounds {
		r.t.Fatalf("%d drain rounds failed, the case needs %d", n, dirtyRounds)
	}
	used := map[uint64]string{}
	for _, k := range r.since(0) {
		if k.Kind == "" {
			continue
		}
		id := k.Kind + string(k.Cloid[:])
		if old, ok := used[k.Nonce]; ok && old != id {
			r.t.Fatalf("nonce %d carries two transactions", k.Nonce)
		}
		used[k.Nonce] = id
	}
}

// JOIN_CASE: stall,S (the whole node answers nothing for S seconds, from a settled head read on),
// send,S and lost,S (the first cancels of the drain hang; lost: the node has taken them),
// heal,S (reads hang after the proven zero), fault, nonce, diverged (one round of the drain meets it, after a timeout).
func TestJoinDrain(t *testing.T) {
	joinNeeds(t)
	v := strings.Split(os.Getenv("JOIN_CASE")+",", ",")
	what := v[0]
	secs, _ := strconv.Atoi(v[1])
	d := time.Duration(secs) * time.Second
	if what == "" {
		t.Skip("JOIN_CASE")
	}
	r := joinNew(t, nil)
	r.start()
	r.six()
	time.Sleep(2 * time.Second)
	var mu sync.Mutex
	var begun, zero time.Time
	faulted := false
	first := 11 * time.Second // outlasts the ten seconds of one drain round
	r.setHook(func(k joinCall) joinAct {
		mu.Lock()
		defer mu.Unlock()
		if begun.IsZero() {
			if k.Method != "eth_getBlockByNumber" || k.Tag != "latest" {
				return joinAct{}
			}
			begun = time.Now()
		}
		if what == "stall" {
			return joinAct{Delay: d - time.Since(begun)}
		}
		// The others: a stall long enough for the halt, then their own fault.
		halted := r.count("halt=") > 0
		if !halted {
			return joinAct{Delay: 30 * time.Second}
		}
		switch what {
		case "send", "lost":
			if k.Kind == "cancel" {
				if zero.IsZero() {
					zero = time.Now()
				}
				if left := d - time.Since(zero); left > 0 {
					if what == "lost" {
						return joinAct{After: left}
					}
					return joinAct{Delay: left}
				}
			}
		case "heal":
			if r.count("halt verified zero") > 0 {
				if zero.IsZero() {
					zero = time.Now()
				}
				return joinAct{Delay: d - time.Since(zero)}
			}
		case "fault", "nonce", "diverged":
			if zero.IsZero() {
				zero = time.Now()
			}
			if time.Since(zero) < first {
				return joinAct{Delay: first - time.Since(zero)}
			}
			if faulted {
				return joinAct{}
			}
			if what == "fault" && strings.HasPrefix(k.Sig, "getAccount(") { // an order detail of a batch may be thrown away
				faulted = true
				return joinAct{Body: "internal failure"}
			}
			if what == "nonce" && k.Method == "eth_getTransactionCount" {
				faulted = true
				return joinAct{Result: "0xffffff"}
			}
			if what == "diverged" && k.Method == "eth_getBlockByNumber" && k.Tag != "latest" {
				faulted = true
				return joinAct{Head: func(h map[string]any) { h["hash"] = "0x" + strings.Repeat("cd", 32) }}
			}
		}
		return joinAct{}
	})
	switch what {
	case "stall":
		if d > 70*time.Second {
			r.ends(d + 40*time.Second)
			return
		}
		r.rides(d+40*time.Second, 0)
	case "send", "lost":
		if d > 60*time.Second {
			r.ends(d + 40*time.Second)
			return
		}
		r.rides(d+40*time.Second, 1)
	case "heal":
		if d > 60*time.Second {
			r.ends(d + 40*time.Second)
			return
		}
		r.rides(d+40*time.Second, 0)
	default:
		r.ends(60 * time.Second)
		if !faulted {
			t.Fatal("the drain never met the fault")
		}
	}
	mu.Lock()
	defer mu.Unlock()
	if begun.IsZero() || r.count("halt=") == 0 {
		t.Fatal("no halt happened")
	}
}

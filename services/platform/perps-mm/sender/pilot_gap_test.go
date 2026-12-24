package sender

// The hole in a placement window: the node has the first of two placements, the second never arrives.
// GAP=crash ends the process between the two sends and starts it again; GAP=refused keeps the process and
// loses only the second send. Every figure is read from the node: which orders rest, when each one left the
// book against its own deadline, and how many cancels were sent after the hole.
import (
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"
)

func TestKillGap(t *testing.T) {
	joinNeeds(t)
	mode := os.Getenv("GAP")
	if mode == "" {
		t.Skip("GAP=crash|refused")
	}
	r := killNew(t, func(r *joinRun) { r.n.miningDelay = 500 * time.Millisecond })
	r.setHook(func(k joinCall) joinAct { r.check(k); return joinAct{} })
	one, gone := r.child("KILL_KIND=place", "KILL_AT=none")
	r.six()
	var mu sync.Mutex
	var hole time.Time
	seen, second := 0, ""
	r.setHook(func(k joinCall) joinAct {
		r.check(k)
		mu.Lock()
		defer mu.Unlock()
		if k.Kind != "place" {
			return joinAct{}
		}
		seen++
		if mode == "crash" && seen == 1 {
			go func() {
				for !r.took(k.Hash) {
					time.Sleep(5 * time.Millisecond)
				}
				_ = one.Process.Kill()
				mu.Lock()
				hole = time.Now()
				mu.Unlock()
			}()
			return joinAct{After: 5 * time.Second}
		}
		if mode == "refused" && seen == 2 {
			second, hole = k.Hash, time.Now()
		}
		if second != "" && k.Hash == second {
			return joinAct{Status: 503, Body: "lost"}
		}
		return joinAct{}
	})
	r.until("the hole", 110*time.Second, func() bool { mu.Lock(); defer mu.Unlock(); return !hole.IsZero() })
	at := r.seen()
	if mode == "crash" {
		<-gone
		r.setHook(func(k joinCall) joinAct { r.check(k); return joinAct{} })
		r.copy(r.durable, r.dir)
		_, gone = r.child("KILL_KIND=", "KILL_AT=")
	}
	start, stopAsked := time.Now(), false
	stopAfter, stopTime := 40.0, time.Time{} // GAP_STOP: the second after the hole at which the operator's stop comes
	if v, err := strconv.ParseFloat(os.Getenv("GAP_STOP"), 64); err == nil {
		stopAfter = v
	}
	deadline, left := map[Client]uint64{}, map[Client]time.Time{}
	line, exit, answered, next := []string{}, -1.0, -1.0, 0
	for time.Since(start) < 100*time.Second {
		rest := r.resting()
		for id, d := range rest {
			deadline[id] = d
		}
		for id := range deadline {
			if _, on := rest[id]; !on && left[id].IsZero() {
				left[id] = time.Now()
			}
		}
		s := int(time.Since(start).Seconds())
		if s >= next {
			line = append(line, fmt.Sprintf("%ds:%d", s, len(rest)))
			next += 10
		}
		if time.Since(start).Seconds() >= stopAfter && !stopAsked {
			stopAsked, stopTime = true, time.Now()
			_ = os.WriteFile(filepath.Join(r.dir, "stop"), nil, 0600)
		}
		select {
		case <-gone:
			exit = time.Since(start).Seconds()
			if stopAsked {
				answered = time.Since(stopTime).Seconds()
			}
		default:
		}
		if exit >= 0 {
			break
		}
		time.Sleep(20 * time.Millisecond)
	}
	var early, late []float64
	last := 0.0
	for id, d := range deadline {
		if left[id].IsZero() {
			continue
		}
		v := left[id].Sub(time.Unix(int64(d), 0)).Seconds()
		if v < 0 {
			early = append(early, v)
		} else {
			late = append(late, v)
		}
		last = max(last, left[id].Sub(start).Seconds())
	}
	sort.Float64s(late)
	cancels := len(joinSent(r.since(at), "cancel"))
	bare, cancelled := r.uncancelled() // from the chain's receipts
	twice := 0
	for _, n := range r.placed() {
		if n > 1 {
			twice++
		}
	}
	r.vmu.Lock()
	violations := r.violations
	r.vmu.Unlock()
	good := bare == 0 && len(r.resting()) == 0 && cancels > 0 && last < 15 && exit >= 0 && answered <= 10 && twice == 0 && violations == 0
	fmt.Printf("GAP %s good=%t gone_without_cancel=%d cancelled=%d stop_answered_s=%.1f twice=%d violations=%d cancels=%d orders_seen=%d cancelled_before_deadline=%d ran_to_deadline=%d after_deadline_s=%.1f last_gone_s=%.1f past_old_limit=%t resting=%d exit_s=%.1f book=%s\n",
		mode, good, bare, cancelled, answered, twice, violations, cancels, len(deadline), len(early), len(late), late, last, last > 60.3, len(r.resting()), exit, strings.Join(line, ","))
	text := strings.Split(strings.TrimSpace(r.text()), "\n")
	fmt.Println(strings.Join(text[max(0, len(text)-6):], "\n"))
	if !good {
		t.Error("an order outlived the hole, or the stop was not answered")
	}
}

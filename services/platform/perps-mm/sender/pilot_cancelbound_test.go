package sender

import (
	"fmt"
	"math/big"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/common/hexutil"
)

func TestCancelBound(t *testing.T) {
	t.Setenv("JOIN", "1")
	for _, row := range []string{"a", "b", "c", "d", "e", "f", "g", "h"} {
		t.Run(row, func(t *testing.T) { cancelBoundRow(t, row) })
	}
}

func cancelBoundRow(t *testing.T, row string) {
	r := joinNew(t, nil)
	front := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, q *http.Request) {
		q.Header.Set("X-Node", "2")
		r.serveHTTP(w, q)
	}))
	t.Cleanup(front.Close)
	r.cfg.SendRPC = front.URL
	r.start()
	r.six()
	old := r.resting()
	at := r.seen()
	slow := row == "a" || row == "b"
	var mu sync.Mutex
	var start, sent, poll, refusal, retry time.Time
	var offset, frames, refused int
	var base uint64
	var open bool
	var answers []uint64
	r.setHook(func(k joinCall) joinAct {
		mu.Lock()
		defer mu.Unlock()
		if k.Method == "eth_getBlockByNumber" && k.Tag == "latest" {
			frames++
			if start.IsZero() && (!slow || frames == 3) {
				start, offset = k.At, len(r.text())
				r.n.mu.Lock()
				base = r.n.nonce
				r.n.priceJump = new(big.Int).Mul(big.NewInt(59500), big.NewInt(contractScale()))
				r.n.mu.Unlock()
				// The combined frame normally needs three reads. Hold its head to
				// reproduce the additional latency in the incident.
				if slow {
					return joinAct{Delay: 1700 * time.Millisecond}
				}
				return joinAct{Delay: 220 * time.Millisecond}
			}
		}
		if start.IsZero() {
			if frames > 0 {
				// Warm up above the 405 ms p95 needed to hit the budget cap.
				// Reads in the measured step below still take 400 ms.
				return joinAct{Delay: 420 * time.Millisecond}
			}
			return joinAct{}
		}
		if k.Kind == "place" {
			r.n.mu.Lock()
			open = open || r.n.nonce < base+6
			r.n.mu.Unlock()
		}
		if strings.Contains(r.text()[offset:], "phases frame_ms=") {
			return joinAct{}
		}
		if k.Method == "eth_getTransactionCount" && !sent.IsZero() && poll.IsZero() {
			poll = k.At
			if row == "e" {
				return joinAct{Body: "transient nonce read failure"}
			}
		}
		if row == "h" && k.Method == "eth_getTransactionCount" && !sent.IsZero() {
			// Advance the fake chain as its normal nonce handler does.
			r.n.mu.Lock()
			r.n.process()
			n := r.n.nonce
			r.n.mu.Unlock()
			if n == base+3 || len(answers) > 0 {
				if len(answers) == 1 {
					n-- // One reply from a lagging node.
				}
				answers = append(answers, n)
				return joinAct{Result: hexutil.EncodeUint64(n)}
			}
		}
		if k.Kind == "cancel" {
			if sent.IsZero() {
				sent = k.At
			}
			switch row {
			case "h":
				// Keep the prefix stable until both nonce replies have gone out.
				if k.Nonce >= base+3 && len(answers) < 2 {
					return joinAct{Body: "nonce too high"}
				}
			case "a":
				return joinAct{Delay: 1600 * time.Millisecond, Late: true}
			case "b":
				return joinAct{Delay: 2500 * time.Millisecond, Late: true}
			case "c":
				if k.Node != "2" {
					return joinAct{Delay: 12 * time.Second}
				}
			case "d":
				return joinAct{Delay: 12 * time.Second}
			case "e":
				return joinAct{After: 12 * time.Second}
			case "f":
				if k.Nonce == base {
					return joinAct{Delay: 180 * time.Millisecond}
				}
				if k.Nonce == base+1 {
					if k.Node == "2" {
						// Do not let the other front mask a round-wide retry.
						return joinAct{Delay: 12 * time.Second}
					}
					if !refusal.IsZero() && retry.IsZero() {
						retry = k.At
					}
					r.n.mu.Lock()
					seen := r.n.nonce > base
					for _, p := range r.n.pending {
						seen = seen || p.tx.Nonce() == base
					}
					r.n.mu.Unlock()
					if !seen {
						if refusal.IsZero() {
							refusal = k.At
						}
						refused++
						return joinAct{Body: "nonce too high"}
					}
				}
			}
		} else if slow {
			return joinAct{Delay: 400 * time.Millisecond}
		}
		return joinAct{}
	})
	r.until("crossed pull step", 25*time.Second, func() bool {
		mu.Lock()
		defer mu.Unlock()
		return !start.IsZero() && strings.Contains(r.text()[offset:], "phases frame_ms=")
	})
	mu.Lock()
	logStart, first := offset, base
	mu.Unlock()
	if strings.Contains(r.text()[logStart:], "draining cause=") || row == "d" {
		r.until("drain", 15*time.Second, func() bool { return r.count("halt verified zero") > 0 })
	} else {
		r.until("six replacements or halt", 12*time.Second, func() bool {
			if r.count("halt=") > 0 {
				return true
			}
			book := r.resting()
			for id := range old {
				if _, ok := book[id]; ok {
					return false
				}
			}
			return len(book) == 6
		})
	}
	log := r.text()[logStart:]
	step, phase := map[string]int64{}, map[string]int64{}
	for _, l := range strings.Split(log, "\n") {
		if strings.HasPrefix(l, "step_ms=") {
			step = joinFields(l)
		}
		if strings.HasPrefix(l, "phases frame_ms=") {
			phase = joinFields(l)
			break
		}
	}
	halts := strings.Count(log, "halt=")
	calls := r.since(at)
	cancels := joinSent(calls, "cancel")
	hashes := map[uint64]string{}
	placements := map[uint64]map[string]bool{}
	safe := len(old) == 6 && phase["send_ms"] <= step["step_ms"]
	var primary, secondary time.Time
	for _, k := range r.since(0) {
		if k.Kind == "" {
			continue
		}
		if h := hashes[k.Nonce]; h != "" && h != k.Hash {
			safe = false
		}
		if k.Kind == "place" {
			if placements[k.Nonce] == nil {
				placements[k.Nonce] = map[string]bool{}
			}
			if placements[k.Nonce][k.Node] {
				safe = false
			}
			placements[k.Nonce][k.Node] = true
		}
		hashes[k.Nonce] = k.Hash
		if k.Kind == "cancel" {
			if k.Node == "2" && secondary.IsZero() {
				secondary = k.At
			} else if k.Node != "2" && primary.IsZero() {
				primary = k.At
			}
		}
	}
	r.n.mu.Lock()
	for _, k := range cancels {
		_, ok := old[k.Cloid]
		receipt := r.n.receipts[common.HexToHash(k.Hash)]
		if !ok || receipt == nil || receipt.Status != 1 {
			safe = false
		}
	}
	r.n.mu.Unlock()
	mu.Lock()
	safe = safe && !open
	rejects := refused
	if row == "h" {
		t.Logf("fake node nonce replies after partial mining: %v", answers)
		safe = safe && len(answers) >= 3 && answers[0] == first+3 && answers[1] == answers[0]-1 &&
			answers[2] >= answers[0] && answers[len(answers)-1] == first+6
	}
	pollDelay, retryDelay := poll.Sub(sent), retry.Sub(refusal)
	mu.Unlock()
	frontGap := secondary.Sub(primary).Abs()
	replacements := len(joinSent(calls, "place"))
	good := safe && len(cancels) == 6 && replacements == 6 && step["step_ms"] > 0 && halts == 0 && len(r.resting()) == 6
	if slow {
		good = good && step["step_ms"] < 8000 && step["budget_ms"] == 10000 && phase["frame_ms"] >= 2400
	}
	if row == "d" {
		good = safe && len(cancels) == 6 && halts == 1 && strings.Contains(log, `halt="watchdog timeout"`) && strings.Contains(log, "halt verified zero") && len(r.resting()) == 0 && step["step_ms"] <= step["budget_ms"]-400
	}
	if row == "c" {
		good = good && !primary.IsZero() && !secondary.IsZero() && frontGap < time.Second && phase["send_ms"] < 1500
	}
	if row == "e" {
		good = good && pollDelay > 0 && pollDelay < 1500*time.Millisecond && phase["send_ms"] < 1500
	}
	if row == "f" {
		good = good && rejects > 0 && retryDelay > 0 && retryDelay < 1500*time.Millisecond
	}
	t.Logf("front_gap_ms=%d poll_ms=%d retry_ms=%d", frontGap.Milliseconds(), pollDelay.Milliseconds(), retryDelay.Milliseconds())
	fmt.Fprintf(r.stdout, "BOUND %s step_ms=%d send_ms=%d halts=%d good=%t\n", row, step["step_ms"], phase["send_ms"], halts, good)
	t.Logf("first=%d frame=%d budget=%d checks=%d settle=%d p95=%d cancels=%d replacements=%d safe=%t refusals=%d", first, phase["frame_ms"], step["budget_ms"], phase["checks_ms"], phase["settle_ms"], step["p95_ms"], len(cancels), replacements, safe, rejects)
	if !good {
		t.Error("cancel bound failed")
	}
}

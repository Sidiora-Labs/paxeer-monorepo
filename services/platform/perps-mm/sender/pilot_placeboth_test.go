package sender

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/ethclient"
)

func TestPlaceBoth(t *testing.T) {
	for _, row := range []string{"a", "b", "c", "d", "e", "f", "g"} {
		t.Run(row, func(t *testing.T) { placeBothRow(t, row) })
	}
}

func TestPilotSubmitPlaceResponses(t *testing.T) {
	const closed = "no block is open; retry"
	for _, tc := range []struct{ first, second, want string }{
		{closed, "denied", "denied"},
		{"denied", closed, "denied"},
		{"connection reset", closed, "held at submitted awaiting nonce"},
		{"denied", "timeout", "held at submitted awaiting nonce"},
		{"denied", "already known", ""},
		{"nonce too high", closed, "nonce too high"},
	} {
		t.Run(tc.first+"/"+tc.second, func(t *testing.T) {
			var calls atomic.Int32
			_, one := submitTestNode(t, func(string) (any, string) {
				calls.Add(1)
				return nil, tc.first
			})
			_, two := submitTestNode(t, func(string) (any, string) { return nil, tc.second })
			p := &pilot{rpc: ethclient.NewClient(one), sendRPC: ethclient.NewClient(two)}
			tx := submitTx()
			p.state.Next = tx.Nonce() - 1
			checks := 0
			err := p.submit(context.Background(), tx, Place, func() bool {
				checks++
				return checks == 1 // approval lapses before any retry
			})
			if tc.want == "" {
				if err != nil || !p.preferSend2 {
					t.Fatalf("known submission: err=%v prefer2=%t", err, p.preferSend2)
				}
				return
			}
			if err == nil || !strings.Contains(err.Error(), tc.want) || blockClosed(err) || calls.Load() != 1 {
				t.Fatalf("err=%v calls=%d", err, calls.Load())
			}
		})
	}
}

// Hold only the first placement intent at sync. Age the actual pin enough
// that waiting for a 2 s timeout would make a second handoff invalid.
func slowPlacementSync(t *testing.T, r *joinRun) {
	syncFile := pilotJournalSync
	t.Cleanup(func() { pilotJournalSync = syncFile })
	var once sync.Once
	pilotJournalSync = func(f *os.File) error {
		var j pilotJournal
		if err := json.NewDecoder(io.NewSectionReader(f, 0, 1<<24)).Decode(&j); err != nil {
			return err
		}
		if len(j.Attempts) > 0 && j.Attempts[0].Intent.Request.Method == Place {
			once.Do(func() {
				r.mu.Lock()
				pin := r.pin
				r.mu.Unlock()
				at := r.n.started.Add(time.Duration(pin-1) * 200 * time.Millisecond)
				time.Sleep(time.Until(time.Unix(at.Unix(), 0).Add(3500 * time.Millisecond)))
			})
		}
		return syncFile(f)
	}
}

func placeBothRow(t *testing.T, row string) {
	r := joinNew(t, nil)
	front := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, q *http.Request) {
		q.Header.Set("X-Node", "2")
		r.serveHTTP(w, q)
	}))
	t.Cleanup(front.Close)
	r.cfg.SendRPC = front.URL
	if row == "a" {
		slowPlacementSync(t, r)
	}
	if row == "f" {
		r.cfg.Levels = 1 // one bid and one ask in the same signed window
		r.n.miningDelay = 250 * time.Millisecond
	}
	want := 2 * r.cfg.Levels
	target := uint64(0)
	if row == "d" || row == "f" {
		target = uint64(want - 1)
	}
	var mu sync.Mutex
	var tries [2]int
	var refused int
	r.setHook(func(k joinCall) joinAct {
		if row == "a" && (k.Method == "eth_getBlockByNumber" && k.Tag == "latest" || k.Method == "eth_gasPrice") {
			return joinAct{Delay: 430 * time.Millisecond}
		}
		if k.Kind != "place" {
			return joinAct{}
		}
		silent := joinAct{Delay: 12 * time.Second}
		second := k.Node == "2"
		if row == "f" && k.Nonce == 0 && second {
			return silent // node 2 learns the prefix only from the block
		}
		if k.Nonce != target {
			return joinAct{}
		}
		mu.Lock()
		defer mu.Unlock()
		node := 0
		if second {
			node = 1
		}
		tries[node]++
		switch row {
		case "a", "c":
			if second == (row == "c") {
				return silent
			}
		case "b":
			if !second {
				return joinAct{Delay: 3 * time.Second, Late: true}
			}
		case "d":
			return silent
		case "e":
			if !second {
				return joinAct{Body: "placement refused"}
			}
		case "f":
			if !second {
				return silent // only a retry on node 2 can fill the hole
			}
			r.n.mu.Lock()
			r.n.process()
			behind := r.n.nonce < target
			r.n.mu.Unlock()
			if behind {
				refused++
				return joinAct{Body: "nonce too high"}
			}
		case "g":
			if tries[node] == 1 {
				return joinAct{Body: "no block is open; retry"}
			}
		}
		// Give both local handlers time to record even a fast success.
		return joinAct{Delay: 15 * time.Millisecond}
	})
	r.start()
	r.until("placement step or halt", 20*time.Second, func() bool {
		return r.count("halt=") > 0 || len(r.resting()) == want && r.count("phases frame_ms=") > 0
	})
	if row == "d" || r.count("halt=") != 0 {
		r.until("verified drain", 20*time.Second, func() bool { return r.count("halt verified zero") != 0 })
	}
	if row == "b" {
		// Late makes the first handler deliver even after cancellation.
		time.Sleep(3 * time.Second)
	}
	log := r.text()
	var step, phase map[string]int64
	for _, line := range strings.Split(log, "\n") {
		if strings.HasPrefix(line, "step_ms=") {
			step = joinFields(line)
		}
		if strings.HasPrefix(line, "phases frame_ms=") && joinFields(line)["sent"] > 0 {
			phase = joinFields(line)
			break
		}
	}
	halts, orders := strings.Count(log, "halt="), len(r.resting())
	hashes := map[uint64]string{}
	var first [2]time.Time
	for _, k := range r.since(0) {
		if k.Kind != "place" {
			continue
		}
		node := 1
		if k.Node == "2" {
			node = 2
		}
		t.Logf("nonce=%d node=%d hash=%s pin_ms=%d feed_ms=%d", k.Nonce, node, k.Hash, k.PinMS, k.FeedMS)
		if k.PinMS >= int64(pilotHeadBoundMS) || k.FeedMS >= int64(r.cfg.PriceSeconds)*1000 || k.At.Unix() >= int64(k.Deadline) {
			t.Errorf("expired placement nonce=%d node=%d", k.Nonce, node)
		}
		if h := hashes[k.Nonce]; h != "" && h != k.Hash {
			t.Errorf("different placements at nonce %d", k.Nonce)
		}
		hashes[k.Nonce] = k.Hash
		if k.Nonce == target && first[node-1].IsZero() {
			first[node-1] = k.At
			if row == "a" && k.PinMS+2000 <= int64(pilotHeadBoundMS) {
				t.Error("pin would still be valid after first timeout")
			}
		}
	}
	mu.Lock()
	counts, high := tries, refused
	mu.Unlock()
	r.n.mu.Lock()
	mined := 0
	for _, tx := range r.n.transactions {
		if tx.Kind == "place" {
			mined++
		}
	}
	for n, h := range hashes {
		rc := r.n.receipts[common.HexToHash(h)]
		if row == "d" && n == target {
			if rc != nil {
				t.Error("lost placement mined")
			}
		} else if rc == nil || rc.Status != 1 {
			t.Errorf("missing successful receipt at nonce %d", n)
		}
	}
	r.n.mu.Unlock()
	send, measured := phase["send_ms"]
	gap := first[0].Sub(first[1]).Abs()
	t.Logf("row=%s halts=%d orders=%d mined=%d send_ms=%d step_ms=%d budget_ms=%d checks_ms=%d save_ms=%d gap_ms=%d tries=%v high=%d", row, halts, orders, mined, send, step["step_ms"], step["budget_ms"], phase["checks_ms"], phase["save_ms"], gap.Milliseconds(), counts, high)
	if !measured || len(hashes) != want || gap >= 500*time.Millisecond || counts[0] == 0 || counts[1] == 0 {
		t.Error("missing simultaneous placement offers or step timing")
	}
	if row == "d" {
		if halts != 1 || !strings.Contains(log, "withdrawn placement") || !strings.Contains(log, "halt verified zero") || orders != 0 || mined != want-1 {
			t.Error("failed to withdraw and verify the empty book")
		}
	} else if halts != 0 || orders != want || mined != want {
		t.Error("expected a full book with each placement mined once and no halt")
	}
	switch row {
	case "a":
		if phase["checks_ms"] < 400 || phase["save_ms"] < 1000 {
			t.Error("missing delayed checks or durable write")
		}
	case "c":
		if send >= 1000 {
			t.Error("waited for silent secondary")
		}
	case "f":
		if high == 0 || counts != [2]int{1, high + 1} || send >= 2000 {
			t.Error("expected only the lagging node to retry within its original timeout")
		}
	case "g":
		if counts != [2]int{2, 2} {
			t.Error("expected one new round after two closed blocks")
		}
	}
}

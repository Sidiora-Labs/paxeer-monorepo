package source

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/ethereum/go-ethereum/common/hexutil"
)

// The committed source assumes finality. Three changed heights must be
// rejected by an existing reader, even when the replacement links internally.
func TestHeadRangeConcurrentReadsAndThreeBlockConflict(t *testing.T) {
	var fork atomic.Bool
	var logs, requests atomic.Int32
	gate := make(chan struct{})
	var once sync.Once
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var q struct {
			ID     uint64
			Method string
			Params []json.RawMessage
		}
		if err := json.NewDecoder(r.Body).Decode(&q); err != nil {
			t.Errorf("expected single RPC: %v", err)
			return
		}
		var result any
		switch q.Method {
		case "eth_chainId":
			result = "0x7d"
			json.NewEncoder(w).Encode(map[string]any{"jsonrpc": "2.0", "id": q.ID, "result": result})
			return
		case "eth_getLogs":
			logs.Add(1)
			var f struct{ FromBlock, ToBlock string }
			if json.Unmarshal(q.Params[0], &f) != nil || f.FromBlock != "0x64" || f.ToBlock != "0x66" {
				t.Error("wrong log range")
			}
			result = []any{}
		case "eth_getBlockByNumber":
			var tag string
			if json.Unmarshal(q.Params[0], &tag) != nil {
				t.Error("missing height")
				return
			}
			block := committedFixtureBlock(tag, []any{})
			n := hexutil.MustDecodeUint64(tag)
			if n >= 100 && fork.Load() {
				block["hash"] = committedFixtureHash(n + 10).Hex()
				if n > 100 {
					block["parentHash"] = committedFixtureHash(n + 9).Hex()
				}
			}
			result = block
			if n == 0 {
				json.NewEncoder(w).Encode(map[string]any{"jsonrpc": "2.0", "id": q.ID, "result": result})
				return
			}
		default:
			t.Errorf("unexpected RPC %s", q.Method)
			return
		}
		if requests.Add(1) == 4 {
			once.Do(func() { close(gate) })
		}
		select {
		case <-gate:
		case <-r.Context().Done():
			return
		}
		json.NewEncoder(w).Encode(map[string]any{"jsonrpc": "2.0", "id": q.ID, "result": result})
	}))
	defer srv.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	open := func() *CommittedSource {
		s, err := NewCommittedSource(ctx, fopts(srv.URL))
		if err != nil {
			t.Fatal(err)
		}
		return s
	}
	s := open()
	defer s.Close()
	opts := FetchOptions{FromBlock: 100, ToBlock: 102}
	got, err := s.FetchLogs(ctx, opts)
	if err != nil || !got.Complete || logs.Load() != 1 || requests.Load() != 4 || len(got.Blocks) != 3 {
		t.Fatalf("range %v, logs %d, requests %d", err, logs.Load(), requests.Load())
	}
	fork.Store(true)
	var conflict *SourceError
	if _, err = s.FetchLogs(ctx, opts); !errors.As(err, &conflict) || conflict.Kind != IntegrityError {
		t.Fatalf("conflict: %v", err)
	}
	fresh := open()
	defer fresh.Close()
	replacement, err := fresh.FetchLogs(ctx, opts)
	if err != nil || !replacement.Complete {
		t.Fatal(err)
	}
	for n := uint64(100); n <= 102; n++ {
		if replacement.Blocks[n].Hash != committedFixtureHash(n+10) {
			t.Fatalf("old hash at %d", n)
		}
	}
}

func TestHeadStallKeepsOnlyEndpointEligible(t *testing.T) {
	node := sourceRecoveryServe(t)
	s := sourceRecoveryOpen(t, fopts(node.server.URL))
	ctx := t.Context()
	opts := FetchOptions{FromBlock: 100, ToBlock: 102}
	node.gate.Store(true)
	for range 3 {
		read, cancel := context.WithTimeout(ctx, 100*time.Millisecond)
		if _, err := s.FetchLogs(read, opts); err == nil {
			t.Fatal("stalled range succeeded")
		}
		cancel()
		if len(s.headEndpoints()) != 1 {
			t.Fatal("timeouts removed only primary")
		}
	}
	node.gate.Store(false)
	if head, err := s.ObserveHead(ctx, 99); err != nil || head.Height != 256 {
		t.Fatalf("head after stall: %+v %v", head, err)
	}
	got, err := s.FetchLogs(ctx, opts)
	if err != nil || !got.Complete || len(got.Blocks) != 3 {
		t.Fatalf("retry: %+v %v", got, err)
	}
	for n := uint64(100); n <= 102; n++ {
		if got.Blocks[n].Hash != committedFixtureHash(n) {
			t.Fatalf("missing or changed block %d", n)
		}
	}
}

func TestLiveRangeBudget(t *testing.T) {
	for _, tc := range []struct{ ms, want int }{{300, 12}, {100, 48}, {10, 64}} {
		if got := LiveRangeLimit(DefaultLiveDeadline, time.Duration(tc.ms)*time.Millisecond); got != tc.want {
			t.Errorf("round %dms limit %d want %d", tc.ms, got, tc.want)
		}
	}
}

func TestNextHeadAdmission(t *testing.T) {
	for _, tc := range []struct {
		name                                      string
		stale, rotated, wrongCheckpoint, conflict bool
		want                                      uint64
	}{
		{name: "accepted", want: 102},
		{name: "expired", stale: true, want: 101},
		{name: "prior generation", rotated: true, want: 101},
		{name: "uncommitted", wrongCheckpoint: true, want: 101},
		{name: "retained conflict", conflict: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ctx := t.Context()
			s := sourceRecoveryOpen(t, fopts(fixture(t, "0x7d").URL))
			e := s.headEndpoints()[0]
			next := &pendingHead{endpoint: e, generation: e.generation, through: 100, started: time.Now(), record: BlockRecord{ChainID: 125, Height: 102, Hash: committedFixtureHash(102), ParentHash: committedFixtureHash(101), TimestampSeconds: 100, SourceID: e.id}}
			if tc.stale {
				next.started = next.started.Add(-s.opts.LiveDeadline)
			}
			if tc.rotated {
				next.generation++
			}
			if tc.wrongCheckpoint {
				next.through++
			}
			if tc.conflict {
				s.accepted[102] = committedFixtureHash(103)
			}
			s.nextHead = next
			head, err := s.ObserveHead(ctx, 100)
			if s.nextHead != nil || head.Height != tc.want || (err != nil) != tc.conflict {
				t.Fatalf("head %+v, err %v", head, err)
			}
		})
	}
}

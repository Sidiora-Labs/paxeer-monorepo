package source

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"

	"github.com/Sidiora-Technologies/KindleLaunch/shared/chain/nodechoice"
)

func TestLateFirstNodeKeepsIngestGoing(t *testing.T) {
	// The first node is 11 s behind the second: committed heads and blocks continue from the second.
	var firstCalls, secondCalls atomic.Int64
	serve := func(calls *atomic.Int64, timestamp string, latest uint64) *httptest.Server {
		return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			calls.Add(1)
			var request struct {
				ID     uint64            `json:"id"`
				Method string            `json:"method"`
				Params []json.RawMessage `json:"params"`
			}
			_ = json.NewDecoder(r.Body).Decode(&request)
			var result any
			switch request.Method {
			case "eth_chainId":
				result = "0x7d"
			case "eth_getBlockByNumber":
				tag := "0x0"
				if len(request.Params) > 0 {
					_ = json.Unmarshal(request.Params[0], &tag)
				}
				if tag == "latest" {
					tag = fmt.Sprintf("0x%x", latest)
				}
				block := committedFixtureBlock(tag, []any{})
				block["timestamp"] = timestamp
				result = block
			}
			_ = json.NewEncoder(w).Encode(map[string]any{"jsonrpc": "2.0", "id": request.ID, "result": result})
		}))
	}
	first := serve(&firstCalls, "0x3e8", 101)
	second := serve(&secondCalls, "0x3f3", 102)
	defer first.Close()
	defer second.Close()
	choice := nodechoice.New(first.URL, second.URL, nodechoice.Options{})
	opts := fopts(first.URL)
	opts.Transport = choice.Transport
	s, err := NewCommittedSource(context.Background(), opts)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	// Opening selection uses the first complete pair, so the committed head
	// read below is routed to the second node without waiting for three polls.
	choice.Read(context.Background())
	if choice.Chosen() != "second" {
		t.Fatalf("choice=%s", choice.Chosen())
	}
	firstBefore, secondBefore := firstCalls.Load(), secondCalls.Load()
	head, err := s.ObserveHead(context.Background(), 100)
	if err != nil || head.Height != 102 {
		t.Fatalf("head=%+v err=%v", head, err)
	}
	if firstCalls.Load() != firstBefore || secondCalls.Load() <= secondBefore {
		t.Fatalf("requests before=%d/%d after=%d/%d", firstBefore, secondBefore, firstCalls.Load(), secondCalls.Load())
	}
}

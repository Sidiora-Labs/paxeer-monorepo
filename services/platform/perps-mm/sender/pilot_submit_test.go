package sender

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"math/big"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"

	"github.com/ethereum/go-ethereum/core/types"
	"github.com/ethereum/go-ethereum/ethclient"
	gethrpc "github.com/ethereum/go-ethereum/rpc"
)

func submitTestNode(t *testing.T, fn func(string) (any, string)) (*httptest.Server, *gethrpc.Client) {
	t.Helper()
	s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var q struct {
			JSONRPC string            `json:"jsonrpc"`
			ID      json.RawMessage   `json:"id"`
			Method  string            `json:"method"`
			Params  []json.RawMessage `json:"params"`
		}
		_ = json.NewDecoder(r.Body).Decode(&q)
		result, message := fn(q.Method)
		w.Header().Set("content-type", "application/json")
		if message != "" {
			_, _ = fmt.Fprintf(w, `{"jsonrpc":"2.0","id":%s,"error":{"code":-32000,"message":%q}}`, q.ID, message)
			return
		}
		b, _ := json.Marshal(result)
		_, _ = fmt.Fprintf(w, `{"jsonrpc":"2.0","id":%s,"result":%s}`, q.ID, b)
	}))
	c, err := gethrpc.Dial(s.URL)
	if err != nil {
		s.Close()
		t.Fatal(err)
	}
	t.Cleanup(func() { c.Close(); s.Close() })
	return s, c
}

func submitTx() *types.Transaction {
	return types.NewTransaction(7, [20]byte{}, big.NewInt(0), 21000, big.NewInt(1), []byte{1, 2, 3})
}

func TestPilotSubmitNoSecondNodeOneTry(t *testing.T) {
	var calls int
	_, first := submitTestNode(t, func(method string) (any, string) { calls++; return "0x1", "" })
	p := &pilot{rpc: ethclient.NewClient(first)}
	if err := p.submit(context.Background(), submitTx(), CancelClient, nil); err != nil {
		t.Fatal(err)
	}
	if calls != 1 {
		t.Fatalf("calls=%d", calls)
	}
}

func TestPilotSubmitSwitchesAndRemembersNode(t *testing.T) {
	var mu sync.Mutex
	firstCalls, secondCalls := 0, 0
	_, first := submitTestNode(t, func(method string) (any, string) {
		mu.Lock()
		firstCalls++
		mu.Unlock()
		return nil, "connection refused"
	})
	_, second := submitTestNode(t, func(method string) (any, string) { mu.Lock(); secondCalls++; mu.Unlock(); return "0x1", "" })
	p := &pilot{rpc: ethclient.NewClient(first), sendRPC: ethclient.NewClient(second), sendMu: new(sync.Mutex)}
	if err := p.submit(context.Background(), submitTx(), CancelClient, nil); err != nil {
		t.Fatal(err)
	}
	if firstCalls != 1 || secondCalls != 1 || !p.preferSend2 {
		t.Fatalf("first=%d second=%d prefer2=%t", firstCalls, secondCalls, p.preferSend2)
	}
}

func TestPilotSubmitPlacementValidityAndAmbiguousErrors(t *testing.T) {
	var secondCalls int
	_, first := submitTestNode(t, func(method string) (any, string) { return nil, "connection refused" })
	_, second := submitTestNode(t, func(method string) (any, string) { secondCalls++; return nil, "nonce too low" })
	p := &pilot{rpc: ethclient.NewClient(first), sendRPC: ethclient.NewClient(second), sendMu: new(sync.Mutex)}
	if err := p.submit(context.Background(), submitTx(), Place, func() bool { return false }); err == nil {
		t.Fatal("stale placement was retried")
	}
	if secondCalls != 0 {
		t.Fatal("stale placement reached second node")
	}
}

func TestPilotSubmitTimeoutThenKnownIsAccepted(t *testing.T) {
	first := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// With the body unread the server never sees the client leave, and Close waits for ever.
		_, _ = io.Copy(io.Discard, r.Body)
		<-r.Context().Done()
	}))
	defer first.Close()
	_, second := submitTestNode(t, func(method string) (any, string) { return nil, "nonce too low" })
	fc, err := gethrpc.Dial(first.URL)
	if err != nil {
		t.Fatal(err)
	}
	defer fc.Close()
	p := &pilot{rpc: ethclient.NewClient(fc), sendRPC: ethclient.NewClient(second), sendMu: new(sync.Mutex)}
	started := time.Now()
	if err := p.submit(context.Background(), submitTx(), CancelClient, nil); err != nil {
		t.Fatal(err)
	}
	if time.Since(started) < 1900*time.Millisecond {
		t.Fatal("first try did not receive its full timeout")
	}
}

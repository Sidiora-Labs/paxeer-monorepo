package source

import (
	"bytes"
	"encoding/json"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/ethereum/go-ethereum/common"
)

func TestPollingFailureLogs(t *testing.T) {
	node := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var req jsonRPCRequest
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			t.Error(err)
		}
		if req.Method == "eth_blockNumber" {
			_, _ = w.Write([]byte(`{"jsonrpc":"2.0","id":1,"result":"0x42"}`))
			return
		}
		w.WriteHeader(http.StatusServiceUnavailable)
	}))
	defer node.Close()
	var logs bytes.Buffer
	rpc, err := NewRPC(t.Context(), RPCOptions{URLs: []string{node.URL}, Logger: slog.New(slog.NewTextHandler(&logs, nil))})
	if err != nil {
		t.Fatal(err)
	}
	defer rpc.Close()
	for range 3 {
		if _, err := rpc.Call(WithQuietFailures(t.Context()), common.Address{}, nil); err == nil {
			t.Fatal("expected failure")
		}
	}
	if logs.Len() != 0 {
		t.Fatalf("poll logged each attempt: %s", logs.String())
	}
	if _, err := rpc.Call(t.Context(), common.Address{}, nil); err == nil || !strings.Contains(logs.String(), "failures=4") {
		t.Fatalf("normal logging or failure ranking changed: %s", logs.String())
	}
}

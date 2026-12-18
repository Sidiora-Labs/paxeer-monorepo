package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"math/big"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"

	c "github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/contract"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/common/hexutil"
)

func TestNoSend(t *testing.T) {
	var hits atomic.Int64
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		hits.Add(1)
		fmt.Fprint(w, `{"jsonrpc":"2.0","id":1,"result":"0x7d"}`)
	}))
	defer srv.Close()
	p := newClient(srv.URL)
	ctx := t.Context()
	var id hexutil.Uint64
	if err := p.CallContext(ctx, &id, "eth_chainId"); err != nil || id != 125 {
		t.Fatal(err, id)
	}
	for _, method := range []string{"eth_sendRawTransaction", "eth_sendTransaction", "eth_sign", "personal_sign", "eth_estimateGas", "wallet_sendCalls", "eth_sendBundle"} {
		if err := p.CallContext(ctx, &id, method, "0x"); !errors.Is(err, denied) {
			t.Fatal(method, err)
		}
	}
	data, err := c.Venue.EncodeCall(c.CancelOrderArgs{OrderId: big.NewInt(1)})
	if err != nil {
		t.Fatal(err)
	}
	msg := map[string]any{"to": common.HexToAddress(c.Perps), "data": hexutil.Bytes(data)}
	if err = p.CallContext(ctx, &id, "eth_call", msg, "0x10"); !errors.Is(err, denied) {
		t.Fatal(err)
	}
	msg["data"] = hexutil.Bytes{}
	if err = p.CallContext(ctx, &id, "eth_call", msg, "0x10"); !errors.Is(err, denied) {
		t.Fatal(err)
	}
	data, err = c.Venue.EncodeCall(c.GetOrderDetailsArgs{OrderId: big.NewInt(1)})
	if err != nil {
		t.Fatal(err)
	}
	msg["data"] = hexutil.Bytes(data)
	if err = p.CallContext(ctx, &id, "eth_call", msg, "pending"); !errors.Is(err, denied) {
		t.Fatal(err)
	}
	if err = p.CallContext(ctx, &id, "eth_getBlockByNumber", "pending", false); !errors.Is(err, denied) {
		t.Fatal(err)
	}
	if hits.Load() != 1 || p.calls.Load() != 1 {
		t.Fatal("denied request reached transport")
	}
}

func TestBusy(t *testing.T) {
	var hits atomic.Int64
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		var m struct{ Method string }
		if json.NewDecoder(req.Body).Decode(&m) != nil || m.Method != "eth_chainId" {
			t.Error("not a single read")
		}
		if hits.Add(1) == 1 {
			w.WriteHeader(http.StatusTooManyRequests)
			return
		}
		fmt.Fprint(w, `{"jsonrpc":"2.0","id":1,"result":"0x7d"}`)
	}))
	defer srv.Close()
	p := newClient(srv.URL)
	var id hexutil.Uint64
	start := time.Now()
	if err := p.CallContext(t.Context(), &id, "eth_chainId"); err != nil || id != 125 || p.calls.Load() != 2 || p.retries.Load() != 1 || time.Since(start) < time.Second {
		t.Fatal(err, id)
	}
}

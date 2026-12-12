package app

import (
	"context"
	"encoding/json"
	"math/big"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	sharedchain "github.com/Sidiora-Technologies/KindleLaunch/shared/chain"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/chain/profile"
	"github.com/ethereum/go-ethereum/core/types"
	"github.com/ethereum/go-ethereum/ethclient"
)

func TestArchiveReadinessSlowPeerAndWrongIdentity(t *testing.T) {
	header := &types.Header{Number: big.NewInt(1), Difficulty: big.NewInt(1), Time: 1}
	var wrongChain, slow atomic.Bool
	var calls atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			ID     int
			Method string
		}
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			t.Error(err)
			return
		}
		var result any
		switch req.Method {
		case "eth_chainId":
			result = "0x7d"
			if wrongChain.Load() {
				result = "0x1"
			}
		case "eth_getBlockByNumber":
			if slow.Load() {
				time.Sleep(250 * time.Millisecond)
			}
			result = header
		case "eth_call":
			calls.Add(1)
			time.Sleep(time.Second)
		}
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(map[string]any{"jsonrpc": "2.0", "id": req.ID, "result": result})
	}))
	defer server.Close()
	ctx := context.Background()
	verified, err := sharedchain.NewVerifiedClient(ctx, server.URL, server.URL, sharedchain.VerifiedConfig{Profile: profile.Paxeer("test", "test"), AnchorHeight: 1, AnchorHash: header.Hash()})
	if err != nil {
		t.Fatal(err)
	}
	defer verified.Close()
	rpc, err := ethclient.Dial(server.URL)
	if err != nil {
		t.Fatal(err)
	}
	defer rpc.Close()
	slow.Store(true)
	start := time.Now()
	_, err = verified.Pin(ctx, 1)
	t.Logf("old Pin %d ms, %v", time.Since(start).Milliseconds(), err)
	if err == nil {
		t.Fatal("expected peer check to exceed endpoint deadline")
	}
	start = time.Now()
	if err = verifyArchiveAnchor(ctx, rpc, 1, header.Hash().Hex()); err != nil {
		t.Fatal(err)
	}
	t.Logf("primary readiness %d ms, eth_call %d", time.Since(start).Milliseconds(), calls.Load())
	if calls.Load() != 0 {
		t.Fatal("unexpected state read")
	}
	slow.Store(false)
	if verifyArchiveAnchor(ctx, rpc, 1, "0x"+strings.Repeat("f", 64)) == nil {
		t.Fatal("wrong anchor accepted")
	}
	wrongChain.Store(true)
	if verifyArchiveAnchor(ctx, rpc, 1, header.Hash().Hex()) == nil {
		t.Fatal("wrong chain accepted")
	}
}

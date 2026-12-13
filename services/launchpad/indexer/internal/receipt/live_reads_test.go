package receipt

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/core/indexer/internal/decode"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/config/deployment"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/common/hexutil"
	"github.com/ethereum/go-ethereum/crypto"
)

// No reply is released until the full transport window is occupied. A
// scheduling hint alone must never issue a receipt or establish metadata.
func TestLiveSwapReadsFillWindowAndFailClosed(t *testing.T) {
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	var active, peak atomic.Int32
	entered := make(chan struct{}, 100)
	release := make(chan struct{})
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			ID     json.RawMessage
			Method string
		}
		if json.NewDecoder(r.Body).Decode(&req) != nil || req.Method == "" {
			t.Error("expected one RPC")
			return
		}
		n := active.Add(1)
		defer active.Add(-1)
		for old := peak.Load(); n > old; old = peak.Load() {
			if peak.CompareAndSwap(old, n) {
				break
			}
		}
		entered <- struct{}{}
		select {
		case <-release:
		case <-r.Context().Done():
			return
		}
		json.NewEncoder(w).Encode(map[string]any{"jsonrpc": "2.0", "id": req.ID, "result": nil})
	}))
	defer server.Close()
	client, closeClient, err := NewBoundedRPCClient(ctx, server.URL, "")
	if err != nil {
		t.Fatal(err)
	}
	defer closeClient()
	a := &RPCQualification{client: client, privateFixture: true, reads: &rpcReadState{calls: make(chan struct{}, primaryReadConcurrency)}, options: RPCOptions{Timeout: 4 * time.Second}}
	a.options.Manifest.Roles = map[string]deployment.Role{}
	for i, role := range []string{valueRouter, valueSidioraPool, valueUSDL, valueEventEmitter, "ProtocolConfig", "PoolRegistry"} {
		addr := common.BytesToAddress([]byte{byte(i + 1)})
		id := deployment.Role{Address: addr.Hex(), Kind: valueErc1967, ImplementationAddress: common.HexToAddress("0xff").Hex()}
		a.options.Manifest.Roles[role] = id
		a.options.Epochs = append(a.options.Epochs, RPCCodeEpoch{Deployment: decode.Deployment{Address: addr, Role: role}, Identity: id})
	}
	data := make([]byte, 132)
	copy(data, crypto.Keccak256([]byte("buy(address,uint256,uint256,uint256)"))[:4])
	pool := a.options.Epochs[1].Deployment.Address
	copy(data[16:36], pool.Bytes())
	h := SwapHint{Height: 10, Block: common.HexToHash("0x10"), Parent: common.HexToHash("0x09"), Transaction: common.HexToHash("0xab"), To: a.options.Epochs[0].Deployment.Address, Data: data}
	read, finish := a.WithLiveReads(ctx, h)
	defer finish()
	// A live pass also pins its independent range view.
	pins := make(chan error, 1)
	go func() {
		_, err := a.PinLive(read, 1, 10)
		pins <- err
	}()
	for range primaryReadConcurrency {
		select {
		case <-entered:
		case <-ctx.Done():
			t.Fatalf("reads serialized at %d", peak.Load())
		}
	}
	close(release)
	if err := <-pins; err == nil {
		t.Fatal("unverified pins admitted")
	}
	if _, err = a.StableMetadata(read, pool, h.Block); err == nil {
		t.Fatal("unverified pool admitted")
	}
	if _, err = a.policyInputs(read, pool, h.Parent, 9); err == nil {
		t.Fatal("unverified fee inputs admitted")
	}
	if _, err = a.Bundle(read, h.Transaction); err == nil {
		t.Fatal("unverified receipt admitted")
	}
	if peak.Load() != primaryReadConcurrency {
		t.Fatalf("peak %d", peak.Load())
	}
}

func TestLiveReadsRecheckCodeAndSlotAtNextHeight(t *testing.T) {
	ctx, client := realReceiptNode(t)
	a := &RPCQualification{client: client, privateFixture: true, reads: &rpcReadState{calls: make(chan struct{}, 16)}}
	proxy, impl := common.HexToAddress("0x1234"), common.HexToAddress("0x5678")
	code := common.FromHex("0x60006000f3")
	hash := crypto.Keccak256Hash(code).Hex()
	e := RPCCodeEpoch{Deployment: decode.Deployment{Address: proxy, Role: valueRouter}, Identity: deployment.Role{Kind: valueErc1967, Address: proxy.Hex(), RuntimeHash: hash, ImplementationAddress: impl.Hex(), ImplementationHash: hash}}
	call := func(method string, args ...any) {
		t.Helper()
		var out any
		if err := client.Client().CallContext(ctx, &out, method, args...); err != nil {
			t.Fatal(err)
		}
	}
	check := func(cause string) {
		t.Helper()
		call("evm_mine")
		header, err := client.HeaderByNumber(ctx, nil)
		if err != nil {
			t.Fatal(err)
		}
		read, finish := a.WithLiveReads(ctx, SwapHint{})
		defer finish()
		_, err = a.validateCode(read, e, header.Hash())
		if cause != "" {
			assertQualificationRefusal(t, err, valueRouter, valueErc1967, proxy, cause)
		} else if err != nil {
			t.Fatal(err)
		}
	}
	call("anvil_setCode", proxy, hexutil.Encode(code))
	call("anvil_setCode", impl, hexutil.Encode(code))
	call("anvil_setStorageAt", proxy, deployment.ImplementationSlot, common.BytesToHash(impl.Bytes()))
	check("")
	call("anvil_setStorageAt", proxy, deployment.ImplementationSlot, common.Hash{})
	check("implementation")
	call("anvil_setStorageAt", proxy, deployment.ImplementationSlot, common.BytesToHash(impl.Bytes()))
	call("anvil_setCode", proxy, "0x6001")
	check("runtime_hash")
	call("anvil_setCode", proxy, hexutil.Encode(code))
	call("anvil_setCode", impl, "0x6001")
	check("implementation")
}

func TestLiveReadsRecheckChainEvenOnRetainedHeight(t *testing.T) {
	ctx, client := realReceiptNode(t)
	a := &RPCQualification{client: client, privateFixture: true, reads: &rpcReadState{calls: make(chan struct{}, 16)}, options: RPCOptions{Timeout: time.Second}}
	header, err := client.HeaderByNumber(ctx, nil)
	if err != nil {
		t.Fatal(err)
	}
	height := header.Number.Uint64()
	a.reads.storeHeight(height, cachedBlock{block: pinnedBlock{Header: header, Hash: header.Hash()}})
	if _, err = a.PinLive(ctx, height, height); err != nil {
		t.Fatal(err)
	}
	var out any
	if err = client.Client().CallContext(ctx, &out, "anvil_setChainId", 126); err != nil {
		t.Fatal(err)
	}
	if _, err = a.PinLive(ctx, height, height); err == nil {
		t.Fatal("retained height masked changed chain ID")
	}
}

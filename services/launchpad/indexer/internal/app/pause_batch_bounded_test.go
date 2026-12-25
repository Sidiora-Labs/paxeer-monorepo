package app

import (
	"context"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"github.com/Sidiora-Technologies/KindleLaunch/core/indexer/internal/receipt"
	"github.com/ethereum/go-ethereum"
	"github.com/ethereum/go-ethereum/common"
)

type pauseBoundedNode struct {
	t           *testing.T
	server      *httptest.Server
	mu          sync.Mutex
	requestMax  int
	responseMax int
	byBlock     map[string]int
	failBlock   string
	failChunk   int
}

func newPauseBoundedNode(t *testing.T) *pauseBoundedNode {
	n := &pauseBoundedNode{t: t, byBlock: make(map[string]int)}
	n.server = httptest.NewServer(http.HandlerFunc(n.handle))
	t.Cleanup(n.server.Close)
	return n
}

func (n *pauseBoundedNode) handle(w http.ResponseWriter, r *http.Request) {
	body, err := io.ReadAll(r.Body)
	if err != nil {
		n.t.Errorf("read request: %v", err)
		return
	}
	var call struct {
		Method string            `json:"method"`
		Params []json.RawMessage `json:"params"`
		ID     json.RawMessage   `json:"id"`
	}
	if err := json.Unmarshal(body, &call); err != nil {
		n.t.Errorf("decode request: %v", err)
		return
	}
	if call.Method != "eth_call" || len(call.Params) != 2 {
		n.t.Errorf("unexpected call %s with %d params", call.Method, len(call.Params))
		return
	}
	var tx struct {
		Data string `json:"input"`
	}
	var block struct {
		BlockHash string `json:"blockHash"`
	}
	if json.Unmarshal(call.Params[0], &tx) != nil || json.Unmarshal(call.Params[1], &block) != nil {
		n.t.Errorf("decode eth_call params body=%s", body)
		return
	}
	if tx.Data == "" {
		n.t.Errorf("eth_call has no data body=%s", body)
		return
	}
	data, err := hex.DecodeString(strings.TrimPrefix(tx.Data, "0x"))
	if err != nil || len(data) < 14 || (len(data)-14)%50 != 0 {
		n.t.Fatalf("unexpected pause initcode length %d", len(data))
	}
	pools := (len(data) - 14) / 50
	n.mu.Lock()
	n.byBlock[block.BlockHash]++
	ordinal := n.byBlock[block.BlockHash]
	if len(body) > n.requestMax {
		n.requestMax = len(body)
	}
	n.mu.Unlock()
	if block.BlockHash == n.failBlock && n.failChunk > 0 && (ordinal == n.failChunk || ordinal == n.failChunk+1) {
		writePauseRPCError(w, call.ID, "https://node.example.invalid unavailable")
		return
	}
	result := "0x" + strings.Repeat("0", pools*64)
	response, _ := json.Marshal(map[string]any{"jsonrpc": "2.0", "id": json.RawMessage(call.ID), "result": result})
	n.mu.Lock()
	if len(response) > n.responseMax {
		n.responseMax = len(response)
	}
	n.mu.Unlock()
	w.Header().Set("content-type", "application/json")
	_, _ = w.Write(response)
}

func writePauseRPCError(w http.ResponseWriter, id json.RawMessage, message string) {
	w.Header().Set("content-type", "application/json")
	_, _ = fmt.Fprintf(w, `{"jsonrpc":"2.0","id":%s,"error":{"code":-32000,"message":%q}}`, id, message)
}

func boundedPauseClient(t *testing.T, node *pauseBoundedNode) *receiptTestClient {
	client, closeClient, err := receipt.NewBoundedRPCClientWithArchive(context.Background(), node.server.URL, "", receipt.ArchiveOptions{})
	if err != nil {
		t.Fatalf("bounded client: %v", err)
	}
	t.Cleanup(closeClient)
	return &receiptTestClient{client: client, node: node}
}

type receiptTestClient struct {
	client interface {
		CallContractAtHash(context.Context, ethereum.CallMsg, common.Hash) ([]byte, error)
	}
	node *pauseBoundedNode
}

func pauseTestPools(size int) []pausePool {
	pools := make([]pausePool, size)
	for i := range pools {
		pools[i] = pausePool{address: fmt.Sprintf("0x%040x", 0xa1+i), height: 1}
	}
	return pools
}

func pauseTestBlock(number int) pauseBlock {
	return pauseBlock{height: int64(number), hash: fmt.Sprintf("0x%064x", number)}
}

func TestPauseBaseReadsMoreThanOneChunk(t *testing.T) {
	node := newPauseBoundedNode(t)
	client := boundedPauseClient(t, node)
	for _, size := range []int{39, 43, 100, 400} {
		t.Run(fmt.Sprint(size), func(t *testing.T) {
			pools := pauseTestPools(size)
			observer := &pauseObservations{rpc: client.client}
			base := observer.buildBase(context.Background(), pauseTestBlock(size), pools)
			if len(base.pools) != size {
				t.Fatalf("current pools=%d, want %d", len(base.pools), size)
			}
			if size == 39 {
				_, err := client.client.CallContractAtHash(context.Background(), ethereum.CallMsg{Data: pauseInitCode(pools)}, common.HexToHash(pauseTestBlock(size).hash))
				if err == nil {
					t.Fatal("39-pool call unexpectedly passed the bounded request limit")
				}
			}
		})
	}
}

func TestPauseChunkFitsBoundedClient(t *testing.T) {
	node := newPauseBoundedNode(t)
	client := boundedPauseClient(t, node)
	pools := pauseTestPools(pauseChunkSize)
	if _, err := client.client.CallContractAtHash(context.Background(), ethereum.CallMsg{Data: pauseInitCode(pools)}, common.HexToHash(pauseTestBlock(1).hash)); err != nil {
		t.Fatalf("full pause chunk rejected: %v", err)
	}
	node.mu.Lock()
	requestBytes, responseBytes := node.requestMax, node.responseMax
	node.mu.Unlock()
	t.Logf("bounded request=%d response=%d", requestBytes, responseBytes)
	if requestBytes >= 4096 || responseBytes >= 4096 {
		t.Fatalf("bounded sizes request=%d response=%d", requestBytes, responseBytes)
	}
}

func TestPauseBaseKeepsOtherChunksWhenOneFails(t *testing.T) {
	node := newPauseBoundedNode(t)
	node.failBlock = pauseTestBlock(2).hash
	node.failChunk = 2
	client := boundedPauseClient(t, node)
	pools := pauseTestPools(100)
	observer := &pauseObservations{rpc: client.client}
	first := observer.buildBase(context.Background(), pauseTestBlock(1), pools)
	observer.snapshot.Store(&pauseSnapshot{base: first, head: pauseTestBlock(1), pools: pools})
	second := observer.buildBase(context.Background(), pauseTestBlock(2), pools)
	for i, pool := range pools {
		reading, ok := second.pools[pool.address]
		if !ok {
			t.Fatalf("pool %d disappeared", i)
		}
		want := int64(2)
		if i >= 32 && i < 64 {
			want = 1
		}
		if reading.height != want {
			t.Fatalf("pool %d height=%d, want %d", i, reading.height, want)
		}
	}
}

func TestPauseBaseFailureLineHoldsNoAddress(t *testing.T) {
	node := newPauseBoundedNode(t)
	node.failBlock = pauseTestBlock(1).hash
	node.failChunk = 1
	client := boundedPauseClient(t, node)
	var logs strings.Builder
	previous := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(&logs, &slog.HandlerOptions{Level: slog.LevelInfo})))
	t.Cleanup(func() { slog.SetDefault(previous) })
	observer := &pauseObservations{rpc: client.client}
	observer.buildBase(context.Background(), pauseTestBlock(1), pauseTestPools(32))
	lines := strings.Split(strings.TrimSpace(logs.String()), "\n")
	warns := 0
	for _, line := range lines {
		if strings.Contains(line, "level=WARN") && strings.Contains(line, "msg=\"pause base chunk reads failed\"") {
			warns++
			if strings.Contains(line, node.server.URL) || !strings.Contains(line, "lastErrorClass=transport") || !strings.Contains(line, "failedChunks=1") {
				t.Fatalf("unsafe failure line: %s", line)
			}
		}
	}
	if warns != 1 {
		t.Fatalf("warning lines=%d, want 1\n%s", warns, logs.String())
	}
}

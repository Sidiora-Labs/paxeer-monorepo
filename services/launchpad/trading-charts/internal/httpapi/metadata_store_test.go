package httpapi

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/core/trading-charts/internal/chainread"
	"github.com/Sidiora-Technologies/KindleLaunch/core/trading-charts/internal/internaltest"
	"github.com/ethereum/go-ethereum/common/hexutil"
	"github.com/ethereum/go-ethereum/ethclient"
	"github.com/redis/go-redis/v9"
)

const slowHash = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
const secondPool = "0x00000000000000000000000000000000000d0d02"

type metadataNode struct {
	blockDelay, callDelay  time.Duration
	calls, blocks, batches atomic.Int32
	prunedThrough          atomic.Int32
	overlap                chan struct{}
}

func word(n int) []byte { return hexutil.MustDecode(fmt.Sprintf("0x%064x", n)) }
func abiText(s string) []byte {
	return append(append(word(32), word(len(s))...), append([]byte(s), make([]byte, 32-len(s))...)...)
}

type metadataRequest struct {
	ID     int               `json:"id"`
	Method string            `json:"method"`
	Params []json.RawMessage `json:"params"`
}

func (n *metadataNode) respond(req metadataRequest) map[string]any {
	reply := map[string]any{"jsonrpc": "2.0", "id": req.ID}
	switch req.Method {
	case "eth_getBlockByNumber":
		n.blocks.Add(1)
		time.Sleep(n.blockDelay)
		reply["result"] = map[string]string{"hash": slowHash, "number": "0x1", "timestamp": "0x1"}
	case "eth_call":
		index := n.calls.Add(1)
		if n.overlap != nil {
			if index == 2 {
				close(n.overlap)
			}
			select {
			case <-n.overlap:
			case <-time.After(2 * time.Second):
				return reply
			}
		}
		time.Sleep(n.callDelay)
		if index <= n.prunedThrough.Load() {
			reply["error"] = map[string]any{"code": -32000, "message": "height pruned"}
			break
		}
		var arg struct {
			To    *string
			Input string
		}
		json.Unmarshal(req.Params[0], &arg)
		values := [][]byte{abiText("Chart"), abiText("CH"), word(6), word(100)}
		var out []byte
		if arg.To != nil {
			for i, sel := range []string{"0x06fdde03", "0x95d89b41", "0x313ce567", "0x18160ddd"} {
				if arg.Input == sel {
					out = values[i]
				}
			}
		} else if len(arg.Input) > 10 && string(req.Params[1]) == `"0x1"` {
			for _, value := range values {
				out = append(out, word(len(value))...)
				out = append(out, value...)
			}
		}
		reply["result"] = hexutil.Encode(out)
	}
	return reply
}

func (n *metadataNode) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	var raw json.RawMessage
	json.NewDecoder(r.Body).Decode(&raw)
	w.Header().Set("Content-Type", "application/json")
	if raw[0] == '[' {
		n.batches.Add(1)
		var batch []metadataRequest
		json.Unmarshal(raw, &batch)
		var result []map[string]any
		for _, req := range batch {
			result = append(result, n.respond(req))
		}
		json.NewEncoder(w).Encode(result)
		return
	}
	var req metadataRequest
	json.Unmarshal(raw, &req)
	json.NewEncoder(w).Encode(n.respond(req))
}

func metadataFixture(t *testing.T, n *metadataNode) *CanonicalPoolMetadataSource {
	t.Helper()
	server := httptest.NewServer(n)
	t.Cleanup(server.Close)
	rpc, err := ethclient.Dial(server.URL)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(rpc.Close)
	pool := historyPostgres(t)
	ctx := context.Background()
	if _, err = pool.Exec(ctx, "CREATE SCHEMA IF NOT EXISTS indexer; CREATE TABLE indexer.indexer_canonical_creations_v1(pool text PRIMARY KEY,payload jsonb NOT NULL)"); err != nil {
		t.Fatal(err)
	}
	for _, p := range []string{devPool, secondPool} {
		fact := fmt.Sprintf(`{"pool":%q,"token":%q,"position":{"chainId":"125","height":"1","blockHash":%q},"provenance":{"receiptSHA256":%q,"headerSHA256":%q}}`, p, p, slowHash, strings.Repeat("1", 64), strings.Repeat("2", 64))
		if _, err = pool.Exec(ctx, "INSERT INTO indexer.indexer_canonical_creations_v1 VALUES($1,$2)", p, fact); err != nil {
			t.Fatal(err)
		}
	}
	return &CanonicalPoolMetadataSource{Pool: pool, Chain: &chainread.Reader{RPC: rpc}}
}

func TestColdSymbolSlowNode(t *testing.T) {
	n := &metadataNode{blockDelay: 250 * time.Millisecond, callDelay: 900 * time.Millisecond}
	s := metadataFixture(t, n)
	start := time.Now()
	token, err := s.Resolve(context.Background(), devPool)
	t.Logf("cold Resolve %d ms, eth_call %d, headers %d, batches %d, err %v", time.Since(start).Milliseconds(), n.calls.Load(), n.blocks.Load(), n.batches.Load(), err)
	if err != nil || token.Symbol != "CH" || n.calls.Load() != 1 || n.blocks.Load() != 2 || n.batches.Load() != 0 {
		t.Fatal("slow node resolution failed")
	}
}

func TestSymbolRequestWaitsForBackgroundRead(t *testing.T) {
	n := &metadataNode{blockDelay: 900 * time.Millisecond, callDelay: 900 * time.Millisecond}
	s := metadataFixture(t, n)
	h := SymbolsHandler{Canonical: s}
	done := make(chan error, 1)
	start := time.Now()
	go func() { _, err := s.Resolve(context.Background(), devPool); done <- err }()
	rec, body := doGET(t, h, "/symbols?symbol="+devPool)
	waited := time.Since(start)
	if rec.Code != 503 || rec.Header().Get("Retry-After") != "2" || body["retryAfterMs"] != float64(2000) || waited < 2450*time.Millisecond {
		t.Fatalf("first request %v %d %v", waited, rec.Code, body)
	}
	if err := <-done; err != nil {
		t.Fatal(err)
	}
	resolved := time.Since(start)
	rec, _ = doGET(t, h, "/symbols?symbol="+devPool)
	t.Logf("503 after %d ms, resolved %d ms, retry %d in %d ms", waited.Milliseconds(), resolved.Milliseconds(), rec.Code, (time.Since(start) - resolved).Milliseconds())
	if rec.Code != 200 || n.calls.Load() != 1 || n.blocks.Load() != 2 {
		t.Fatal("read was canceled or repeated")
	}
}

func withMetadataRedis(t *testing.T, n *metadataNode) *CanonicalPoolMetadataSource {
	s := metadataFixture(t, n)
	s.Redis = redis.NewClient(parseRedisOpts(internaltest.NewRedisURL(t)))
	t.Cleanup(func() { s.Redis.Close() })
	return s
}
func restart(s *CanonicalPoolMetadataSource) *CanonicalPoolMetadataSource {
	return &CanonicalPoolMetadataSource{Pool: s.Pool, Chain: s.Chain, Redis: s.Redis}
}

const metadataKey = "charts:metadata:v1:125:" + devPool + ":" + slowHash

func TestSymbolRestartFromRedis(t *testing.T) {
	n := &metadataNode{}
	s := withMetadataRedis(t, n)
	ctx := context.Background()
	first, err := s.Resolve(ctx, devPool)
	if err != nil {
		t.Fatal(err)
	}
	if ttl, err := s.Redis.TTL(ctx, metadataKey).Result(); err != nil || ttl != -1 {
		t.Fatalf("ttl %v %v", ttl, err)
	}
	second, err := restart(s).Resolve(ctx, devPool)
	if err != nil || second.MetadataRevision != first.MetadataRevision || n.calls.Load() != 1 || n.blocks.Load() != 2 {
		t.Fatalf("restart %+v %v", second, err)
	}
}

func TestSymbolCorruptRedisValue(t *testing.T) {
	n := &metadataNode{}
	s := withMetadataRedis(t, n)
	ctx := context.Background()
	if _, err := s.Resolve(ctx, devPool); err != nil {
		t.Fatal(err)
	}
	raw, err := s.Redis.Get(ctx, metadataKey).Bytes()
	if err != nil {
		t.Fatal(err)
	}
	raw[len(raw)-1] ^= 1
	if err = s.Redis.Set(ctx, metadataKey, raw, 0).Err(); err != nil {
		t.Fatal(err)
	}
	for range 2 {
		token, err := restart(s).Resolve(ctx, devPool)
		if err != nil || *token.TotalSupplyRaw != "100" || n.calls.Load() != 2 {
			t.Fatalf("corrupt cache %+v %v", token, err)
		}
	}
}

func TestSymbolPrunedFallbackDoesNotPoisonStore(t *testing.T) {
	n := &metadataNode{}
	n.prunedThrough.Store(2)
	s := withMetadataRedis(t, n)
	ctx := context.Background()
	if _, err := s.Resolve(ctx, devPool); err == nil || n.calls.Load() != 2 {
		t.Fatalf("expected retry on pruned response: %v", err)
	}
	if count, err := s.Redis.Exists(ctx, metadataKey).Result(); err != nil || count != 0 {
		t.Fatal("cached pruned state")
	}

	token, err := s.Resolve(ctx, devPool)
	if err != nil || token.Symbol != "CH" || n.calls.Load() != 3 {
		t.Fatalf("primary recovery %+v %v", token, err)
	}
}

func TestSymbolPoolsResolveIndependently(t *testing.T) {
	n := &metadataNode{overlap: make(chan struct{})}
	s := metadataFixture(t, n)
	done := make(chan error, 2)
	for _, pool := range []string{devPool, secondPool} {
		go func() {
			token, err := s.Resolve(context.Background(), pool)
			if err == nil && token.Address != pool {
				err = fmt.Errorf("wrong pool %s", token.Address)
			}
			done <- err
		}()
	}
	if err := <-done; err != nil {
		t.Fatal(err)
	}
	if n.calls.Load() != 2 {
		t.Fatal("calls did not overlap")
	}
	if err := <-done; err != nil {
		t.Fatal(err)
	}
}

func TestSymbolWarmSkipsStoredPoolsAndRetries(t *testing.T) {
	n := &metadataNode{}
	s := withMetadataRedis(t, n)
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if _, err := s.Resolve(ctx, devPool); err != nil {
		t.Fatal(err)
	}
	n.prunedThrough.Store(3)
	s = restart(s)
	s.Warm(ctx)
	if ctx.Err() != nil || n.calls.Load() != 4 {
		t.Fatalf("warm attempts %d", n.calls.Load())
	}
	if _, err := s.Resolve(ctx, secondPool); err != nil || n.calls.Load() != 4 {
		t.Fatal("missing warm pool")
	}
}

package app

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/http/httputil"
	"net/url"
	"sync/atomic"
	"testing"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/core/indexer/internal/store"
	"github.com/ethereum/go-ethereum/ethclient"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Replay the qualification calls from the production-profile fixture. Only the
// latest block and the availability of the durable block vary between nodes.
type startupNode struct {
	url               string
	fullReads, misses atomic.Int64
}

func serveStartupNode(t *testing.T, recorded string, block json.RawMessage, late json.RawMessage, catchUp bool) *startupNode {
	t.Helper()
	target, err := url.Parse(recorded)
	if err != nil {
		t.Fatal(err)
	}
	forward := httputil.NewSingleHostReverseProxy(target)
	node := new(startupNode)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, err := io.ReadAll(r.Body)
		var call struct {
			ID     json.RawMessage
			Method string
			Params []json.RawMessage
		}
		if err != nil || json.Unmarshal(body, &call) != nil {
			t.Error("invalid RPC request")
			w.WriteHeader(400)
			return
		}
		if call.Method == "eth_getBlockByNumber" && len(call.Params) == 2 {
			tag := string(call.Params[0])
			var result json.RawMessage
			switch {
			case tag == `"latest"`:
				result = block
				if late != nil && (!catchUp || node.fullReads.Load() == 0) {
					result = late
				}
				if string(call.Params[1]) == "true" {
					node.fullReads.Add(1)
				}
			case tag == `"0x2063ec4"` && late != nil && (!catchUp || node.fullReads.Load() == 0):
				node.misses.Add(1)
			default:
				r.Body = io.NopCloser(bytes.NewReader(body))
				forward.ServeHTTP(w, r)
				return
			}
			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(map[string]any{"jsonrpc": "2.0", "id": call.ID, "result": result})
			return
		}
		r.Body = io.NopCloser(bytes.NewReader(body))
		forward.ServeHTTP(w, r)
	}))
	t.Cleanup(server.Close)
	node.url = server.URL
	return node
}

func TestIndexerStartsOnSecondWhenFirstIs400SecondsLate(t *testing.T) {
	testLateStart(t, 400)
}

func TestIndexerWaitsForFiveSecondLagWithDeadSecond(t *testing.T) {
	testLateStart(t, 5)
}

func testLateStart(t *testing.T, lag int64) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	defer cancel()
	f := setupStatus1695(t, ctx)
	cfg := f.cfg
	pool, err := pgxpool.New(ctx, cfg.DatabaseURL)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	stream := f.doc.CanonicalStreamID
	if err = store.New(pool).ReleaseLease(ctx, 125, stream, f.doc.Owner, f.fence); err != nil {
		t.Fatal(err)
	}
	client, err := ethclient.DialContext(ctx, cfg.RPCURL)
	if err != nil {
		t.Fatal(err)
	}
	defer client.Close()
	var block json.RawMessage
	if err = client.Client().CallContext(ctx, &block, "eth_getBlockByNumber", "0x2063ec4", true); err != nil {
		t.Fatal(err)
	}
	var header struct{ Hash string }
	if err = json.Unmarshal(block, &header); err != nil {
		t.Fatal(err)
	}
	f.execute(`INSERT INTO indexer.indexer_committed_heads(chain_id,stream_id,height,block_hash,integrity,source_id) VALUES(125,$1,33963716,$2,'healthy','paxeer-primary')`, stream, header.Hash)
	late := json.RawMessage(fmt.Sprintf(`{"number":"0x2063ec3","hash":"0x%064x","parentHash":"0x%064x","timestamp":"0x%x","transactions":[]}`, 1, 2, 0x6acdd9df-lag))
	first := serveStartupNode(t, cfg.RPCURL, block, late, lag == 5)
	var second *startupNode
	if lag == 400 {
		second = serveStartupNode(t, cfg.RPCURL, block, nil, false)
		cfg.RPCURLFallback = second.url
		// An archive can serve the checkpoint even though the live head is late.
		cfg.HistoricalRPCURL = cfg.RPCURL
		t.Setenv("INDEXER_HISTORICAL_RPC_URL", cfg.HistoricalRPCURL)
	} else {
		dead := httptest.NewServer(http.NotFoundHandler())
		dead.Close()
		cfg.RPCURLFallback = dead.URL
	}
	cfg.RPCURL = first.url
	t.Setenv("RPC_URL", cfg.RPCURL)
	t.Setenv("RPC_URL_FALLBACK", cfg.RPCURLFallback)
	start := time.Now()
	a, bootErr := New(ctx, cfg, slog.New(slog.NewTextHandler(io.Discard, nil)))
	elapsed := time.Since(start)
	if a != nil {
		defer a.Close()
	}
	var integrity string
	if err = pool.QueryRow(ctx, `SELECT integrity FROM indexer.indexer_committed_heads WHERE stream_id=$1 AND height=33963716`, stream).Scan(&integrity); err != nil {
		t.Fatal(err)
	}
	var secondReads int64
	if second != nil {
		secondReads = second.fullReads.Load()
	}
	t.Logf("lag=%ds attempts=1 elapsed=%dms checkpointMisses=%d fullLatest(first/second)=%d/%d height=33963716 integrity=%s err=%v", lag, elapsed.Milliseconds(), first.misses.Load(), first.fullReads.Load(), secondReads, integrity, bootErr)
	if bootErr != nil || a == nil || integrity != "healthy" {
		t.Fatal("first start failed or damaged durable head")
	}
	if lag == 400 && (secondReads == 0 || first.fullReads.Load() != 0 || first.misses.Load() != 0) {
		t.Fatal("startup read from late node")
	}
	if lag == 5 && (first.misses.Load() == 0 || first.fullReads.Load() < 2 || elapsed < 4*time.Second) {
		t.Fatal("startup did not wait for primary catch-up")
	}
}

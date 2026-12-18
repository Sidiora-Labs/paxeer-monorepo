package evmrpc

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	tmproto "github.com/Sidiora-Labs/Paxeer-X-Network/consensus/proto/tendermint/types"
	sdk "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/types"
	"github.com/ethereum/go-ethereum/rpc"
	"github.com/stretchr/testify/require"
)

func TestParallelReadBatch(t *testing.T) {
	var active, peak, calls atomic.Int32
	handler := parallelReads(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		n := active.Add(1)
		defer active.Add(-1)
		for old := peak.Load(); n > old; old = peak.Load() {
			if peak.CompareAndSwap(old, n) {
				break
			}
		}
		calls.Add(1)
		time.Sleep(time.Millisecond * 10)
		var msg jsonrpcMessage
		if json.NewDecoder(r.Body).Decode(&msg) != nil {
			return
		}
		fmt.Fprintf(w, `{"jsonrpc":"2.0","id":%s,"result":"ok"}`, msg.ID)
	}), RPCEndpointConfig{simulationLimit: 2, batchItemLimit: 10, batchResponseSizeLimit: 9})
	run := func(body string) string {
		r := httptest.NewRequest("POST", "/", strings.NewReader(body))
		r.Header.Set("Content-Type", "application/json")
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, r)
		return rec.Body.String()
	}
	item := func(i int) string { return fmt.Sprintf(`{"jsonrpc":"2.0","method":"eth_call","id":%d}`, i) }
	body := "[" + strings.Join([]string{item(3), item(1), item(2), item(4), item(5)}, ",") + "]"
	var got []struct {
		ID     int
		Result string
		Error  *struct{ Code int }
	}
	require.NoError(t, json.Unmarshal([]byte(run(body)), &got))
	require.Equal(t, int32(2), peak.Load())
	require.Len(t, got, 5)
	for i, id := range []int{3, 1, 2, 4, 5} {
		require.Equal(t, id, got[i].ID)
		if i < 3 {
			require.Equal(t, "ok", got[i].Result)
		} else {
			require.Equal(t, -32003, got[i].Error.Code)
		}
	}
	calls.Store(0)
	run(strings.Replace(body, "eth_call", "eth_sendRawTransaction", 1))
	require.Equal(t, int32(1), calls.Load())
}

func TestQueryMetadataIsolation(t *testing.T) {
	var cache QueryMetadata
	var calls atomic.Int32
	load := func(ctx sdk.Context) *tmproto.ConsensusParams {
		calls.Add(1)
		return &tmproto.ConsensusParams{Block: &tmproto.BlockParams{MaxGas: ctx.BlockHeight()}}
	}
	var wg sync.WaitGroup
	for range 32 {
		wg.Go(func() {
			ctx := sdk.NewContext(nil, tmproto.Header{Height: 1}, true)
			got := cache.WithParams(ctx, load).ConsensusParams()
			if got.Block.MaxGas != 1 {
				t.Error("mutable consensus params")
			}
			got.Block.MaxGas = 3
		})
	}
	wg.Wait()
	require.Equal(t, int32(1), calls.Load())
	ctx := sdk.NewContext(nil, tmproto.Header{Height: 2}, true)
	require.Equal(t, int64(2), cache.WithParams(ctx, load).ConsensusParams().Block.MaxGas)
	require.Equal(t, int32(2), calls.Load())
}

type batchProbe struct{}

func (batchProbe) Call(s string) string { return s }
func (batchProbe) Other() int           { return 42 }

func TestBatchWireParity(t *testing.T) {
	srv := rpc.NewServer()
	defer srv.Stop()
	require.NoError(t, srv.RegisterName("eth", batchProbe{}))
	run := func(h http.Handler, body string) string {
		r := httptest.NewRequest("POST", "/", strings.NewReader(body))
		r.Header.Set("Content-Type", "application/json")
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		return fmt.Sprintf("%d %s", w.Code, w.Body.String())
	}
	const first = `{"jsonrpc":"2.0","method":"eth_call","id":7,"params":["ab"]}`
	const second = `{"jsonrpc":"2.0","method":"eth_call","id":"x","params":["cd"]}`
	for _, limit := range []int{0, 3, 4, 7, 8, 9} {
		cfg := RPCEndpointConfig{simulationLimit: 3, batchItemLimit: 4, batchResponseSizeLimit: limit}
		srv.SetBatchLimits(4, limit)
		parallel := parallelReads(srv, cfg)
		for _, last := range []string{first, second, second + "," + first, second + "," + first + "," + second,
			`{"jsonrpc":"2.0","method":"eth_other","id":1}`,
			`{"jsonrpc":"2.0","method":"eth_call","id":null}`,
			`{"jsonrpc":"2.0","method":"eth_call","id":[0]}`,
			`{"jsonrpc":"2.0","method":"eth_call","id":false,"params":1}`,
			`{"jsonrpc":"2.0","method":"eth_call"}`, "null", "{", "7"} {
			body := "[" + first + "," + second + "," + last + "]"
			require.Equal(t, run(srv, body), run(parallel, body), "limit=%d %s", limit, body)
		}
	}
	l := newIPRateLimiter(.001, 2)
	defer l.stop()
	limited := l.wrap(parallelReads(srv, RPCEndpointConfig{}))
	require.Contains(t, run(limited, "["+first+","+second+"]"), "200 ")
	require.Contains(t, run(limited, first), "200 ")
	require.Contains(t, run(limited, first), "429 ")
}

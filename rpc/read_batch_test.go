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

package tests

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"math/big"
	"net/http"
	"net/http/httptest"
	"os"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/Sidiora-Labs/Paxeer-X-Network/consensus/rpc/coretypes"
	app "github.com/Sidiora-Labs/Paxeer-X-Network/node"
	"github.com/Sidiora-Labs/Paxeer-X-Network/precompiles"
	precompiletest "github.com/Sidiora-Labs/Paxeer-X-Network/precompiles/testutil"
	evmrpc "github.com/Sidiora-Labs/Paxeer-X-Network/rpc"
	"github.com/Sidiora-Labs/Paxeer-X-Network/rpc/config"
	"github.com/Sidiora-Labs/Paxeer-X-Network/sdk/client"
	sdk "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/types"
	"github.com/ethereum/go-ethereum/common"
	"github.com/stretchr/testify/require"
)

var probeAddress = common.HexToAddress("0x123456")

func probeState(ctx sdk.Context, a *app.App) {
	h := ctx.BlockHeight()
	if h == 1 {
		// Return NUMBER and slot zero as two separate words.
		a.EvmKeeper.SetCode(ctx, probeAddress, common.FromHex("4360005260005460205260406000f3"))
		a.EvmKeeper.SetNonce(ctx, probeAddress, 1)
	}
	a.EvmKeeper.SetState(ctx, probeAddress, common.Hash{}, common.BigToHash(big.NewInt(h)))
}
func probeApp(t *testing.T) (*app.App, *MockClient) {
	a := app.SetupWithSc(t, false, true, app.TestAppOpts{GenesisTime: time.Unix(1800000000, 0).UTC()})
	t.Cleanup(func() { a.Close() })
	require.NoError(t, precompiletest.Install(a))
	a.ChainID = "pax-test"
	return a, &MockClient{}
}
func probeServer(t *testing.T, a *app.App, c client.LocalClient) http.Handler {
	cfg := config.DefaultConfig
	cfg.HTTPPort, cfg.WSPort, cfg.IPRateLimitRPS = 0, 0, 0
	srv, err := evmrpc.NewEVMHTTPServer(cfg, c, &a.EvmKeeper, a.BeginBlockKeepers, a.BaseApp, a.TracerAnteHandler, a.RPCContextProvider, func(int64) client.TxConfig { return a.GetTxConfig() }, t.TempDir(), a.GetStateStore(), a.SnapshotAwareRPCContextProvider())
	require.NoError(t, err)
	t.Cleanup(func() { srv.Stop() })
	return srv.(http.Handler)
}
func probeRequest(s http.Handler, body string) string {
	r := httptest.NewRequest("POST", "http://localhost/", strings.NewReader(body))
	r.Header.Set("Content-Type", "application/json")
	w := httptest.NewRecorder()
	s.ServeHTTP(w, r)
	return w.Body.String()
}

// RPC_CORPUS optionally records raw replies for cmp against the same test
// compiled with the other revision's production files.
func TestCommittedQueryCorpus(t *testing.T) {
	a, c := probeApp(t)
	const gas = 21765432
	for h := int64(1); h <= 7; h++ {
		finalizeFixtureAt(time.Unix(1800000000+h, 0).UTC(), a, c, nil, probeState, func(ctx sdk.Context, a *app.App) {
			if h == 4 {
				a.UpgradeKeeper.SetDone(ctx, app.MergeUpgrade)
			}
			if h == 5 {
				p := a.GetConsensusParams(ctx)
				p.Block.MaxGas = gas
				a.StoreConsensusParams(ctx, p)
			}
		})
	}
	ss := a.GetStateStore()
	require.Eventually(t, func() bool { return ss.GetLatestVersion() == 7 }, 10*time.Second, time.Millisecond)
	require.NoError(t, ss.Prune(1))
	require.Greater(t, ss.GetEarliestVersion(), int64(1))
	srv := probeServer(t, a, c)
	custom, err := precompiles.GetCustomPrecompilesE(app.LatestUpgrade, precompiletest.Keepers(a))
	require.NoError(t, err)
	var addresses []string
	for addr := range custom {
		addresses = append(addresses, addr.Hex())
	}
	slices.Sort(addresses)
	require.NotEmpty(t, addresses)
	var out bytes.Buffer
	id := 0
	run := func(method string, params ...any) string {
		id++
		raw, err := json.Marshal(params)
		require.NoError(t, err)
		body := fmt.Sprintf(`{"jsonrpc":"2.0","id":%d,"method":%q,"params":%s}`, id, method, raw)
		reply := probeRequest(srv, body)
		require.True(t, json.Valid([]byte(reply)), body, reply)
		out.WriteString(reply)
		return reply
	}
	addr := probeAddress.Hex()
	call := map[string]string{"to": addr}
	revert := map[string]any{addr: map[string]string{"code": "0x63deadbeef6000526004601cfd"}}
	for _, tag := range []string{"latest", "pending", "safe", "finalized", "0x7", "0x6", "0x2", "0x1", "0x8", "0x5", "0x3", "0x4", "0x3", "0x5"} {
		reply := run("eth_call", call, tag)
		if tag == "latest" {
			require.Contains(t, reply, fmt.Sprintf("0x%064x%064x", 7, 7))
		}
		run("eth_estimateGas", call, tag)
		run("eth_getBalance", addr, tag)
		run("eth_getCode", addr, tag)
		run("eth_getStorageAt", addr, "0x0", tag)
		reply = run("eth_call", call, tag, revert)
		if tag == "latest" {
			require.Contains(t, reply, "deadbeef")
		}
		run("eth_estimateGas", call, tag, revert)
		run("eth_call", call, tag, map[string]any{addr: map[string]string{"balance": "0x1234"}}, map[string]string{"number": "0x27", "time": "0x1000"})
		run("debug_traceCall", call, tag, map[string]any{"tracer": "callTracer"})
		for _, target := range addresses {
			run("eth_call", map[string]string{"to": target, "data": "0xffffffff"}, tag)
		}
	}
	for _, h := range []int64{5, 3, 4, 7, 3, 5} {
		ctx := a.RPCContextProvider(h)
		require.Equal(t, h >= 5, ctx.ConsensusParams().Block.MaxGas == gas)
		require.Equal(t, h >= 4, a.UpgradeKeeper.GetDoneHeight(ctx, app.MergeUpgrade) == 4)
	}
	t.Logf("%d requests, %d custom addresses, roots %X", id, len(addresses), c.committedAppHashes)
	if path := os.Getenv("RPC_CORPUS"); path != "" {
		require.NoError(t, os.WriteFile(path, out.Bytes(), 0600))
	}
}

// Only publish complete consensus results. The producer appends to its own
// slices while readers retain an immutable view of the previous prefix.
type publishedClient struct {
	*MockClient
	tip atomic.Pointer[MockClient]
}

func (p *publishedClient) publish(c *MockClient) {
	p.tip.Store(&MockClient{blocks: c.blocks, headers: c.headers, txResults: c.txResults, consParamUpdates: c.consParamUpdates})
}
func (p *publishedClient) Block(ctx context.Context, h *int64) (*coretypes.ResultBlock, error) {
	return p.tip.Load().Block(ctx, h)
}
func (p *publishedClient) BlockResults(ctx context.Context, h *int64) (*coretypes.ResultBlockResults, error) {
	return p.tip.Load().BlockResults(ctx, h)
}
func (p *publishedClient) Header(ctx context.Context, h *int64) (*coretypes.ResultHeader, error) {
	return p.tip.Load().Header(ctx, h)
}
func (p *publishedClient) Status(ctx context.Context) (*coretypes.ResultStatus, error) {
	return p.tip.Load().Status(ctx)
}

func TestLatestDuringCommit(t *testing.T) {
	for _, mode := range []string{"idle", "reads", "loop"} {
		t.Run(mode, func(t *testing.T) {
			a, c := probeApp(t)
			commit := func() { finalizeFixtureAt(time.Unix(1800000001+int64(len(c.blocks)), 0).UTC(), a, c, nil, probeState) }
			commit()
			p := &publishedClient{MockClient: &MockClient{}}
			p.publish(c)
			srv := probeServer(t, a, p)
			const blocks = 24
			const readers = 8
			var calls atomic.Int64
			var wg sync.WaitGroup
			stop := make(chan struct{})
			done := make(chan struct{}, readers)
			if mode != "idle" {
				extra := ""
				if mode == "loop" {
					extra = fmt.Sprintf(`,{"%s":{"code":"0x5b600056"}}`, probeAddress.Hex())
				}
				body := fmt.Sprintf(`{"jsonrpc":"2.0","id":1,"method":"eth_call","params":[{"to":"%s","gas":"0x989680"},"latest"%s]}`, probeAddress.Hex(), extra)
				for range readers {
					wg.Go(func() {
						for first := true; ; first = false {
							select {
							case <-stop:
								return
							default:
							}
							reply := probeRequest(srv, body)
							if first {
								done <- struct{}{}
							}
							calls.Add(1)
							if mode == "loop" {
								if !strings.Contains(reply, "out of gas") {
									t.Errorf("unexpected loop response %s", reply)
									return
								}
								continue
							}
							var result struct{ Result string }
							if json.Unmarshal([]byte(reply), &result) != nil || len(result.Result) != 130 || result.Result[2:66] != result.Result[66:] || common.HexToHash(result.Result[:66]) == (common.Hash{}) {
								t.Errorf("inconsistent NUMBER/slot %s", reply)
								return
							}
						}
					})
				}
				for range readers {
					<-done
				}
			}
			var times []time.Duration
			for range blocks {
				start := time.Now()
				commit()
				times = append(times, time.Since(start))
				p.publish(c)
			}
			close(stop)
			wg.Wait()
			slices.Sort(times)
			t.Logf("%s blocks=%d median=%v max=%v requests=%d", mode, blocks, times[blocks/2], times[blocks-1], calls.Load())
		})
	}
}

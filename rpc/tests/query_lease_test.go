package tests

import (
	"fmt"
	"io"
	"net/http"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/Sidiora-Labs/Paxeer-X-Network/modules/evm/keeper"
	evmrpc "github.com/Sidiora-Labs/Paxeer-X-Network/rpc"
	"github.com/Sidiora-Labs/Paxeer-X-Network/rpc/config"
	"github.com/Sidiora-Labs/Paxeer-X-Network/sdk/client"
	"github.com/Sidiora-Labs/Paxeer-X-Network/sdk/storev2/rootmulti"
	sdk "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/types"
	"github.com/ethereum/go-ethereum/common"
	protoio "github.com/gogo/protobuf/io"
	"github.com/stretchr/testify/require"
)

// Delay the first read of slot zero until after its historical version was
// pruned. A previously cached value would hide a lease falling back to disk.
func TestLeaseSurvivesPrune(t *testing.T) {
	a, c := probeApp(t)
	finalizeFixtureBlock(a, c, nil, probeState)
	rs := a.CommitMultiStore().(*rootmulti.Store)
	ring := keeper.NewTraceSnapshotStore(2)
	defer ring.Close()
	a.EvmKeeper.SetTraceSnapshotStore(ring)
	ring.Put(1, rs.SnapshotSCStore())
	leased, release := a.SnapshotAwareRPCContextProvider()(1)
	defer release()
	for range 3 {
		finalizeFixtureBlock(a, c, nil, probeState)
	}
	ss := a.GetStateStore()
	require.Eventually(t, func() bool { return ss.GetLatestVersion() == 4 }, 10*time.Second, time.Millisecond)
	require.NoError(t, ss.Prune(2))
	require.Greater(t, ss.GetEarliestVersion(), int64(1))
	require.NoError(t, rs.Snapshot(4, protoio.NewDelimitedWriter(io.Discard)))
	require.Equal(t, common.HexToHash("0x1"), a.EvmKeeper.GetState(leased, probeAddress, common.Hash{}))
	require.Equal(t, common.HexToHash("0x4"), a.EvmKeeper.GetState(a.RPCContextProvider(4), probeAddress, common.Hash{}))
}

// Count admitted simulations, not HTTP goroutines, while a second batch
// competes for the same permits on the real server.
func TestSharedBatchSimulationLimit(t *testing.T) {
	a, c := probeApp(t)
	finalizeFixtureBlock(a, c, nil, probeState)
	cfg := config.DefaultConfig
	cfg.HTTPPort, cfg.WSPort, cfg.IPRateLimitRPS, cfg.MaxConcurrentSimulationCalls = 0, 0, 0, 2
	var active, peak atomic.Int32
	gate := make(chan struct{})
	provider := a.SnapshotAwareRPCContextProvider()
	wrapped := evmrpc.TraceContextProvider(func(h int64) (sdk.Context, func()) {
		n := active.Add(1)
		for old := peak.Load(); n > old && !peak.CompareAndSwap(old, n); old = peak.Load() {
		}
		select {
		case <-gate:
		case <-time.After(10 * time.Second):
		}
		ctx, release := provider(h)
		return ctx, func() { active.Add(-1); release() }
	})
	srv, err := evmrpc.NewEVMHTTPServer(cfg, c, &a.EvmKeeper, a.BeginBlockKeepers, a.BaseApp, a.TracerAnteHandler, a.RPCContextProvider, func(int64) client.TxConfig { return a.GetTxConfig() }, t.TempDir(), a.GetStateStore(), wrapped)
	require.NoError(t, err)
	defer srv.Stop()
	item := fmt.Sprintf(`{"jsonrpc":"2.0","id":1,"method":"eth_call","params":[{"to":"%s"},"latest"]}`, probeAddress.Hex())
	batch := "[" + item + "," + strings.Replace(item, "eth_call", "eth_estimateGas", 1) + "]"
	first := make(chan string, 1)
	go func() { first <- probeRequest(srv.(http.Handler), batch) }()
	require.Eventually(t, func() bool { return active.Load() == 2 }, 5*time.Second, time.Millisecond)
	second := probeRequest(srv.(http.Handler), batch)
	close(gate)
	require.Equal(t, 2, strings.Count(second, "server busy"), second)
	require.Equal(t, 2, strings.Count(<-first, `"result"`))
	require.Equal(t, int32(2), peak.Load())
	require.Zero(t, active.Load())
}

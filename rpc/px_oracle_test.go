package evmrpc_test

import (
	"encoding/json"
	"testing"
	"time"

	pricefeedtypes "github.com/Sidiora-Labs/Paxeer-X-Network/modules/pricefeed/types"
	evmrpc "github.com/Sidiora-Labs/Paxeer-X-Network/rpc"
	evmrpcconfig "github.com/Sidiora-Labs/Paxeer-X-Network/rpc/config"
	"github.com/Sidiora-Labs/Paxeer-X-Network/sdk/client"
	sdk "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/types"
	"github.com/ethereum/go-ethereum/rpc"
	"github.com/stretchr/testify/require"
)

var pxPoolMethods = []string{"px_getOracleRound", "px_getOracleRounds", "px_getPools", "px_getPool", "px_quotePool"}

func pxPoolsStart(t *testing.T, h *pxRootAccountHarness, pools evmrpcconfig.PoolsConfig, deny []string) {
	t.Helper()
	h.http.Stop()
	h.ws.Stop()
	for _, c := range h.clients {
		c.Close()
	}
	config := evmrpcconfig.DefaultConfig
	config.HTTPAddress, config.HTTPPort, config.WSPort = "127.0.0.1", 0, 0
	config.IPRateLimitRPS, config.TraceBakeEnabled = 0, false
	config.FilterTimeout = time.Minute
	config.Pools, config.DenyList = pools, deny
	txProvider := func(int64) client.TxConfig { return h.app.GetTxConfig() }
	httpService, err := evmrpc.NewEVMHTTPServer(config, h.tm, &h.app.EvmKeeper, h.app.BeginBlockKeepers, h.app.BaseApp, h.app.TracerAnteHandler, h.provider, txProvider, "", nil)
	require.NoError(t, err)
	h.http = httpService.(*evmrpc.HTTPServer)
	require.NoError(t, h.http.Start())
	t.Cleanup(h.http.Stop)
	wsService, err := evmrpc.NewEVMWebSocketServer(config, h.tm, &h.app.EvmKeeper, h.app.BeginBlockKeepers, h.app.BaseApp, h.app.TracerAnteHandler, h.provider, txProvider, "", nil, evmrpc.NewBlockHeaderNotifier(4))
	require.NoError(t, err)
	h.ws = wsService.(*evmrpc.HTTPServer)
	require.NoError(t, h.ws.Start())
	t.Cleanup(h.ws.Stop)
	httpClient, err := rpc.DialHTTP("http://" + h.http.ListenAddr() + "/")
	require.NoError(t, err)
	t.Cleanup(httpClient.Close)
	wsClient, err := rpc.DialWebsocket(t.Context(), "ws://"+h.ws.ListenAddr()+"/", "")
	require.NoError(t, err)
	t.Cleanup(wsClient.Close)
	h.clients = []*rpc.Client{httpClient, wsClient}
}

func pxPoolsCommit(t *testing.T, h *pxRootAccountHarness, write func(sdk.Context)) time.Time {
	t.Helper()
	height := h.height + 1
	require.Eventually(t, func() bool {
		status, err := h.tm.Status(t.Context())
		return err == nil && status.SyncInfo.LatestBlockHeight >= height
	}, 20*time.Second, 20*time.Millisecond)
	block, err := h.tm.Block(t.Context(), &height)
	require.NoError(t, err)
	state := h.provider(h.height).WithMultiStore(h.app.CommitMultiStore().CacheMultiStore()).WithBlockHeight(height).WithBlockTime(block.Block.Time)
	write(state)
	require.NoError(t, h.app.SetSealedStateToCommit(state, state.MultiStore().(sdk.CacheMultiStore)))
	_, err = h.app.Commit(t.Context())
	require.NoError(t, err)
	h.height = height
	require.Equal(t, height, h.app.LastCommitID().Version)
	if receipts := h.app.EvmKeeper.ReceiptStore(); receipts != nil {
		require.NoError(t, receipts.SetLatestVersion(height))
	}
	return block.Block.Time
}

func pxPoolsCall(t *testing.T, client *rpc.Client, method string, args ...interface{}) map[string]interface{} {
	t.Helper()
	var result map[string]interface{}
	require.NoError(t, client.CallContext(t.Context(), &result, method, args...))
	require.NotNil(t, result)
	return result
}

func TestPxOracleRoundsHeadAndV2(t *testing.T) {
	h := newPxRootAccountHarness(t)
	var timestamp uint64
	ext := pricefeedtypes.AggregateExt{NewestSourceMs: 987, ReportingPowerBps: 7500, DispersionBps: 17, RoundSeq: 42}
	pxPoolsCommit(t, h, func(ctx sdk.Context) {
		timestamp = uint64(ctx.BlockTime().UnixMilli() - 1234)
		ext.NewestSourceMs = timestamp + 100
		genesis := pricefeedtypes.DefaultGenesis()
		genesis.Aggregates = []pricefeedtypes.GenesisAggregate{{MarketID: 0, Aggregate: pricefeedtypes.Aggregate{
			IndexPrice: sdk.NewInt(1_000_000_000_000_000_123), MarkPrice: sdk.NewInt(1_000_000_000_000_000_456),
			Basis: sdk.ZeroInt(), TimestampMs: timestamp, Height: ctx.BlockHeight(), Sources: 3,
		}}}
		require.NoError(t, h.app.PricefeedKeeper.InitGenesis(ctx, *genesis))
		h.app.PricefeedKeeper.SetAggregateExt(ctx, 0, ext)
	})
	for _, c := range h.clients {
		round := pxPoolsCall(t, c, "px_getOracleRound", 0)
		require.Equal(t, map[string]interface{}{
			"marketId": float64(0), "indexPrice": "1000000000000000123", "markPrice": "1000000000000000456",
			"timestampMs": float64(timestamp), "height": float64(3), "sources": float64(3), "fresh": true,
			"newestSourceMs": float64(0), "reportingPowerBps": float64(0), "dispersionBps": float64(0), "roundSeq": float64(0), "ageMs": float64(1234),
		}, round)
		var rounds []map[string]interface{}
		require.NoError(t, c.CallContext(t.Context(), &rounds, "px_getOracleRounds", []uint64{0, 1, 0}))
		require.Len(t, rounds, 3)
		require.Equal(t, round, rounds[0])
		require.Equal(t, round, rounds[2])
		require.Equal(t, "0", rounds[1]["indexPrice"])
		require.Equal(t, false, rounds[1]["fresh"])
		require.NoError(t, c.CallContext(t.Context(), &rounds, "px_getOracleRounds", []uint64{}))
		require.NotNil(t, rounds)
		require.Empty(t, rounds)
		require.NoError(t, c.CallContext(t.Context(), &rounds, "px_getOracleRounds", make([]uint64, 64)))
		require.Len(t, rounds, 64)
		pxRootError(t, c, -32602, "", "px_getOracleRounds", make([]uint64, 65))
		pxRootError(t, c, -32602, "", "px_getOracleRounds", nil)
		pxRootError(t, c, -32602, "", "px_getOracleRound", 999)
		pxRootError(t, c, -32602, "", "px_getOracleRound", -1)
		pxRootError(t, c, -32602, "", "px_getOracleRounds", []uint64{0, 999})
	}
	head := pxPoolsCommit(t, h, func(ctx sdk.Context) {
		h.app.PricefeedKeeper.SetGoal2Flags(ctx, pricefeedtypes.Goal2Flags{V2Live: true})
	})
	for _, c := range h.clients {
		round := pxPoolsCall(t, c, "px_getOracleRound", 0)
		require.Equal(t, float64(uint64(head.UnixMilli())-timestamp), round["ageMs"])
		require.Equal(t, float64(ext.NewestSourceMs), round["newestSourceMs"])
		require.Equal(t, float64(7500), round["reportingPowerBps"])
		require.Equal(t, float64(17), round["dispersionBps"])
		require.Equal(t, float64(42), round["roundSeq"])
		missing := pxPoolsCall(t, c, "px_getOracleRound", 1)
		require.Equal(t, float64(0), missing["roundSeq"])
		require.Equal(t, false, missing["fresh"])
	}
	stored, found := h.app.PricefeedKeeper.GetAggregateExt(h.provider(h.height), 0)
	require.True(t, found)
	require.Equal(t, ext, stored)
}

func TestPxOracleAgeAndFreshness(t *testing.T) {
	h := newPxRootAccountHarness(t)
	pxPoolsCommit(t, h, func(ctx sdk.Context) {
		genesis := pricefeedtypes.DefaultGenesis()
		now := uint64(ctx.BlockTime().UnixMilli())
		for i, timestamp := range []uint64{now + 1, now - genesis.Params.MaxPriceAgeMs - 1} {
			genesis.Aggregates = append(genesis.Aggregates, pricefeedtypes.GenesisAggregate{MarketID: uint64(i), Aggregate: pricefeedtypes.Aggregate{
				IndexPrice: sdk.OneInt(), MarkPrice: sdk.OneInt(), Basis: sdk.ZeroInt(), TimestampMs: timestamp, Height: ctx.BlockHeight(), Sources: 3,
			}})
		}
		require.NoError(t, h.app.PricefeedKeeper.InitGenesis(ctx, *genesis))
	})
	for _, c := range h.clients {
		future := pxPoolsCall(t, c, "px_getOracleRound", 0)
		require.Equal(t, float64(0), future["ageMs"])
		require.Equal(t, true, future["fresh"])
		stale := pxPoolsCall(t, c, "px_getOracleRound", 1)
		require.Equal(t, false, stale["fresh"])
		require.Greater(t, stale["ageMs"].(float64), float64(0))
	}
}

func TestPxOracleAndPoolsRegistrationDenyList(t *testing.T) {
	h := newPxRootAccountHarness(t)
	for _, method := range pxPoolMethods {
		require.Contains(t, h.http.HTTPMethods(), method)
		require.Contains(t, h.ws.WSMethods(), method)
	}
	pxPoolsStart(t, h, evmrpcconfig.PoolsConfig{}, pxPoolMethods)
	for _, method := range pxPoolMethods {
		// The method inventory includes registered methods; the deny list is
		// enforced at dispatch, on both transports.
		require.Contains(t, h.http.HTTPMethods(), method)
		require.Contains(t, h.ws.WSMethods(), method)
		for _, c := range h.clients {
			var result json.RawMessage
			err := c.CallContext(t.Context(), &result, method)
			var rpcErr rpc.Error
			require.ErrorAs(t, err, &rpcErr)
			require.Equal(t, -32601, rpcErr.ErrorCode())
		}
	}
}

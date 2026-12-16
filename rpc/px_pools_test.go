package evmrpc_test

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"math/big"
	"os"
	"regexp"
	"testing"
	"time"

	abci "github.com/Sidiora-Labs/Paxeer-X-Network/consensus/abci/types"
	tmproto "github.com/Sidiora-Labs/Paxeer-X-Network/consensus/proto/tendermint/types"
	"github.com/Sidiora-Labs/Paxeer-X-Network/consensus/rpc/coretypes"
	tmtypes "github.com/Sidiora-Labs/Paxeer-X-Network/consensus/types"
	evmkeeper "github.com/Sidiora-Labs/Paxeer-X-Network/modules/evm/keeper"
	evmstate "github.com/Sidiora-Labs/Paxeer-X-Network/modules/evm/state"
	evmtypes "github.com/Sidiora-Labs/Paxeer-X-Network/modules/evm/types"
	"github.com/Sidiora-Labs/Paxeer-X-Network/modules/evm/types/ethtx"
	app "github.com/Sidiora-Labs/Paxeer-X-Network/node"
	evmrpc "github.com/Sidiora-Labs/Paxeer-X-Network/rpc"
	evmrpcconfig "github.com/Sidiora-Labs/Paxeer-X-Network/rpc/config"
	"github.com/Sidiora-Labs/Paxeer-X-Network/sdk/client"
	sdk "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/types"
	receiptstore "github.com/Sidiora-Labs/Paxeer-X-Network/storage/ledger_db/receipt"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/common/hexutil"
	"github.com/ethereum/go-ethereum/core"
	ethtypes "github.com/ethereum/go-ethereum/core/types"
	"github.com/ethereum/go-ethereum/core/vm"
	"github.com/ethereum/go-ethereum/crypto"
	"github.com/ethereum/go-ethereum/params"
	"github.com/ethereum/go-ethereum/rpc"
	"github.com/holiman/uint256"
	"github.com/stretchr/testify/require"
)

func pxPoolWords(values ...interface{}) []byte {
	var result []byte
	for _, value := range values {
		var word []byte
		switch v := value.(type) {
		case int:
			word = big.NewInt(int64(v)).Bytes()
		case uint64:
			word = new(big.Int).SetUint64(v).Bytes()
		case *big.Int:
			word = v.Bytes()
		case common.Address:
			word = v.Bytes()
		case common.Hash:
			word = v.Bytes()
		case bool:
			if v {
				word = []byte{1}
			}
		default:
			panic("unsupported pool fixture word")
		}
		result = append(result, common.LeftPadBytes(word, 32)...)
	}
	return result
}

func pxPoolCalldata(signature string, args ...interface{}) []byte {
	return append(crypto.Keccak256([]byte(signature))[:4], pxPoolWords(args...)...)
}

type pxEvoOperation struct {
	Op, Kind, Method string
	Params           []json.RawMessage
	Tx               struct{ From, To, Data, DataRef, Nonce, Value string }
}

type pxEvoTM struct {
	*MockClient
	blocks map[int64]*coretypes.ResultBlock
}

func (c *pxEvoTM) Block(_ context.Context, height *int64) (*coretypes.ResultBlock, error) {
	h := int64(2)
	if height != nil {
		h = *height
	}
	block, ok := c.blocks[h]
	if !ok {
		return nil, fmt.Errorf("unknown block %d", h)
	}
	return block, nil
}
func (c *pxEvoTM) Status(context.Context) (*coretypes.ResultStatus, error) {
	return &coretypes.ResultStatus{SyncInfo: coretypes.SyncInfo{LatestBlockHeight: 2, EarliestBlockHeight: 1}}, nil
}
func (c *pxEvoTM) BlockResults(_ context.Context, height *int64) (*coretypes.ResultBlockResults, error) {
	result := &coretypes.ResultBlockResults{Height: *height}
	for range c.blocks[*height].Block.Txs {
		result.TxsResults = append(result.TxsResults, &abci.ExecTxResult{})
	}
	return result, nil
}

type pxEvoFixture struct {
	app                             *app.App
	tm                              *pxEvoTM
	provider                        func(int64) sdk.Context
	manager, quoter, router, sender common.Address
	entries                         []*ethtypes.Log
}

// Replay the compiler-produced rehearsal transactions through the EVM. Their
// actual logs and committed state are the only source for the RPC assertions.
func newPxEvoFixture(t *testing.T) *pxEvoFixture {
	t.Helper()
	var code struct {
		ContractVersion string
		Blobs           map[string]string
		Contracts       map[string]struct{ Address, RuntimeRef string }
	}
	var txs struct {
		Sender           string
		InitialTimestamp uint64
		Operations       []pxEvoOperation
	}
	var expected struct {
		Receipts []struct {
			Status uint32
			Kind   string
		}
	}
	for name, target := range map[string]interface{}{"bytecode": &code, "transactions": &txs, "expected": &expected} {
		raw, err := os.ReadFile("../tools/pools-rehearsal/fixtures/" + name + ".json")
		require.NoError(t, err)
		require.NoError(t, json.Unmarshal(raw, target))
	}
	require.Equal(t, "1.1.0", code.ContractVersion)
	// Use the same local signing identity as the rehearsal driver so the log
	// index can recover the sender of each committed transaction envelope.
	driver, err := os.ReadFile("../tools/pools-rehearsal/scenarios.py")
	require.NoError(t, err)
	keyMatch := regexp.MustCompile(`n\.key, err = crypto\.HexToECDSA\("([0-9a-f]+)"\)`).FindSubmatch(driver)
	require.Len(t, keyMatch, 2)
	signingKey, err := crypto.HexToECDSA(string(keyMatch[1]))
	require.NoError(t, err)
	require.Equal(t, common.HexToAddress(txs.Sender), crypto.PubkeyToAddress(signingKey.PublicKey))
	application := app.Setup(t, false, true, false)
	t.Cleanup(func() { require.NoError(t, application.Close()) })
	f := &pxEvoFixture{app: application, tm: &pxEvoTM{MockClient: &MockClient{}, blocks: make(map[int64]*coretypes.ResultBlock)},
		manager: common.HexToAddress(code.Contracts["EvoPoolManager"].Address), quoter: common.HexToAddress(code.Contracts["EvoQuoter"].Address),
		router: common.HexToAddress(code.Contracts["EvoRouter"].Address), sender: common.HexToAddress(txs.Sender)}
	state := application.GetContextForDeliverTx(nil).WithChainID("hyperpax_125-1").WithBlockHeight(1).
		WithBlockTime(time.Unix(int64(txs.InitialTimestamp), 0)).WithClosestUpgradeName(LatestCtxUpgradeName)
	state = state.WithConsensusParams(application.GetConsensusParams(state))
	var records []receiptstore.ReceiptRecord
	var envelopes []tmtypes.Tx
	txIndex, clMints := 0, 0
	for _, op := range txs.Operations {
		if op.Op == "rpc" {
			if op.Method == "anvil_setCode" {
				var address string
				var reference struct{ BytecodeRef string }
				require.NoError(t, json.Unmarshal(op.Params[0], &address))
				require.NoError(t, json.Unmarshal(op.Params[1], &reference))
				application.EvmKeeper.SetCode(state, common.HexToAddress(address), common.FromHex(code.Blobs[reference.BytecodeRef]))
			}
			continue
		}
		input := common.FromHex(op.Tx.Data)
		if op.Tx.DataRef != "" {
			input = common.FromHex(code.Blobs[op.Tx.DataRef])
		}
		require.NotEmpty(t, input, op.Kind)
		nonce, err := hexutil.DecodeUint64(op.Tx.Nonce)
		require.NoError(t, err)
		application.EvmKeeper.SetNonce(state, f.sender, nonce)
		var to *common.Address
		if op.Tx.To != "" {
			address := common.HexToAddress(op.Tx.To)
			to = &address
		}
		tx, err := ethtypes.SignNewTx(signingKey, ethtypes.LatestSignerForChainID(big.NewInt(125)), &ethtypes.LegacyTx{Nonce: nonce, To: to, Data: input, Gas: 15000000, GasPrice: big.NewInt(1), Value: new(big.Int)})
		require.NoError(t, err)
		data, err := ethtx.NewLegacyTx(tx)
		require.NoError(t, err)
		msg, err := evmtypes.NewMsgEVMTransaction(data)
		require.NoError(t, err)
		builder := application.GetTxConfig().NewTxBuilder()
		require.NoError(t, builder.SetMsgs(msg))
		envelope, err := application.GetTxConfig().TxEncoder()(builder.GetTx())
		require.NoError(t, err)
		envelopes = append(envelopes, envelope)
		_, logs, executionErr := f.execute(t, state.WithTxIndex(txIndex), to, input, false, true)
		status := uint32(1)
		if executionErr != nil {
			status = 0
		}
		require.Equal(t, expected.Receipts[txIndex].Status, status, "%s: %v", op.Kind, executionErr)
		require.Equal(t, expected.Receipts[txIndex].Kind, op.Kind)
		receipt := &evmtypes.Receipt{BlockNumber: 1, TransactionIndex: uint32(txIndex), TxHashHex: tx.Hash().Hex(), Status: status, TxType: 0, GasUsed: 100000, EffectiveGasPrice: 1, From: f.sender.Hex()}
		if to != nil {
			receipt.To = to.Hex()
		}
		for _, log := range logs {
			receipt.Logs = append(receipt.Logs, evmkeeper.ConvertEthLog(log))
			if log.Address == f.manager && len(log.Topics) == 4 &&
				(log.Topics[0] == crypto.Keccak256Hash([]byte("Initialize(bytes32,address,address,uint24,int24,address,uint160,int24)")) ||
					log.Topics[0] == crypto.Keccak256Hash([]byte("OraclePoolInitialized(bytes32,address,address,uint64,uint64,address,uint24)"))) {
				f.entries = append(f.entries, log)
			}
		}
		bloom := ethtypes.CreateBloom(&ethtypes.Receipt{Logs: logs})
		receipt.LogsBloom = bloom[:]
		records = append(records, receiptstore.ReceiptRecord{TxHash: tx.Hash(), Receipt: receipt})
		txIndex++
		if op.Kind == "cl-mint" {
			clMints++
			if clMints == 3 {
				break
			}
		}
	}
	require.Equal(t, 3, clMints)
	require.Len(t, f.entries, 8)
	require.Equal(t, common.FromHex(code.Blobs[code.Contracts["EvoQuoter"].RuntimeRef]), application.EvmKeeper.GetCode(state, f.quoter))
	require.NoError(t, application.EvmKeeper.ReceiptStore().SetReceipts(state, records))
	require.Eventually(t, func() bool {
		_, err := application.EvmKeeper.GetReceipt(state, records[len(records)-1].TxHash)
		return err == nil
	}, 5*time.Second, time.Millisecond)
	require.NoError(t, application.SetSealedStateToCommit(state, state.MultiStore().(sdk.CacheMultiStore)))
	_, err = application.Commit(t.Context())
	require.NoError(t, err)
	f.tm.blocks[1] = f.block(1, state.BlockTime(), envelopes)
	state2 := state.WithMultiStore(application.CommitMultiStore().CacheMultiStore()).WithBlockHeight(2).WithBlockTime(state.BlockTime().Add(time.Second))
	require.NoError(t, application.SetSealedStateToCommit(state2, state2.MultiStore().(sdk.CacheMultiStore)))
	_, err = application.Commit(t.Context())
	require.NoError(t, err)
	f.tm.blocks[2] = f.block(2, state2.BlockTime(), nil)
	require.NoError(t, application.EvmKeeper.ReceiptStore().SetLatestVersion(2))
	require.NoError(t, application.EvmKeeper.ReceiptStore().SetEarliestVersion(1))
	f.provider = func(height int64) sdk.Context {
		if height <= 0 {
			height = 2
		}
		store, err := application.CommitMultiStore().CacheMultiStoreWithVersion(height)
		require.NoError(t, err)
		result := sdk.NewContext(store, tmproto.Header{ChainID: "hyperpax_125-1", Height: height, Time: f.tm.blocks[height].Block.Time}, false).WithClosestUpgradeName(LatestCtxUpgradeName).WithIsTracing(true)
		return result.WithConsensusParams(application.GetConsensusParams(result))
	}
	return f
}

func (f *pxEvoFixture) block(height int64, timestamp time.Time, txs []tmtypes.Tx) *coretypes.ResultBlock {
	header := mockBlockHeader(height)
	header.Time, header.ChainID = timestamp, "hyperpax_125-1"
	return &coretypes.ResultBlock{BlockID: tmtypes.BlockID{Hash: common.BigToHash(big.NewInt(height)).Bytes()}, Block: &tmtypes.Block{
		Header: header, Data: tmtypes.Data{Txs: txs}, LastCommit: &tmtypes.Commit{Height: height - 1},
	}}
}

func (f *pxEvoFixture) execute(t *testing.T, ctx sdk.Context, to *common.Address, input []byte, native, commit bool) ([]byte, []*ethtypes.Log, error) {
	t.Helper()
	db := evmstate.NewDBImpl(ctx.WithGasMeter(sdk.NewInfiniteGasMeter(1, 1)), &f.app.EvmKeeper, !commit)
	block, err := f.app.EvmKeeper.GetVMBlockContext(ctx, core.GasPool(15000000))
	require.NoError(t, err)
	cfg := *params.AllDevChainProtocolChanges
	cfg.ChainID = big.NewInt(125)
	var precompiles vm.PrecompiledContracts
	if native {
		precompiles = f.app.EvmKeeper.CustomPrecompiles(ctx)
	}
	evm := vm.NewEVM(*block, db, &cfg, vm.Config{}, precompiles)
	evm.SetTxContext(vm.TxContext{Origin: f.sender, GasPrice: new(big.Int)})
	db.Prepare(cfg.Rules(block.BlockNumber, true, block.Time), f.sender, block.Coinbase, to, vm.ActivePrecompiles(cfg.Rules(block.BlockNumber, true, block.Time)), nil)
	var output []byte
	if to == nil {
		output, _, _, err = evm.Create(f.sender, input, 15000000, new(uint256.Int))
	} else {
		output, _, err = evm.Call(f.sender, *to, input, 15000000, new(uint256.Int))
	}
	logs := db.GetAllLogs()
	if commit {
		_, finalErr := db.Finalize()
		require.NoError(t, finalErr)
	}
	return output, logs, err
}

func (f *pxEvoFixture) clients(t *testing.T, config evmrpcconfig.PoolsConfig) []*rpc.Client {
	t.Helper()
	cfg := evmrpcconfig.DefaultConfig
	cfg.HTTPAddress, cfg.HTTPPort, cfg.WSPort = "127.0.0.1", 0, 0
	cfg.IPRateLimitRPS, cfg.TraceBakeEnabled, cfg.FilterTimeout = 0, false, time.Minute
	cfg.Pools = config
	txProvider := func(int64) client.TxConfig { return f.app.GetTxConfig() }
	http, err := evmrpc.NewEVMHTTPServer(cfg, f.tm, &f.app.EvmKeeper, f.app.BeginBlockKeepers, f.app.BaseApp, f.app.TracerAnteHandler, f.provider, txProvider, "", nil)
	require.NoError(t, err)
	require.NoError(t, http.Start())
	t.Cleanup(http.Stop)
	ws, err := evmrpc.NewEVMWebSocketServer(cfg, f.tm, &f.app.EvmKeeper, f.app.BeginBlockKeepers, f.app.BaseApp, f.app.TracerAnteHandler, f.provider, txProvider, "", nil, evmrpc.NewBlockHeaderNotifier(4))
	require.NoError(t, err)
	require.NoError(t, ws.Start())
	t.Cleanup(ws.Stop)
	httpClient, err := rpc.DialHTTP("http://" + http.(*evmrpc.HTTPServer).ListenAddr())
	require.NoError(t, err)
	t.Cleanup(httpClient.Close)
	wsClient, err := rpc.DialWebsocket(t.Context(), "ws://"+ws.(*evmrpc.HTTPServer).ListenAddr(), "")
	require.NoError(t, err)
	t.Cleanup(wsClient.Close)
	return []*rpc.Client{httpClient, wsClient}
}

func pxEvoRoute(pool map[string]interface{}, direction bool) []byte {
	currency0, currency1 := common.HexToAddress(pool["currency0"].(string)), common.HexToAddress(pool["currency1"].(string))
	in, out := currency0, currency1
	if !direction {
		in, out = out, in
	}
	return pxPoolWords(1, 32, 0, currency0, currency1, uint64(pool["fee"].(float64)),
		uint64(pool["tickSpacing"].(float64)), common.HexToAddress(pool["hooks"].(string)), direction, in, out, 320, 0)
}

func TestPxPoolsRealContractsHeadPagingAndQuote(t *testing.T) {
	f := newPxEvoFixture(t)
	config := evmrpcconfig.PoolsConfig{Manager: f.manager.Hex(), Quoter: f.quoter.Hex(), StartBlock: 1}
	clients := f.clients(t, config)
	for _, c := range clients {
		var page map[string]interface{}
		err := c.CallContext(t.Context(), &page, "px_getPools")

		require.NoError(t, err, "%#v", err)
		require.Nil(t, page["next"])
		pools := page["pools"].([]interface{})
		require.Len(t, pools, len(f.entries))
		for i, item := range pools {
			pool := item.(map[string]interface{})
			require.Equal(t, f.entries[i].Topics[1].Hex(), pool["id"])
			currency0, currency1 := common.BytesToAddress(f.entries[i].Topics[2].Bytes()), common.BytesToAddress(f.entries[i].Topics[3].Bytes())
			if bytes.Compare(currency0[:], currency1[:]) > 0 {
				currency0, currency1 = currency1, currency0
			}
			require.Equal(t, currency0.Hex(), pool["currency0"])
			require.Equal(t, currency1.Hex(), pool["currency1"])
			detail := pxPoolsCall(t, c, "px_getPool", pool["id"])
			if pool["class"] == "oracle" {
				require.Equal(t, []interface{}{"1000000000000", "1000000000000"}, pool["reserves"])
				state := detail["oracle"].(map[string]interface{})
				require.Equal(t, "2000000000000", state["totalShares"])
				require.Equal(t, state["anchorWad"], pool["anchorWad"])
				require.Contains(t, state, "reason")
				require.Contains(t, state, "kEffWad")
				delete(detail, "oracle")
			} else {
				require.Equal(t, new(big.Int).Lsh(big.NewInt(1), 96).String(), pool["sqrtPriceX96"])
				require.Nil(t, pool["mode"])
			}
			require.Equal(t, pool, detail)
		}
		for i := range pools {
			page := pxPoolsCall(t, c, "px_getPools", map[string]interface{}{"cursor": fmt.Sprint(i), "limit": 1})
			require.Equal(t, []interface{}{pools[i]}, page["pools"])
			if i+1 == len(pools) {
				require.Nil(t, page["next"])
			} else {
				require.Equal(t, fmt.Sprint(i+1), page["next"])
			}
		}
		page = pxPoolsCall(t, c, "px_getPools", map[string]interface{}{"cursor": fmt.Sprint(len(pools))})
		require.Empty(t, page["pools"])
		require.Nil(t, page["next"])
		for _, bad := range []map[string]interface{}{{"limit": 0}, {"limit": 101}, {"limit": -1}, {"cursor": "-1"}, {"cursor": "01"}, {"cursor": "1.5"}, {"cursor": fmt.Sprint(len(pools) + 1)}} {
			pxRootError(t, c, -32602, "", "px_getPools", bad)
		}
		pxRootError(t, c, -32001, "pool_read_unavailable", "px_getPool", common.HexToHash("0x99").Hex())
		// Both classes, both directions, and both exactness modes use actual swaps.
		for _, index := range []int{3, 6} {
			pool := pools[index].(map[string]interface{})
			for _, direction := range []bool{true, false} {
				for _, exactIn := range []bool{true, false} {
					amount := 1000000
					quote := pxPoolsCall(t, c, "px_quotePool", map[string]interface{}{"poolId": pool["id"], "zeroForOne": direction, "exactIn": exactIn, "amount": fmt.Sprint(amount)})
					method := "swapExactIn"
					limit := new(big.Int)
					if !exactIn {
						method = "swapExactOut"
						limit = new(big.Int).Lsh(big.NewInt(1), 128)
					}
					signature := method + "(((uint8,(address,address,uint24,int24,address),bool,address,address,bytes)[],uint256,uint256,address,uint256))"
					input := append(pxPoolCalldata(signature, 32, 160, amount, limit, f.sender, uint64(1900000000)), pxEvoRoute(pool, direction)...)
					_, logs, err := f.execute(t, f.provider(2), &f.router, input, true, false)
					require.NoError(t, err, "%s pool %d", method, index)
					var swap *ethtypes.Log
					for _, log := range logs {
						if log.Address == f.manager && len(log.Topics) == 3 && log.Topics[1].Hex() == pool["id"] {
							swap = log
							break
						}
					}
					require.NotNil(t, swap)
					signed := func(word []byte) *big.Int {
						n := new(big.Int).SetBytes(word)
						if word[0]&128 != 0 {
							n.Sub(n, new(big.Int).Lsh(big.NewInt(1), 256))
						}
						return n
					}
					a0, a1 := signed(swap.Data[:32]), signed(swap.Data[32:64])
					if !direction {
						a0, a1 = a1, a0
					}
					require.Equal(t, new(big.Int).Neg(a0).String(), quote["amountIn"])
					require.Equal(t, a1.String(), quote["amountOut"])
					if pool["class"] == "cl" {
						require.Equal(t, float64(3000), quote["feePips"])
						sqrt := new(big.Int).SetBytes(swap.Data[64:96])
						price := new(big.Int).Mul(sqrt, sqrt)
						price.Mul(price, big.NewInt(1000000000000000000)).Rsh(price, 192)
						require.Equal(t, price.String(), quote["marginalAfterWad"])
					} else {
						require.Equal(t, float64(new(big.Int).SetBytes(swap.Data[160:192]).Uint64()), quote["feePips"])
						require.Equal(t, new(big.Int).SetBytes(swap.Data[128:160]).String(), quote["marginalAfterWad"])
					}
					require.Equal(t, pool, pxPoolsCall(t, c, "px_getPools")["pools"].([]interface{})[index], "quoting must discard all writes")
				}
			}
		}
		var raw hexutil.Bytes
		require.NoError(t, c.CallContext(t.Context(), &raw, "eth_getStorageAt", f.quoter.Hex(), "0x0", "latest"))
		require.Equal(t, common.Hash{}.Bytes(), []byte(raw))
	}
	// Restarting readers recovers discovery from the persisted log index.
	for _, c := range f.clients(t, config) {
		require.Len(t, pxPoolsCall(t, c, "px_getPools")["pools"], 8)
	}
	config.StartBlock = 2
	for _, c := range f.clients(t, config) {
		require.Empty(t, pxPoolsCall(t, c, "px_getPools")["pools"])
		pxRootError(t, c, -32001, "pool_read_unavailable", "px_getPool", f.entries[0].Topics[1].Hex())
	}
	config.StartBlock = 3
	for _, c := range f.clients(t, config) {
		require.Empty(t, pxPoolsCall(t, c, "px_getPools")["pools"])
	}
	config.StartBlock = 1
	config.Manager = common.HexToAddress("0x1234").Hex()
	for _, c := range f.clients(t, config) {
		require.Empty(t, pxPoolsCall(t, c, "px_getPools")["pools"])
	}
}

func TestPxPoolsAbsentConfigurationAndParams(t *testing.T) {
	h := newPxRootAccountHarness(t)
	id := common.HexToHash("0x1234").Hex()
	for _, c := range h.clients {
		pxRootError(t, c, -32001, "pools_manager_not_configured", "px_getPools")
		pxRootError(t, c, -32001, "pools_manager_not_configured", "px_getPool", id)
		params := map[string]interface{}{"poolId": id, "zeroForOne": true, "exactIn": true, "amount": "100"}
		pxRootError(t, c, -32001, "pools_quoter_not_configured", "px_quotePool", params)
		for _, value := range []interface{}{"", "-1", "+1", "01", "0x10", "1.2", "0", new(big.Int).Lsh(big.NewInt(1), 256).String(), 123, nil} {
			params["amount"] = value
			pxRootError(t, c, -32602, "", "px_quotePool", params)
		}
		params["amount"] = "100"
		for _, field := range []string{"poolId", "zeroForOne", "exactIn"} {
			old := params[field]
			delete(params, field)
			pxRootError(t, c, -32602, "", "px_quotePool", params)
			params[field] = old
		}
		for _, bad := range []interface{}{nil, "0x01", "", id[2:], "0x" + string(bytes.Repeat([]byte{'z'}, 64)), 1} {
			pxRootError(t, c, -32602, "", "px_getPool", bad)
		}
		pxRootError(t, c, -32602, "", "px_getPool", id, "extra")
	}
}

func TestPxPoolsCatalogue(t *testing.T) {
	raw, err := os.ReadFile("px_route_catalogue.json")
	require.NoError(t, err)
	type routeCatalogue struct {
		Routes []struct{ Method, Service, Path, Transport string }
	}
	var catalogue routeCatalogue
	require.NoError(t, json.Unmarshal(raw, &catalogue))
	check := func(catalogue routeCatalogue) {
		for _, method := range pxPoolMethods {
			count := 0
			for _, route := range catalogue.Routes {
				if route.Method == method {
					count++
					require.Equal(t, "node_rpc", route.Service)
					require.Equal(t, "/", route.Path)
					require.Equal(t, "json-rpc", route.Transport)
				}
			}
			require.Equal(t, 1, count, method)
		}
	}
	check(catalogue)
	h := newPxRootAccountHarness(t)
	for _, c := range h.clients {
		var served routeCatalogue
		require.NoError(t, c.CallContext(t.Context(), &served, "px_getRouteCatalogue"))
		check(served)
		require.Equal(t, catalogue, served)
	}
}

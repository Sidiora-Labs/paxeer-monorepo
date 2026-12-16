package evmrpc

import (
	"bytes"
	"context"
	"encoding/hex"
	"errors"
	"math/big"
	"sort"
	"strings"
	"time"

	"github.com/Sidiora-Labs/Paxeer-X-Network/rpc/config"
	"github.com/ethereum/go-ethereum/accounts/abi"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/common/hexutil"
	"github.com/ethereum/go-ethereum/core"
	"github.com/ethereum/go-ethereum/core/tracing"
	ethtypes "github.com/ethereum/go-ethereum/core/types"
	"github.com/ethereum/go-ethereum/core/vm"
	"github.com/ethereum/go-ethereum/crypto"
	"github.com/ethereum/go-ethereum/eth/filters"
	"github.com/ethereum/go-ethereum/export"
	"github.com/ethereum/go-ethereum/rpc"
)

type pxPoolsAPI struct {
	account *pxAccountAPI
	config  config.PoolsConfig
	logs    *LogFetcher
}

// Static tuple outputs have the same encoding as their flattened fields.
var pxPoolsABI = mustPxABI(`[
{"type":"function","name":"poolClass","inputs":[{"type":"bytes32"}],"outputs":[{"type":"uint8"}]},
{"type":"function","name":"getSlot0","inputs":[{"type":"bytes32"}],"outputs":[{"type":"uint160"},{"type":"int24"},{"type":"uint24"}]},
{"type":"function","name":"getLiquidity","inputs":[{"type":"bytes32"}],"outputs":[{"type":"uint128"}]},
{"type":"function","name":"extsload","inputs":[{"type":"bytes32"}],"outputs":[{"type":"bytes32"}]},
{"type":"function","name":"previewOracleState","inputs":[{"type":"bytes32"}],"outputs":[{"name":"reserveBase","type":"uint128"},{"name":"reserveQuote","type":"uint128"},{"name":"refBase","type":"uint128"},{"name":"refQuote","type":"uint128"},{"name":"totalShares","type":"uint128"},{"name":"anchorWad","type":"uint256"},{"name":"lastPriceWad","type":"uint256"},{"name":"pendingPriceWad","type":"uint256"},{"name":"emaPriceWad","type":"uint256"},{"name":"lastBaseTimestampMs","type":"uint64"},{"name":"lastQuoteTimestampMs","type":"uint64"},{"name":"lastReanchorMs","type":"uint64"},{"name":"emaUpdatedMs","type":"uint64"},{"name":"sigma2Wad","type":"uint64"},{"name":"kEffWad","type":"uint64"},{"name":"toxicQStartWad","type":"int64"},{"name":"toxicWindowStartMs","type":"uint64"},{"name":"blockNumberUsed","type":"uint64"},{"name":"blockValueUsed","type":"uint128"},{"name":"windowId","type":"uint64"},{"name":"windowValueUsed","type":"uint128"},{"name":"mode","type":"uint8"},{"name":"confirmCount","type":"uint8"},{"name":"okCount","type":"uint8"},{"name":"previewMode","type":"uint8"},{"name":"reason","type":"uint8"}]},
{"type":"function","name":"quoteExactIn","inputs":[{"name":"route","type":"tuple[]","components":[{"name":"kind","type":"uint8"},{"name":"key","type":"tuple","components":[{"name":"currency0","type":"address"},{"name":"currency1","type":"address"},{"name":"fee","type":"uint24"},{"name":"tickSpacing","type":"int24"},{"name":"hooks","type":"address"}]},{"name":"zeroForOne","type":"bool"},{"name":"tokenIn","type":"address"},{"name":"tokenOut","type":"address"},{"name":"data","type":"bytes"}]},{"type":"uint256"}],"outputs":[{"type":"uint256"},{"type":"uint256[]"},{"type":"uint256"}]},
{"type":"function","name":"quoteExactOut","inputs":[{"name":"route","type":"tuple[]","components":[{"name":"kind","type":"uint8"},{"name":"key","type":"tuple","components":[{"name":"currency0","type":"address"},{"name":"currency1","type":"address"},{"name":"fee","type":"uint24"},{"name":"tickSpacing","type":"int24"},{"name":"hooks","type":"address"}]},{"name":"zeroForOne","type":"bool"},{"name":"tokenIn","type":"address"},{"name":"tokenOut","type":"address"},{"name":"data","type":"bytes"}]},{"type":"uint256"}],"outputs":[{"type":"uint256"},{"type":"uint256[]"},{"type":"uint256"}]},
{"type":"error","name":"QuoteResult","inputs":[{"type":"uint256"},{"type":"uint256[]"}]},
{"type":"event","name":"Initialize","inputs":[{"name":"id","type":"bytes32","indexed":true},{"name":"currency0","type":"address","indexed":true},{"name":"currency1","type":"address","indexed":true},{"name":"fee","type":"uint24","indexed":false},{"name":"tickSpacing","type":"int24","indexed":false},{"name":"hooks","type":"address","indexed":false},{"name":"sqrtPriceX96","type":"uint160","indexed":false},{"name":"tick","type":"int24","indexed":false}]},
{"type":"event","name":"OraclePoolInitialized","inputs":[{"name":"id","type":"bytes32","indexed":true},{"name":"base","type":"address","indexed":true},{"name":"quote","type":"address","indexed":true},{"name":"baseMarket","type":"uint64","indexed":false},{"name":"quoteMarket","type":"uint64","indexed":false},{"name":"curve","type":"address","indexed":false},{"name":"series","type":"uint24","indexed":false}]},
{"type":"event","name":"Swap","inputs":[{"name":"id","type":"bytes32","indexed":true},{"name":"sender","type":"address","indexed":true},{"name":"amount0","type":"int128","indexed":false},{"name":"amount1","type":"int128","indexed":false},{"name":"sqrtPriceX96","type":"uint160","indexed":false},{"name":"liquidity","type":"uint128","indexed":false},{"name":"tick","type":"int24","indexed":false},{"name":"fee","type":"uint24","indexed":false}]},
{"type":"event","name":"OracleSwap","inputs":[{"name":"id","type":"bytes32","indexed":true},{"name":"sender","type":"address","indexed":true},{"name":"amount0","type":"int128","indexed":false},{"name":"amount1","type":"int128","indexed":false},{"name":"oraclePriceWad","type":"uint256","indexed":false},{"name":"anchorWad","type":"uint256","indexed":false},{"name":"marginalAfterWad","type":"uint256","indexed":false},{"name":"feePips","type":"uint32","indexed":false},{"name":"mode","type":"uint8","indexed":false},{"name":"roundTimestampMs","type":"uint64","indexed":false}]}
]`)

type pxPoolKey struct {
	Currency0   common.Address
	Currency1   common.Address
	Fee         *big.Int
	TickSpacing *big.Int
	Hooks       common.Address
}

type pxPoolHop struct {
	Kind       uint8
	Key        pxPoolKey
	ZeroForOne bool
	TokenIn    common.Address
	TokenOut   common.Address
	Data       []byte
}

type pxPoolEntry struct {
	id  [32]byte
	key pxPoolKey
}

type pxPoolsPageParams struct {
	Cursor string  `json:"cursor"`
	Limit  *uint64 `json:"limit"`
}

type pxPoolQuoteParams struct {
	PoolID     string `json:"poolId"`
	ZeroForOne *bool  `json:"zeroForOne"`
	ExactIn    *bool  `json:"exactIn"`
	Amount     string `json:"amount"`
}

type pxPoolsPage struct {
	Pools []map[string]interface{} `json:"pools"`
	Next  *string                  `json:"next"`
}

type pxPoolQuote struct {
	AmountIn         string `json:"amountIn"`
	AmountOut        string `json:"amountOut"`
	FeePips          uint64 `json:"feePips"`
	MarginalAfterWad string `json:"marginalAfterWad"`
}

func pxPoolID(value string) ([32]byte, error) {
	var id [32]byte
	if len(value) != 66 || !strings.HasPrefix(value, "0x") {
		return id, pxInvalidParams()
	}
	b, err := hex.DecodeString(value[2:])
	if err != nil {
		return id, pxInvalidParams()
	}
	copy(id[:], b)
	return id, nil
}

func pxPoolDecimal(value string) (*big.Int, error) {
	if value == "" || len(value) > 78 || (len(value) > 1 && value[0] == '0') {
		return nil, pxInvalidParams()
	}
	for _, c := range value {
		if c < '0' || c > '9' {
			return nil, pxInvalidParams()
		}
	}
	n, ok := new(big.Int).SetString(value, 10)
	if !ok || n.BitLen() > 256 {
		return nil, pxInvalidParams()
	}
	return n, nil
}

func (a *pxPoolsAPI) manager() (common.Address, error) {
	if a.config.Manager == "" {
		return common.Address{}, pxUnavailable("pools_manager_not_configured")
	}
	return common.HexToAddress(a.config.Manager), nil
}

func (a *pxPoolsAPI) read(ctx context.Context, height int64, address common.Address, method string, args ...interface{}) ([]interface{}, error) {
	values, err := a.account.call(ctx, height, address, pxPoolsABI, method, args...)
	if err != nil {
		return nil, pxUnavailable("pool_read_unavailable")
	}
	return values, nil
}

func (a *pxPoolsAPI) GetPools(ctx context.Context, params *pxPoolsPageParams) (result *pxPoolsPage, returnErr error) {
	start := time.Now()
	defer func() {
		recordMetricsWithError(ctx, "px_getPools", a.account.state.connectionType, start, returnErr, recover())
	}()
	cursor, limit := new(big.Int), uint64(50)
	if params != nil {
		if params.Cursor != "" {
			var err error
			cursor, err = pxPoolDecimal(params.Cursor)
			if err != nil {
				return nil, err
			}
		}
		if params.Limit != nil {
			limit = *params.Limit
		}
	}
	if limit == 0 || limit > 100 {
		return nil, pxInvalidParams()
	}
	manager, err := a.manager()
	if err != nil {
		return nil, err
	}
	height, err := a.account.height(ctx)
	if err != nil {
		return nil, err
	}
	entries, err := a.entries(ctx, height, manager)
	if err != nil {
		return nil, err
	}
	count := new(big.Int).SetUint64(uint64(len(entries)))
	if cursor.Cmp(count) > 0 {
		return nil, pxInvalidParams()
	}
	result = &pxPoolsPage{Pools: make([]map[string]interface{}, 0)}
	for uint64(len(result.Pools)) < limit && cursor.Cmp(count) < 0 {
		pool, err := a.pool(ctx, height, manager, entries[cursor.Uint64()], false)
		if err != nil {
			return nil, err
		}
		result.Pools = append(result.Pools, pool)
		cursor.Add(cursor, big.NewInt(1))
	}
	if cursor.Cmp(count) < 0 {
		result.Next = pxString(cursor.String())
	}
	return result, nil
}

func (a *pxPoolsAPI) GetPool(ctx context.Context, poolID string) (result map[string]interface{}, returnErr error) {
	start := time.Now()
	defer func() {
		recordMetricsWithError(ctx, "px_getPool", a.account.state.connectionType, start, returnErr, recover())
	}()
	id, err := pxPoolID(poolID)
	if err != nil {
		return nil, err
	}
	manager, err := a.manager()
	if err != nil {
		return nil, err
	}
	height, err := a.account.height(ctx)
	if err != nil {
		return nil, err
	}
	entry, err := a.entry(ctx, height, manager, id)
	if err != nil {
		return nil, err
	}
	return a.pool(ctx, height, manager, entry, true)
}

func (a *pxPoolsAPI) entries(ctx context.Context, height int64, manager common.Address) ([]pxPoolEntry, error) {
	entries := make([]pxPoolEntry, 0)
	seen := make(map[[32]byte]bool)
	start := a.config.StartBlock
	if start == 0 {
		start = 1
	}
	if start > height {
		return entries, nil
	}
	chunk := int64(1000)
	if a.logs.filterConfig.maxBlock > 0 && a.logs.filterConfig.maxBlock < chunk {
		chunk = a.logs.filterConfig.maxBlock
	}
	for start <= height {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		end := height
		if height-start >= chunk {
			end = start + chunk - 1
		}
		logs, _, err := a.logs.GetLogsByFilters(ctx, filters.FilterCriteria{
			FromBlock: big.NewInt(start), ToBlock: big.NewInt(end), Addresses: []common.Address{manager},
			Topics: [][]common.Hash{{pxPoolsABI.Events["Initialize"].ID, pxPoolsABI.Events["OraclePoolInitialized"].ID}},
		}, 0)
		if err != nil {
			return nil, pxUnavailable("pool_logs_unavailable")
		}
		sort.SliceStable(logs, func(i, j int) bool {
			if logs[i].BlockNumber != logs[j].BlockNumber {
				return logs[i].BlockNumber < logs[j].BlockNumber
			}
			if logs[i].TxIndex != logs[j].TxIndex {
				return logs[i].TxIndex < logs[j].TxIndex
			}
			return logs[i].Index < logs[j].Index
		})
		for _, log := range logs {
			if log.Removed || log.Address != manager || len(log.Topics) != 4 {
				return nil, pxUnavailable("invalid_pool_response")
			}
			event := pxPoolsABI.Events["Initialize"]
			oracle := log.Topics[0] == pxPoolsABI.Events["OraclePoolInitialized"].ID
			if oracle {
				event = pxPoolsABI.Events["OraclePoolInitialized"]
			}
			fields, err := pxDecode(abi.Method{Outputs: event.Inputs.NonIndexed()}, log.Data)
			if err != nil {
				return nil, pxUnavailable("invalid_pool_response")
			}
			entry := pxPoolEntry{id: log.Topics[1], key: pxPoolKey{
				Currency0: common.BytesToAddress(log.Topics[2].Bytes()), Currency1: common.BytesToAddress(log.Topics[3].Bytes()),
			}}
			if oracle {
				// Oracle initialization indexes base/quote, while PoolKey always
				// orders currencies by address.
				if bytes.Compare(entry.key.Currency0[:], entry.key.Currency1[:]) > 0 {
					entry.key.Currency0, entry.key.Currency1 = entry.key.Currency1, entry.key.Currency0
				}
				entry.key.Fee = new(big.Int).Or(fields[3].(*big.Int), big.NewInt(0x800000))
				entry.key.TickSpacing = new(big.Int)
			} else {
				entry.key.Fee, entry.key.TickSpacing, entry.key.Hooks = fields[0].(*big.Int), fields[1].(*big.Int), fields[2].(common.Address)
			}
			keyABI := pxPoolsABI.Methods["quoteExactIn"].Inputs[0].Type.Elem.TupleElems[1]
			encoded, err := (abi.Arguments{{Type: *keyABI}}).Pack(entry.key)
			if err != nil || crypto.Keccak256Hash(encoded) != common.Hash(entry.id) {
				return nil, pxUnavailable("invalid_pool_response")
			}
			if !seen[entry.id] {
				entries = append(entries, entry)
				seen[entry.id] = true
			}
		}
		if end == height {
			break
		}
		start = end + 1
	}
	return entries, nil
}

func (a *pxPoolsAPI) entry(ctx context.Context, height int64, manager common.Address, id [32]byte) (pxPoolEntry, error) {
	entries, err := a.entries(ctx, height, manager)
	if err != nil {
		return pxPoolEntry{}, err
	}
	for _, entry := range entries {
		if entry.id == id {
			return entry, nil
		}
	}
	return pxPoolEntry{}, pxUnavailable("pool_read_unavailable")
}

func (a *pxPoolsAPI) pool(ctx context.Context, height int64, manager common.Address, entry pxPoolEntry, detail bool) (map[string]interface{}, error) {
	id, key := entry.id, entry.key
	class, err := a.read(ctx, height, manager, "poolClass", id)
	if err != nil {
		return nil, err
	}
	poolClass := class[0].(uint8)
	spacing := key.TickSpacing.Int64()
	if poolClass > 1 || (poolClass == 1) != (spacing == 0) {
		return nil, pxUnavailable("invalid_pool_response")
	}
	result := map[string]interface{}{
		"id": common.Hash(id).Hex(), "class": "cl", "currency0": key.Currency0.Hex(), "currency1": key.Currency1.Hex(),
		"fee": key.Fee.Uint64(), "tickSpacing": spacing, "hooks": key.Hooks.Hex(), "mode": nil,
	}
	if poolClass == 0 {
		slot, err := a.read(ctx, height, manager, "getSlot0", id)
		if err != nil {
			return nil, err
		}
		liquidity, err := a.read(ctx, height, manager, "getLiquidity", id)
		if err != nil {
			return nil, err
		}
		result["sqrtPriceX96"], result["liquidity"] = slot[0].(*big.Int).String(), liquidity[0].(*big.Int).String()
		return result, nil
	}
	state, err := a.read(ctx, height, manager, "previewOracleState", id)
	if err != nil {
		return nil, err
	}
	mode := state[21].(uint8)
	if mode > 3 || state[24].(uint8) != mode || state[25].(uint8) > 11 {
		return nil, pxUnavailable("invalid_pool_response")
	}
	// Oracle config is the first mapping in the manager's oracle namespace.
	namespace := common.HexToHash("0x7f5c7988cf5f0df7539cc186177b8dc3ad4913e9a621654ed6a6e43d91ad9041")
	configSlot := crypto.Keccak256Hash(id[:], namespace[:])
	config, err := a.read(ctx, height, manager, "extsload", [32]byte(configSlot))
	if err != nil {
		return nil, err
	}
	baseIsCurrency0 := config[0].([32]byte)[31]
	if baseIsCurrency0 > 1 {
		return nil, pxUnavailable("invalid_pool_response")
	}
	reserves := []string{state[0].(*big.Int).String(), state[1].(*big.Int).String()}
	if baseIsCurrency0 == 0 {
		reserves[0], reserves[1] = reserves[1], reserves[0]
	}
	result["class"], result["mode"] = "oracle", []string{"normal", "aging", "fallback", "halted"}[mode]
	result["reserves"], result["anchorWad"] = reserves, state[5].(*big.Int).String()
	if detail {
		oracle := make(map[string]interface{}, len(state)+1)
		for i, field := range pxPoolsABI.Methods["previewOracleState"].Outputs {
			if field.Name == "previewMode" {
				continue
			}
			switch value := state[i].(type) {
			case *big.Int:
				oracle[field.Name] = value.String()
			case uint64:
				if strings.HasSuffix(field.Name, "Wad") {
					oracle[field.Name] = new(big.Int).SetUint64(value).String()
				} else {
					oracle[field.Name] = value
				}
			case int64:
				oracle[field.Name] = big.NewInt(value).String()
			default:
				oracle[field.Name] = value
			}
		}
		oracle["baseIsCurrency0"] = baseIsCurrency0 == 1
		result["oracle"] = oracle
	}
	return result, nil
}

func (a *pxPoolsAPI) QuotePool(ctx context.Context, params pxPoolQuoteParams) (result *pxPoolQuote, returnErr error) {
	start := time.Now()
	defer func() {
		recordMetricsWithError(ctx, "px_quotePool", a.account.state.connectionType, start, returnErr, recover())
	}()
	id, err := pxPoolID(params.PoolID)
	if err != nil {
		return nil, err
	}
	amount, err := pxPoolDecimal(params.Amount)
	if err != nil || amount.Sign() == 0 || params.ZeroForOne == nil || params.ExactIn == nil {
		return nil, pxInvalidParams()
	}
	if a.config.Quoter == "" {
		return nil, pxUnavailable("pools_quoter_not_configured")
	}
	height, err := a.account.height(ctx)
	if err != nil {
		return nil, err
	}
	manager, err := a.manager()
	if err != nil {
		return nil, err
	}
	entry, err := a.entry(ctx, height, manager, id)
	if err != nil {
		return nil, err
	}
	method := "quoteExactIn"
	if !*params.ExactIn {
		method = "quoteExactOut"
	}
	hop := pxPoolHop{Key: entry.key, ZeroForOne: *params.ZeroForOne, TokenIn: entry.key.Currency0, TokenOut: entry.key.Currency1, Data: []byte{}}
	if !hop.ZeroForOne {
		hop.TokenIn, hop.TokenOut = hop.TokenOut, hop.TokenIn
	}
	data, err := pxPoolsABI.Pack(method, []pxPoolHop{hop}, amount)
	if err != nil {
		return nil, pxUnavailable("pool_read_unavailable")
	}
	simulation := a.account.simulation
	if simulation.requestLimiter != nil {
		if !simulation.requestLimiter.TryAcquire(1) {
			return nil, pxUnavailable("pool_read_unavailable")
		}
		defer simulation.requestLimiter.Release(1)
	}
	backend := &pxPoolQuoteBackend{Backend: simulation.backend, manager: manager, id: id}
	quoter := common.HexToAddress(a.config.Quoter)
	input := hexutil.Bytes(data)
	execution, err := export.DoCall(ctx, backend, export.TransactionArgs{To: &quoter, Data: &input},
		rpc.BlockNumberOrHashWithNumber(rpc.BlockNumber(height)), nil, nil, backend.RPCEVMTimeout(), backend.RPCGasCap())
	if err != nil || execution == nil {
		return nil, pxUnavailable("pool_read_unavailable")
	}
	quoteError := pxPoolsABI.Errors["QuoteResult"]
	payload := backend.quoteResult
	if execution.Err != nil {
		if !errors.Is(execution.Err, vm.ErrExecutionReverted) || len(execution.Revert()) < 4 || !bytes.Equal(execution.Revert()[:4], quoteError.ID[:4]) {
			return nil, pxUnavailable("pool_read_unavailable")
		}
		payload = execution.Revert()[4:]
	}
	values, err := pxDecode(abi.Method{Outputs: quoteError.Inputs}, payload)
	if err != nil {
		return nil, pxUnavailable("invalid_pool_response")
	}
	amounts := values[1].([]*big.Int)
	if len(amounts) != 1 || amounts[0].Cmp(values[0].(*big.Int)) != 0 {
		return nil, pxUnavailable("invalid_pool_response")
	}
	if execution.Err == nil {
		returned, err := pxDecode(pxPoolsABI.Methods[method], execution.Return())
		if err != nil || returned[0].(*big.Int).Cmp(values[0].(*big.Int)) != 0 {
			return nil, pxUnavailable("invalid_pool_response")
		}
		hops := returned[1].([]*big.Int)
		if len(hops) != 1 || hops[0].Cmp(amounts[0]) != 0 {
			return nil, pxUnavailable("invalid_pool_response")
		}
	}
	in, out := amount, values[0].(*big.Int)
	if !*params.ExactIn {
		in, out = out, in
	}
	if len(backend.swaps) != 1 {
		return nil, pxUnavailable("invalid_pool_response")
	}
	log := backend.swaps[0]
	event := pxPoolsABI.Events["Swap"]
	oracle := entry.key.TickSpacing.Sign() == 0
	if oracle {
		event = pxPoolsABI.Events["OracleSwap"]
	}
	if log.Topics[0] != event.ID {
		return nil, pxUnavailable("invalid_pool_response")
	}
	swap, err := pxDecode(abi.Method{Outputs: event.Inputs.NonIndexed()}, log.Data)
	if err != nil {
		return nil, pxUnavailable("invalid_pool_response")
	}
	deltaIn, deltaOut := swap[0].(*big.Int), swap[1].(*big.Int)
	if !hop.ZeroForOne {
		deltaIn, deltaOut = deltaOut, deltaIn
	}
	if entry.key.Hooks == (common.Address{}) && (new(big.Int).Neg(deltaIn).Cmp(in) != 0 || deltaOut.Cmp(out) != 0) {
		return nil, pxUnavailable("invalid_pool_response")
	}
	var fee uint64
	var marginal *big.Int
	if oracle {
		fee, marginal = uint64(swap[5].(uint32)), swap[4].(*big.Int)
	} else {
		fee = swap[5].(*big.Int).Uint64()
		sqrt := swap[2].(*big.Int)
		marginal = new(big.Int).Mul(sqrt, sqrt)
		marginal.Mul(marginal, big.NewInt(1_000_000_000_000_000_000)).Rsh(marginal, 192)
	}
	if fee > 100000 {
		return nil, pxUnavailable("invalid_pool_response")
	}
	return &pxPoolQuote{AmountIn: in.String(), AmountOut: out.String(), FeePips: fee, MarginalAfterWad: marginal.String()}, nil
}

// The quoter rolls its swap back. Observe its internal result and manager log
// before rollback, while retaining the normal simulation limits and head state.
type pxPoolQuoteBackend struct {
	*Backend
	manager     common.Address
	id          [32]byte
	quoteResult []byte
	swaps       []*ethtypes.Log
}

func (b *pxPoolQuoteBackend) GetEVM(ctx context.Context, msg *core.Message, state vm.StateDB, header *ethtypes.Header, config *vm.Config, block *vm.BlockContext) *vm.EVM {
	hooks := &tracing.Hooks{
		OnExit: func(_ int, output []byte, _ uint64, err error, _ bool) {
			id := pxPoolsABI.Errors["QuoteResult"].ID
			if errors.Is(err, vm.ErrExecutionReverted) && len(output) >= 4 && bytes.Equal(output[:4], id[:4]) {
				b.quoteResult = bytes.Clone(output[4:])
			}
		},
		OnLog: func(log *ethtypes.Log) {
			if log.Address == b.manager && len(log.Topics) == 3 && log.Topics[1] == common.Hash(b.id) &&
				(log.Topics[0] == pxPoolsABI.Events["Swap"].ID || log.Topics[0] == pxPoolsABI.Events["OracleSwap"].ID) {
				b.swaps = append(b.swaps, log)
			}
		},
	}
	state.(interface{ SetLogger(*tracing.Hooks) }).SetLogger(hooks)
	cfg := *config
	cfg.Tracer = hooks
	return b.Backend.GetEVM(ctx, msg, state, header, &cfg, block)
}

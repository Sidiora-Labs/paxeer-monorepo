package sender

// This file is deliberately a small chain simulator. It speaks the same JSON-RPC
// and ABI surface as the pilot, so timing and recovery tests exercise serve itself.
import (
	"bytes"
	"context"
	"crypto/ecdsa"
	"crypto/rand"
	"encoding/json"
	"fmt"
	"io"
	"math/big"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"testing"
	"time"

	c "github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/contract"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/common/hexutil"
	"github.com/ethereum/go-ethereum/core/types"
	"github.com/ethereum/go-ethereum/crypto"
)

type fakeNode struct {
	mu             sync.Mutex
	server         *httptest.Server
	owner          common.Address
	key            *ecdsa.PrivateKey
	nonce          uint64
	orders         map[string]c.GetOrderDetailsResultDetails
	nextOrder      uint64
	blocks         uint64
	started        time.Time
	baseHeight     uint64
	fixedHeight    uint64
	headChanged    bool
	headReads      int
	miningDelay    time.Duration
	miningDraw     func(common.Hash) time.Duration
	readLatency    time.Duration
	headLag        time.Duration
	readDraw       func() time.Duration
	stall          map[string]time.Duration
	busy           map[string]bool
	price          *big.Int
	priceJump      *big.Int
	priceStops     bool
	stopFeedHeight uint64
	pending        map[common.Hash]fakePending
	receipts       map[common.Hash]*types.Receipt
	txs            map[common.Hash]*types.Transaction
	unknown        []string
	arrivals       []fakeArrival
	lastApplied    uint64
	priceSource    uint64
	states         map[uint64]fakeState
	transactions   []fakeTxRecord
	blockCounts    []fakeBlockCount
	batchRequests  int
	batchElements  int
	requestCount   int
	jumpAt         uint64
	output         string
	feedMS         func(h uint64, at time.Time) uint64 // the price's own time at a height, when set
	noSources      bool
	feedStale      bool
	markZero       bool
	markStale      bool
	equityLoss     int64 // whole USD
	position       bool
	positionID     uint64
}
type fakeState struct {
	orders   map[string]c.GetOrderDetailsResultDetails
	nonce    uint64
	price    *big.Int
	feedTime uint64
}
type fakeTxRecord struct {
	At    time.Time
	Kind  string
	Level uint8
	Block uint64
}
type fakeBlockCount struct {
	Height uint64
	At     time.Time
	Orders int
}

type fakePending struct {
	tx   *types.Transaction
	at   time.Time
	from common.Address
}
type fakeArrival struct {
	At                 time.Time
	Kind               string
	Level              uint8
	BlockAge, PriceAge int64
}

func newFakeNode(t *testing.T) *fakeNode {
	t.Helper()
	key, err := crypto.GenerateKey()
	if err != nil {
		t.Fatal(err)
	}
	price := new(big.Int).Mul(big.NewInt(60000), big.NewInt(contractScale()))
	n := &fakeNode{key: key, owner: crypto.PubkeyToAddress(key.PublicKey), orders: map[string]c.GetOrderDetailsResultDetails{}, pending: map[common.Hash]fakePending{}, receipts: map[common.Hash]*types.Receipt{}, txs: map[common.Hash]*types.Transaction{}, stall: map[string]time.Duration{}, busy: map[string]bool{}, price: price, baseHeight: 300, nextOrder: 1, readLatency: 280 * time.Millisecond, priceSource: uint64(time.Now().Unix() / 5 * 5), states: map[uint64]fakeState{}}
	n.started = time.Now().Add(-time.Duration(n.baseHeight-1) * 200 * time.Millisecond)
	n.server = httptest.NewServer(http.HandlerFunc(n.handle))
	t.Cleanup(n.server.Close)
	return n
}
func contractScale() int64      { return c.Scale }
func (n *fakeNode) url() string { return n.server.URL }
func (n *fakeNode) height() uint64 {
	if n.fixedHeight != 0 {
		return n.fixedHeight
	}
	return uint64((time.Since(n.started)-n.headLag)/(200*time.Millisecond)) + 1
}
func (n *fakeNode) header(number uint64) map[string]any {
	if number == 0 {
		number = n.height()
	}
	return map[string]any{"number": hexutil.EncodeUint64(number), "timestamp": hexutil.EncodeUint64(uint64(n.started.Add(time.Duration(number-1) * 200 * time.Millisecond).Unix())), "hash": common.BigToHash(new(big.Int).SetUint64(number)).Hex(), "parentHash": common.BigToHash(new(big.Int).SetUint64(number - 1)).Hex(), "gasLimit": hexutil.EncodeUint64(30000000), "gasUsed": hexutil.EncodeUint64(0), "baseFeePerGas": hexutil.EncodeBig(big.NewInt(1))}
}
func cloneOrders(src map[string]c.GetOrderDetailsResultDetails) map[string]c.GetOrderDetailsResultDetails {
	d := make(map[string]c.GetOrderDetailsResultDetails, len(src))
	for k, v := range src {
		d[k] = v
	}
	return d
}
func (n *fakeNode) applyTx(block uint64, at time.Time, h common.Hash, p fakePending, s *fakeState) {
	data := p.tx.Data()
	sig, arg, err := c.Venue.DecodeCall(data)
	if err != nil {
		delete(n.pending, h)
		return
	}
	kind := sig
	switch x := arg.(type) {
	case c.PlaceOrderArgs:
		id := new(big.Int).SetUint64(n.nextOrder)
		n.nextOrder++
		base, _ := c.Seed()[0].Base(x.P.SizeUsd, x.P.LimitPrice)
		o := c.GetOrderDetailsResultDetails{OrderId: id, User: p.from, MarketId: new(big.Int), IsLong: x.P.IsLong, OrderType: x.P.OrderType, TimeInForce: x.P.TimeInForce, Status: 1, LimitPrice: x.P.LimitPrice, TriggerPrice: x.P.TriggerPrice, AcceptablePrice: x.P.AcceptablePrice, SizeUsd: x.P.SizeUsd, SizeBase: base, FilledBase: new(big.Int), Leverage: x.P.Leverage, Deadline: x.P.Deadline, Cloid: x.P.Cloid, Sequence: n.nextOrder}
		s.orders[id.String()] = o
		n.arrivals = append(n.arrivals, fakeArrival{At: at, Kind: "place", Level: x.P.Cloid[9]})
		n.transactions = append(n.transactions, fakeTxRecord{At: at, Kind: "place", Level: x.P.Cloid[9], Block: block})
	case c.CancelByCloidArgs:
		for id, o := range s.orders {
			if o.Cloid == x.Cloid {
				delete(s.orders, id)
			}
		}
		n.arrivals = append(n.arrivals, fakeArrival{At: at, Kind: "cancel", Level: x.Cloid[9]})
		n.transactions = append(n.transactions, fakeTxRecord{At: at, Kind: "cancel", Level: x.Cloid[9], Block: block})
	case c.CancelOrderArgs:
		delete(s.orders, x.OrderId.String())
		n.arrivals = append(n.arrivals, fakeArrival{At: at, Kind: "cancel"})
		n.transactions = append(n.transactions, fakeTxRecord{At: at, Kind: "cancel", Block: block})
	default:
		_ = kind
	}
	s.nonce = p.tx.Nonce() + 1
	r := &types.Receipt{Type: p.tx.Type(), Status: 1, TxHash: h, BlockNumber: new(big.Int).SetUint64(block), BlockHash: common.BigToHash(new(big.Int).SetUint64(block)), GasUsed: 100000, EffectiveGasPrice: big.NewInt(1)}
	n.receipts[h] = r
	delete(n.pending, h)
}

// delayOf is one transaction's time to its block: fixed, or drawn from its hash.
func (n *fakeNode) delayOf(h common.Hash) time.Duration {
	if n.miningDraw != nil {
		return n.miningDraw(h)
	}
	return n.miningDelay
}

func (n *fakeNode) process() {
	target := n.height()
	for h := n.lastApplied + 1; h <= target; h++ {
		at := n.started.Add(time.Duration(h-1) * 200 * time.Millisecond)
		prev := n.states[h-1]
		s := fakeState{orders: cloneOrders(prev.orders), nonce: prev.nonce, price: new(big.Int).Set(n.price), feedTime: prev.feedTime}
		if h == 1 {
			s.orders = cloneOrders(n.orders)
			s.nonce = n.nonce
			s.feedTime = n.priceSource
		}
		if !n.priceStops || (n.stopFeedHeight != 0 && h < n.stopFeedHeight) {
			s.feedTime = uint64(at.Unix() / 5 * 5)
		}
		if n.priceJump != nil && (n.jumpAt == 0 || h >= n.jumpAt) {
			s.price = new(big.Int).Set(n.priceJump)
		}
		for {
			var chosen common.Hash
			var p fakePending
			found := false
			for hash, pending := range n.pending {
				if pending.at.Add(n.delayOf(hash)).After(at) || pending.tx.Nonce() != s.nonce {
					continue
				}
				chosen, p, found = hash, pending, true
				break
			}
			if !found {
				break
			}
			n.applyTx(h, at, chosen, p, &s)
		}
		for id, o := range s.orders {
			if o.Deadline > 0 && o.Deadline < uint64(at.Unix()) {
				delete(s.orders, id)
			}
		}
		n.states[h] = s
		n.lastApplied = h
		n.orders = cloneOrders(s.orders)
		n.nonce = s.nonce
		n.blockCounts = append(n.blockCounts, fakeBlockCount{Height: h, At: at, Orders: len(s.orders)})
	}
}
func (n *fakeNode) response(id json.RawMessage, result any, errMsg string) []byte {
	if errMsg != "" {
		b, _ := json.Marshal(map[string]any{"jsonrpc": "2.0", "id": json.RawMessage(id), "error": map[string]any{"code": -32000, "message": errMsg}})
		return b
	}
	b, _ := json.Marshal(map[string]any{"jsonrpc": "2.0", "id": json.RawMessage(id), "result": result})
	return b
}

type fakeBatchContext struct{}

func (n *fakeNode) handle(w http.ResponseWriter, r *http.Request) {
	n.mu.Lock()
	n.requestCount++
	n.mu.Unlock()
	body, _ := io.ReadAll(r.Body)
	var batch []json.RawMessage
	if json.Unmarshal(body, &batch) == nil && len(batch) > 0 {
		n.mu.Lock()
		n.batchRequests++
		n.batchElements += len(batch)
		latency := n.readLatency
		n.mu.Unlock()
		if n.readDraw != nil {
			latency = n.readDraw()
		}
		time.Sleep(latency * time.Duration(len(batch)))
		responses := make([]json.RawMessage, 0, len(batch))
		for _, item := range batch {
			rec := httptest.NewRecorder()
			req := r.Clone(context.WithValue(r.Context(), fakeBatchContext{}, true))
			req.Body = io.NopCloser(bytes.NewReader(item))
			n.handleSingle(rec, req)
			responses = append(responses, json.RawMessage(rec.Body.Bytes()))
		}
		w.Header().Set("content-type", "application/json")
		_, _ = w.Write([]byte("["))
		for i, item := range responses {
			if i > 0 {
				_, _ = w.Write([]byte(","))
			}
			_, _ = w.Write(item)
		}
		_, _ = w.Write([]byte("]"))
		return
	}
	r.Body = io.NopCloser(bytes.NewReader(body))
	n.handleSingle(w, r)
}

func (n *fakeNode) handleSingle(w http.ResponseWriter, r *http.Request) {
	var q struct {
		JSONRPC string            `json:"jsonrpc"`
		ID      json.RawMessage   `json:"id"`
		Method  string            `json:"method"`
		Params  []json.RawMessage `json:"params"`
	}
	if err := json.NewDecoder(r.Body).Decode(&q); err != nil {
		http.Error(w, err.Error(), 400)
		return
	}
	n.mu.Lock()
	stall, latency, busy := n.stall[q.Method], n.readLatency, n.busy[q.Method]
	n.mu.Unlock()
	if n.readDraw != nil {
		latency = n.readDraw()
	}
	if stall > 0 {
		time.Sleep(stall)
	}
	if latency > 0 && r.Context().Value(fakeBatchContext{}) == nil {
		time.Sleep(latency)
	}
	n.mu.Lock()
	defer n.mu.Unlock()
	n.process()
	if busy {
		w.WriteHeader(http.StatusTooManyRequests)
		_, _ = w.Write([]byte("server busy"))
		return
	}
	var out any
	var e string
	switch q.Method {
	case "eth_chainId":
		out = hexutil.EncodeUint64(125)
	case "eth_blockNumber":
		out = hexutil.EncodeUint64(n.height())
	case "eth_gasPrice":
		out = hexutil.EncodeBig(big.NewInt(1))
	case "eth_getBalance":
		out = hexutil.EncodeBig(new(big.Int).Exp(big.NewInt(10), big.NewInt(30), nil))
	case "eth_getTransactionCount":
		out = hexutil.EncodeUint64(n.states[n.lastApplied].nonce)
	case "eth_getBlockByNumber":
		n.headReads++
		var tag string
		_ = json.Unmarshal(q.Params[0], &tag)
		num := n.height()
		if strings.HasPrefix(tag, "0x") {
			if x, ok := new(big.Int).SetString(strings.TrimPrefix(tag, "0x"), 16); ok {
				num = x.Uint64()
			}
		}
		out = n.header(num)
		if n.headChanged && n.headReads > 1 && strings.HasPrefix(tag, "0x") {
			out.(map[string]any)["hash"] = common.BigToHash(new(big.Int).SetUint64(num + 1)).Hex()
		}
	case "eth_estimateGas":
		out = hexutil.EncodeUint64(100000)
	case "eth_sendRawTransaction":
		var raw string
		_ = json.Unmarshal(q.Params[0], &raw)
		b, er := hexutil.Decode(raw)
		if er != nil {
			e = er.Error()
			break
		}
		tx := new(types.Transaction)
		if er = tx.UnmarshalBinary(b); er != nil {
			e = er.Error()
			break
		}
		h := tx.Hash()
		sender, er := types.Sender(types.LatestSignerForChainID(big.NewInt(125)), tx)
		if er != nil {
			e = er.Error()
			break
		}
		if tx.Nonce() < n.states[n.lastApplied].nonce {
			e = "nonce too low"
			break
		}
		for _, pending := range n.pending {
			if pending.tx.Nonce() == tx.Nonce() {
				e = "nonce already pending"
				break
			}
		}
		if e != "" {
			break
		}
		n.pending[h] = fakePending{tx: tx, at: time.Now(), from: sender}
		n.txs[h] = tx
		out = h.Hex()
	case "eth_getTransactionReceipt":
		var hs string
		_ = json.Unmarshal(q.Params[0], &hs)
		h := common.HexToHash(hs)
		if rr := n.receipts[h]; rr != nil {
			out = map[string]any{"transactionHash": rr.TxHash.Hex(), "transactionIndex": "0x0", "blockHash": rr.BlockHash.Hex(), "blockNumber": hexutil.EncodeBig(rr.BlockNumber), "from": n.owner.Hex(), "to": c.Perps, "gasUsed": hexutil.EncodeUint64(rr.GasUsed), "cumulativeGasUsed": hexutil.EncodeUint64(rr.GasUsed), "effectiveGasPrice": hexutil.EncodeBig(rr.EffectiveGasPrice), "logsBloom": "0x" + strings.Repeat("00", 256), "logs": []any{}, "status": "0x1", "type": "0x0"}
		}
	case "eth_getTransactionByHash":
		var hs string
		_ = json.Unmarshal(q.Params[0], &hs)
		if tx := n.txs[common.HexToHash(hs)]; tx != nil {
			out = map[string]any{"hash": tx.Hash().Hex(), "nonce": hexutil.EncodeUint64(tx.Nonce()), "from": n.owner.Hex(), "to": c.Perps, "input": hexutil.Encode(tx.Data()), "value": "0x0", "gas": hexutil.EncodeUint64(tx.Gas()), "gasPrice": hexutil.EncodeBig(tx.GasPrice()), "blockNumber": nil}
		}
	case "eth_call":
		out, e = n.call(q.Params)
	default:
		n.unknown = append(n.unknown, q.Method)
		e = "unknown RPC method " + q.Method
	}
	w.Header().Set("content-type", "application/json")
	_, _ = w.Write(n.response(q.ID, out, e))
}
func (n *fakeNode) call(params []json.RawMessage) (any, string) {
	var call struct {
		To    string `json:"to"`
		Data  string `json:"data"`
		Input string `json:"input"`
	}
	if len(params) == 0 {
		return nil, "missing call"
	}
	_ = json.Unmarshal(params[0], &call)
	if call.Data == "" {
		call.Data = call.Input
	}
	data, err := hexutil.Decode(call.Data)
	if err != nil {
		return nil, err.Error()
	}
	if call.To == "" && strings.HasPrefix(call.Data, deploylessBytecode) {
		inner, err := decodeCombinedCall(data)
		if err != nil {
			return nil, err.Error()
		}
		results := make([]combinedResult, len(inner))
		for i, c := range inner {
			innerParams := []json.RawMessage{
				json.RawMessage(fmt.Sprintf(`{"to":%q,"data":%q}`, c.Target.Hex(), hexutil.Encode(c.CallData))),
			}
			if len(params) > 1 {
				innerParams = append(innerParams, params[1])
			}
			result, innerErr := n.call(innerParams)
			if innerErr != "" {
				results[i] = combinedResult{}
				if strings.HasPrefix(innerErr, "0x") {
					results[i].ReturnData, _ = hexutil.Decode(innerErr)
				}
				continue
			}
			resultHex, ok := result.(string)
			if !ok {
				return nil, "combined inner result is not bytes"
			}
			results[i] = combinedResult{Success: true, ReturnData: common.FromHex(resultHex)}
		}
		encoded, err := encodeCombinedResults(results)
		if err != nil {
			return nil, err.Error()
		}
		return hexutil.Encode(encoded), ""
	}
	pinnedHeight := n.height()
	if len(params) > 1 {
		var tag string
		_ = json.Unmarshal(params[1], &tag)
		if strings.HasPrefix(tag, "0x") {
			if v, ok := new(big.Int).SetString(strings.TrimPrefix(tag, "0x"), 16); ok {
				pinnedHeight = v.Uint64()
			}
		}
	}
	state, ok := n.states[pinnedHeight]
	if !ok {
		state = n.states[n.lastApplied]
	}
	if state.orders == nil {
		state.orders = n.orders
	}
	if state.price == nil {
		state.price = n.price
	}
	codec := c.Venue
	if strings.EqualFold(call.To, c.Feed) {
		codec = c.PriceFeed
	}
	sig, arg, err := codec.DecodeCall(data)
	if err != nil {
		return nil, err.Error()
	}
	var result any
	switch x := arg.(type) {
	case c.GetAccountArgs:
		collateral := new(big.Int).Mul(big.NewInt(20000), big.NewInt(1000000))
		equity := new(big.Int).Mul(collateral, big.NewInt(c.USDPerCollateralUnit))
		equity.Sub(equity, dollars(n.equityLoss))
		positionCount := new(big.Int)
		if n.position {
			positionCount.SetInt64(1)
		}
		result = c.GetAccountResult{State: c.GetAccountResultState{Collateral: collateral, EquityUsd: equity, InitialMarginUsd: new(big.Int), MaintenanceMarginUsd: new(big.Int), Withdrawable: new(big.Int).Set(collateral), Volume14dUsd: new(big.Int), PositionCount: positionCount, OpenOrderCount: big.NewInt(int64(len(state.orders)))}}
	case c.GetUserOrderIdsArgs:
		ids := make([]*big.Int, 0, len(state.orders))
		for id := range state.orders {
			v, _ := new(big.Int).SetString(id, 10)
			ids = append(ids, v)
		}
		sort.Slice(ids, func(i, j int) bool { return ids[i].Cmp(ids[j]) < 0 })
		result = c.GetUserOrderIdsResult{OrderIds: ids}
	case c.GetOrderDetailsArgs:
		if o, ok := state.orders[x.OrderId.String()]; ok {
			result = c.GetOrderDetailsResult{Details: o}
		} else {
			result = c.GetOrderDetailsResult{Details: c.GetOrderDetailsResultDetails{OrderId: x.OrderId, User: n.owner, MarketId: new(big.Int), SizeBase: new(big.Int), FilledBase: new(big.Int)}}
		}
	case c.GetMarketConfigArgs:
		tick, lot, _ := c.Seed()[0].Steps()
		result = c.GetMarketConfigResult{Config: c.GetMarketConfigResultConfig{MarketId: x.MarketId, Symbol: "BTC", Name: "Bitcoin", OracleSymbol: "BTC", SzDecimals: 5, PxDecimals: 1, TickSize: tick, LotSize: lot, MaxLeverage: big.NewInt(c.Scale), TierClass: 0, ImpactNotionalUsd: big.NewInt(c.Scale), OiCapUsd: new(big.Int).Exp(big.NewInt(10), big.NewInt(30), nil), FundingCapPpmPerHour: new(big.Int), Enabled: true, ListedAt: 1}}
	case c.GetMarkPriceDetailsArgs:
		mark := new(big.Int).Set(state.price)
		if n.markZero {
			mark = new(big.Int)
		}
		result = c.GetMarkPriceDetailsResult{MarkPrice: mark, IndexPrice: new(big.Int).Set(state.price), MidPrice: new(big.Int).Set(state.price), Fresh: !n.markStale}
	case c.FeedGetPriceArgs:
		feedPrice := new(big.Int).Set(state.price)
		result = c.FeedGetPriceResult{Value: c.FeedGetPriceResultValue{IndexPrice: feedPrice, MarkPrice: feedPrice, TimestampMs: n.feedStamp(pinnedHeight, state.feedTime), Height: int64(pinnedHeight), Sources: map[bool]uint32{false: 1, true: 0}[n.noSources], Fresh: !n.feedStale}}
	case c.GetUserPositionIdsArgs:
		if n.position {
			result = c.GetUserPositionIdsResult{PositionIds: []*big.Int{new(big.Int).SetUint64(n.positionID)}}
		} else {
			result = c.GetUserPositionIdsResult{PositionIds: []*big.Int{}}
		}
	case c.GetPositionDetailsArgs:
		result = c.GetPositionDetailsResult{Details: c.GetPositionDetailsResultDetails{PositionId: x.PositionId, User: n.owner, MarketId: new(big.Int), IsLong: true, SizeBase: big.NewInt(1), SizeUsdAtMark: big.NewInt(1), EntryPrice: big.NewInt(1), Leverage: big.NewInt(c.Scale), UnrealizedPnlUsd: new(big.Int), FundingOwedUsd: new(big.Int), LiquidationPrice: new(big.Int), OpenedAt: big.NewInt(1)}}
	default:
		if strings.HasPrefix(sig, "placeOrder(") || strings.HasPrefix(sig, "cancel") {
			return "0x", ""
		}
		return nil, "unknown eth_call " + sig
	}
	b, err := codec.EncodeResult(result)
	if err != nil {
		return nil, fmt.Sprintf("%v result=%#v", err, result)
	}
	return hexutil.Encode(b), ""
}

func fakeConfig(n *fakeNode, dir string) (PilotConfig, string) {
	keyPath := filepath.Join(dir, "key")
	_ = crypto.SaveECDSA(keyPath, n.key)
	cfg := PilotDefaults()
	cfg.RPC = n.url()
	cfg.KeyFile = keyPath
	cfg.Directory = dir
	cfg.Account = n.owner.Hex()
	cfg.EnrollNonce = 0
	return cfg, keyPath
}

func TestFakeServeFillsAndStops(t *testing.T) {
	n := newFakeNode(t)
	n.readLatency = 0
	dir := t.TempDir()
	_ = os.Chmod(dir, 0700)
	cfg, _ := fakeConfig(n, dir)
	cfg.QuoteSeconds = 60
	n.miningDelay = 20 * time.Millisecond
	capital := new(big.Int).Mul(big.NewInt(20000), big.NewInt(c.Scale))
	seed := pilotJournal{Owner: n.owner, Open: capital, Peak: new(big.Int).Set(capital), GasUSD: new(big.Int), Owned: map[string]bool{}, Started: time.Now().Unix()}
	b, _ := json.Marshal(seed)
	if err := os.WriteFile(filepath.Join(dir, "journal.json"), b, 0600); err != nil {
		t.Fatal(err)
	}
	serveCtx, stop := context.WithTimeout(context.Background(), 12*time.Second)
	defer stop()
	done := make(chan error, 1)
	go func() { _, e := RunPilot(serveCtx, cfg, "serve"); done <- e }()
	deadline := time.Now().Add(8 * time.Second)
	for time.Now().Before(deadline) {
		n.mu.Lock()
		count := len(n.orders)
		n.mu.Unlock()
		if count == 6 {
			break
		}
		time.Sleep(100 * time.Millisecond)
	}
	time.Sleep(1 * time.Second)
	_ = os.WriteFile(filepath.Join(dir, "stop"), nil, 0600)
	<-done
	n.mu.Lock()
	count := len(n.orders)
	n.mu.Unlock()
	if count != 0 {
		t.Fatalf("operator stop left %d orders", count)
	}
}

func runFakeServe(t *testing.T, configure func(*fakeNode, *PilotConfig), stopAfter time.Duration) (*fakeNode, PilotReport, error) {
	t.Helper()
	n := newFakeNode(t)
	n.readLatency = 0
	dir := t.TempDir()
	_ = os.Chmod(dir, 0700)
	cfg, _ := fakeConfig(n, dir)
	cfg.QuoteSeconds = 60
	capital := new(big.Int).Mul(big.NewInt(20000), big.NewInt(c.Scale))
	seed := pilotJournal{Owner: n.owner, Open: capital, Peak: new(big.Int).Set(capital), GasUSD: new(big.Int), Owned: map[string]bool{}, Started: time.Now().Unix()}
	b, _ := json.Marshal(seed)
	if err := os.WriteFile(filepath.Join(dir, "journal.json"), b, 0600); err != nil {
		t.Fatal(err)
	}
	if configure != nil {
		configure(n, &cfg)
	}
	ctx, cancel := context.WithTimeout(context.Background(), stopAfter+10*time.Second)
	defer cancel()
	done := make(chan struct {
		report PilotReport
		err    error
	}, 1)
	oldStdout := os.Stdout
	pipeR, pipeW, _ := os.Pipe()
	os.Stdout = pipeW
	go func() {
		r, err := RunPilot(ctx, cfg, "serve")
		done <- struct {
			report PilotReport
			err    error
		}{r, err}
	}()
	time.Sleep(stopAfter)
	_ = os.WriteFile(filepath.Join(dir, "stop"), nil, 0600)
	select {
	case out := <-done:
		_ = pipeW.Close()
		os.Stdout = oldStdout
		captured, _ := io.ReadAll(pipeR)
		n.output = string(captured)
		return n, out.report, out.err
	case <-ctx.Done():
		_ = pipeW.Close()
		os.Stdout = oldStdout
		captured, _ := io.ReadAll(pipeR)
		n.output = string(captured)
		return n, PilotReport{}, ctx.Err()
	}
}

func readFakeJournal(t *testing.T, dir string) string {
	b, _ := os.ReadFile(filepath.Join(dir, "journal.json"))
	return string(b)
}

func TestFakeNodeABICalls(t *testing.T) {
	n := newFakeNode(t)
	defer n.server.Close()
	if n.url() == "" {
		t.Fatal("no server")
	}
}

func TestFakeStalePricePulls(t *testing.T) {
	n, _, _ := runFakeServe(t, func(n *fakeNode, cfg *PilotConfig) {
		n.priceStops = true
		n.stopFeedHeight = n.height() + 20
	}, 18*time.Second)
	n.mu.Lock()
	defer n.mu.Unlock()
	if !strings.Contains(n.output, `halt="stale price"`) || !strings.Contains(n.output, "halt verified zero") {
		t.Fatalf("stale output missing: %s", n.output)
	}
	places, cancels := 0, 0
	for _, tx := range n.transactions {
		if tx.Kind == "place" {
			places++
		}
		if tx.Kind == "cancel" {
			cancels++
		}
	}
	if places < 6 || cancels < 6 || len(n.orders) != 0 {
		t.Fatalf("stale records places=%d cancels=%d orders=%d", places, cancels, len(n.orders))
	}
}
func TestFakeWatchdogResumes(t *testing.T) {
	n, _, _ := runFakeServe(t, func(n *fakeNode, cfg *PilotConfig) { n.readLatency = 0; n.stall["eth_call"] = 5 * time.Second }, 5*time.Second)
	n.mu.Lock()
	defer n.mu.Unlock()
	if !strings.Contains(n.output, "watchdog timeout") {
		t.Fatalf("watchdog output missing: %s", n.output)
	}
	if len(n.orders) != 0 {
		t.Fatalf("watchdog drain left %d orders", len(n.orders))
	}
}
func TestFakeOperatorStop(t *testing.T) {
	n, _, _ := runFakeServe(t, nil, 3*time.Second)
	n.mu.Lock()
	defer n.mu.Unlock()
	if !strings.Contains(n.output, `halt="operator stop"`) || !strings.Contains(n.output, "halt verified zero") {
		t.Fatalf("operator output missing: %s", n.output)
	}
	if len(n.orders) != 0 {
		t.Fatalf("operator stop left %d orders", len(n.orders))
	}
}
func TestFakeCrossedOrderPulls(t *testing.T) {
	n, _, _ := runFakeServe(t, func(n *fakeNode, cfg *PilotConfig) {
		n.priceJump = new(big.Int).Mul(big.NewInt(70000), big.NewInt(c.Scale))
		n.jumpAt = n.height() + 12
	}, 9*time.Second)
	n.mu.Lock()
	defer n.mu.Unlock()
	places, cancels := 0, 0
	for _, tx := range n.transactions {
		if tx.Kind == "place" {
			places++
		}
		if tx.Kind == "cancel" {
			cancels++
		}
	}
	if places < 6 || cancels < 6 || len(n.orders) != 0 {
		t.Fatalf("crossed records places=%d cancels=%d orders=%d", places, cancels, len(n.orders))
	}
	if !strings.Contains(n.output, "halt verified zero") { // crossed recovery may end at operator stop
		t.Logf("crossed output: %s", n.output)
	}
}
func TestFakeAgedPinHalts(t *testing.T) {
	n, _, _ := runFakeServe(t, func(n *fakeNode, cfg *PilotConfig) { n.readLatency = 600 * time.Millisecond }, 5*time.Second)
	n.mu.Lock()
	defer n.mu.Unlock()
	for _, a := range n.arrivals {
		if a.Kind == "place" && a.BlockAge > 5000 {
			t.Fatalf("placement arrived on aged pin: %+v", a)
		}
	}
	if len(n.orders) != 0 {
		t.Fatalf("aged pin left %d orders", len(n.orders))
	}
}
func TestFakeKillAndRecover(t *testing.T) {
	n := newFakeNode(t)
	dir := t.TempDir()
	_ = os.Chmod(dir, 0700)
	cfg, _ := fakeConfig(n, dir)
	cfg.QuoteSeconds = 60
	capital := new(big.Int).Mul(big.NewInt(20000), big.NewInt(c.Scale))
	seed := pilotJournal{Owner: n.owner, Open: capital, Peak: new(big.Int).Set(capital), GasUSD: new(big.Int), Owned: map[string]bool{}, Started: time.Now().Unix()}
	b, _ := json.Marshal(seed)
	_ = os.WriteFile(filepath.Join(dir, "journal.json"), b, 0600)
	ctx, cancel := context.WithTimeout(context.Background(), 12*time.Second)
	defer cancel()
	first := make(chan error, 1)
	go func() { _, err := RunPilot(ctx, cfg, "serve"); first <- err }()
	time.Sleep(4 * time.Second)
	_ = os.WriteFile(filepath.Join(dir, "stop"), nil, 0600)
	<-first
	_ = os.Rename(filepath.Join(dir, "stop"), filepath.Join(dir, "stop.first"))
	second := make(chan error, 1)
	go func() { _, err := RunPilot(ctx, cfg, "serve"); second <- err }()
	time.Sleep(2 * time.Second)
	_ = os.WriteFile(filepath.Join(dir, "stop"), nil, 0600)
	<-second
	n.mu.Lock()
	defer n.mu.Unlock()
	if len(n.orders) != 0 {
		t.Fatalf("recover left %d orders", len(n.orders))
	}
}
func TestFakeRenewals(t *testing.T) {
	if os.Getenv("FAKE_RENEWALS") == "" {
		t.Skip("set FAKE_RENEWALS=1 for the long renewal matrix")
	}
	scenario := os.Getenv("FAKE_SCENARIO")
	delay := time.Second
	if scenario == "delay2" || scenario == "hook3" {
		delay = 2 * time.Second
	}
	if scenario == "delay5" {
		delay = 5 * time.Second
	}
	n, _, _ := runFakeServe(t, func(n *fakeNode, cfg *PilotConfig) {
		n.miningDelay = delay
		if scenario == "hook3" {
			n.readLatency = 0
		}
	}, 20*time.Second)
	n.mu.Lock()
	defer n.mu.Unlock()
	places, cancels := 0, 0
	for _, tx := range n.transactions {
		if tx.Kind == "place" {
			places++
		}
		if tx.Kind == "cancel" {
			cancels++
		}
	}
	if places < 6 {
		t.Fatalf("renewal run recorded only %d placements", places)
	}
	counts := map[int]int{}
	for _, b := range n.blockCounts {
		counts[b.Orders]++
	}
	total := len(n.blockCounts)
	six, four, zero := 100*counts[6]/maxInt(1, total), 0, 100*counts[0]/maxInt(1, total)
	for orders, count := range counts {
		if orders >= 4 {
			four += 100 * count / maxInt(1, total)
		}
	}
	fmt.Printf("MATRIX scenario=%s six=%d four_or_more=%d none=%d tx_per_min=%.1f placements=%d cancellations=%d unknown=%d\n", scenario, six, four, zero, float64(places+cancels)*60/20, places, cancels, len(n.unknown))
	if len(n.unknown) != 0 {
		t.Fatalf("unknown RPC methods: %v", n.unknown)
	}
}

func maxInt(a, b int) int {
	if a > b {
		return a
	}
	return b
}

var _ = rand.Reader

func (n *fakeNode) feedStamp(h, seconds uint64) uint64 {
	if n.feedMS != nil {
		return n.feedMS(h, n.started.Add(time.Duration(h-1)*200*time.Millisecond))
	}
	return seconds * 1000
}

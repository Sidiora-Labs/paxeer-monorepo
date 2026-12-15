package recorder

import (
	"encoding/json"
	"fmt"
	"math/big"
	"os"
	"path/filepath"
	"testing"

	c "github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/contract"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/common/hexutil"
)

func word(n int64) *big.Int        { return big.NewInt(n) }
func units(n int64) *big.Int       { return new(big.Int).Mul(word(n), word(c.Scale)) }
func id(n int64) common.Hash       { return common.BigToHash(word(n)) }
func qty(n uint64) *hexutil.Uint64 { x := hexutil.Uint64(n); return &x }
func addr(n int64) common.Address  { return common.BigToAddress(word(n)) }

type details = c.GetOrderDetailsResultDetails

func opening() State {
	return State{Head: Head{Height: 10, Hash: id(10).Hex(), Parent: id(9).Hex(), Unix: 1700000000}, Orders: map[string]Order{}, Rules: "r1", Keeper: Fields{"seed": "empty"}}
}
func empty(n int64) Capture {
	return Capture{Chain: 125, Body: WireBlock{Number: hexutil.Uint64(n), Timestamp: hexutil.Uint64(1699999990 + n), Hash: id(n), ParentHash: id(n - 1), Transactions: []WireTx{}}, Logs: []Log{}, Details: map[string]hexutil.Bytes{},
		Evidence: Evidence{Clock: stamp(n), Software: "test", Rules: "r1", House: Participant(addr(1)), Fair: map[string]string{"0": units(100).String()}}}
}
func order(n int64, buy bool) details {
	p := units(99)
	if !buy {
		p = units(101)
	}
	return details{OrderId: word(n), User: addr(n), MarketId: word(0), IsLong: buy, TimeInForce: 3, Status: resting,
		LimitPrice: p, TriggerPrice: p, AcceptablePrice: word(0), SizeUsd: new(big.Int).Mul(p, word(3)), SizeBase: units(3), FilledBase: word(0), Leverage: units(1), Sequence: uint64(n), Deadline: 1700000100}
}
func set(t *testing.T, b *Capture, d details) {
	t.Helper()
	raw, err := c.Venue.EncodeResult(c.GetOrderDetailsResult{Details: d})
	must(t, err)
	b.Details[d.OrderId.String()] = raw
}
func body(b *Capture, from common.Address, call any) {
	data, err := c.Venue.EncodeCall(call)
	if err != nil {
		panic(err)
	}
	index := uint64(len(b.Body.Transactions))
	tx := WireTx{BlockHash: b.Body.Hash, Hash: id(1000 + int64(b.Body.Number)*10 + int64(index)), From: from, To: &venue, Input: (*hexutil.Bytes)(&data), TransactionIndex: qty(index), Nonce: qty(index), Gas: qty(500000), Value: (*hexutil.Big)(word(0)), GasPrice: (*hexutil.Big)(word(2))}
	b.Body.Transactions = append(b.Body.Transactions, tx)
	b.Receipts = append(b.Receipts, WireReceipt{BlockHash: b.Body.Hash, TransactionIndex: qty(index), TransactionHash: tx.Hash, Status: qty(1), GasUsed: qty(300000), EffectiveGasPrice: tx.GasPrice, Logs: []Log{}})
}
func logEvent(t *testing.T, b *Capture, synthetic bool, x any) {
	t.Helper()
	topics, data, err := c.Venue.EncodeEvent(x)
	must(t, err)
	n := len(b.Receipts)
	l := Log{BlockNumber: b.Body.Number, BlockHash: b.Body.Hash, LogIndex: hexutil.Uint64(len(b.Logs)), Address: venue, Topics: topics, Data: data}
	if synthetic {
		l.TransactionIndex = hexutil.Uint64(n)
		l.TransactionHash = Synthetic("perps-endblock", uint64(b.Body.Number))
	} else {
		l.TransactionIndex = hexutil.Uint64(n - 1)
		l.TransactionHash = b.Receipts[n-1].TransactionHash
		b.Receipts[n-1].Logs = append(b.Receipts[n-1].Logs, l)
	}
	b.Logs = append(b.Logs, l)
}
func place(t *testing.T, b *Capture, d details) {
	t.Helper()
	body(b, d.User, c.PlaceOrderArgs{P: c.PlaceOrderArgsP{MarketId: d.MarketId, IsLong: d.IsLong, OrderType: d.OrderType, TimeInForce: d.TimeInForce, SizeUsd: d.SizeUsd, Leverage: d.Leverage, LimitPrice: d.LimitPrice, TriggerPrice: d.TriggerPrice, AcceptablePrice: d.AcceptablePrice, CollateralAmount: word(0), ReduceOnly: d.ReduceOnly, TakeProfitPrice: word(0), StopLossPrice: word(0), Deadline: d.Deadline, Cloid: d.Cloid}})
	logEvent(t, b, false, c.OrderPlaced{OrderId: d.OrderId, User: d.User, MarketId: d.MarketId, OrderType: d.OrderType, IsLong: d.IsLong, TriggerPrice: d.TriggerPrice, SizeUsd: d.SizeUsd})
	logEvent(t, b, false, c.OrderOptions{OrderId: d.OrderId, TimeInForce: d.TimeInForce, ReduceOnly: d.ReduceOnly, LimitPrice: d.LimitPrice, AcceptablePrice: d.AcceptablePrice, Deadline: d.Deadline, Cloid: d.Cloid})
	set(t, b, d)
}
func addEvidence(b *Capture) {
	h := b.Body.head()
	clock := b.Evidence.Clock
	decision := fmt.Sprintf("D%d", h.Height)
	intent := Intent{Decision: decision, Frame: h.Hash, Strategy: "fixture", Action: "observed", Reasons: []string{"offline"}}
	a := Attempt{Chain: 125, Epoch: 1, Account: b.Evidence.House, Nonce: 0, Attempt: 1, Decision: decision, State: "reserved", Reserve: Fields{"usd": "1"}}
	if len(b.Body.Transactions) > 0 {
		tx := b.Body.Transactions[0]
		a.Account = Participant(tx.From)
		a.Nonce = uint64(*tx.Nonce)
		a.Hash = tx.Hash.Hex()
		a.Inclusion = &Location{Height: h.Height, Hash: h.Hash}
		a.State = "included"
	}
	b.Evidence.Extra = []Record{
		{Clock: clock, Input: &Input{Source: "feed", Sequence: h.Height, Normalized: Fields{"index": units(100).String()}}},
		{Clock: clock, Intent: &intent},
		{Clock: clock, Transaction: &a},
		{Clock: clock, Portfolio: &Portfolio{Frame: h.Hash, Pending: Fields{"1": "unknown"}}},
	}
}
func fixture(t *testing.T) []Capture {
	bid, ask := order(1, true), order(2, false)
	ask.Deadline = 1700000001
	one := empty(11)
	place(t, &one, bid)
	place(t, &one, ask)
	two := empty(12)
	sell := order(3, false)
	sell.TimeInForce = 1
	sell.LimitPrice = bid.LimitPrice
	sell.TriggerPrice = bid.LimitPrice
	sell.SizeUsd = bid.LimitPrice
	sell.SizeBase = units(1)
	sell.FilledBase = units(1)
	sell.Status = filled
	place(t, &two, sell)
	logEvent(t, &two, false, c.Fill{MarketId: word(0), MakerOrderId: word(1), TakerOrderId: word(3), Maker: addr(1), Taker: addr(3), Price: bid.LimitPrice, SizeUsd: bid.LimitPrice, MakerFeeUsd: word(-2), TakerFeeUsd: word(3)})
	logEvent(t, &two, false, c.OrderExecuted{OrderId: word(1), PositionId: word(1), ExecutionPrice: bid.LimitPrice})
	bid.FilledBase = units(1)
	set(t, &two, bid)
	ask.Status = expired
	logEvent(t, &two, true, c.OrderExpired{OrderId: word(2), User: ask.User, MarketId: word(0)})
	set(t, &two, ask)
	three := empty(13)
	body(&three, bid.User, c.CancelOrderArgs{OrderId: bid.OrderId})
	logEvent(t, &three, false, c.OrderCancelled{OrderId: word(1), User: bid.User})
	bid.Status = cancelled
	set(t, &three, bid)
	blocks := []Capture{one, two, three}
	for i := range blocks {
		b := &blocks[i]
		addEvidence(b)
		orders := map[string]Order{}
		for key, data := range b.Details {
			o, err := detail(key, data)
			must(t, err)
			if o.Status <= resting {
				orders[key] = o
			}
		}
		b.Evidence.Checksum = Checksum(orders)
	}
	return blocks
}

func writeJSON(t *testing.T, dir, name string, v any) {
	t.Helper()
	raw, err := json.MarshalIndent(v, "", "  ")
	must(t, err)
	must(t, os.WriteFile(filepath.Join(dir, name+".json"), raw, 0600))
}

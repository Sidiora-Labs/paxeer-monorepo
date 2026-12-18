package recorder

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"testing"

	c "github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/contract"
	"github.com/ethereum/go-ethereum/common/hexutil"
)

// rpcTape exercises the client's JSON boundary and rejects any unexpected call.
type rpcTape struct {
	b      Capture
	fork   bool
	counts map[string]int
}

func (r *rpcTape) CallContext(_ context.Context, dst any, method string, args ...any) error {
	r.counts[method]++
	b := r.b
	tag := hexutil.EncodeUint64(uint64(b.Body.Number))
	var result any
	switch method {
	case "eth_chainId":
		result = "0x7d"
	case "eth_getBlockByNumber":
		if args[0] != tag {
			return ErrGap
		}
		if !args[1].(bool) && r.fork {
			b.Body.Hash = id(99)
		}
		result = b.Body
	case "eth_getTransactionReceipt":
		for _, rec := range b.Receipts {
			if rec.TransactionHash == args[0] {
				result = rec
			}
		}
	case "eth_getLogs":
		q := args[0].(map[string]any)
		if q["fromBlock"] != tag || q["toBlock"] != tag {
			return ErrGap
		}
		result = b.Logs
	case "eth_call":
		q := args[0].(map[string]any)
		if q["to"] != venue || args[1] != tag {
			return ErrGap
		}
		_, a, err := c.Venue.DecodeCall(q["data"].(hexutil.Bytes))
		if err != nil {
			return err
		}
		result = b.Details[a.(c.GetOrderDetailsArgs).OrderId.String()]
	default:
		return fmt.Errorf("unexpected RPC method %q", method)
	}
	data, err := json.Marshal(result)
	if err != nil {
		return err
	}
	return json.Unmarshal(data, dst)
}

func TestRPCReader(t *testing.T) {
	s := opening()
	for _, b := range fixture(t) {
		h := b.Body.head()
		tape := &rpcTape{b: b, counts: map[string]int{}}
		node := Node{Client: tape, Observe: func(_ context.Context, head Head) (Evidence, error) {
			if head != h {
				return Evidence{}, ErrFork
			}
			return b.Evidence, nil
		}}
		got, err := node.Read(t.Context(), h.Height, keys(s.Orders))
		must(t, err)
		if digest(got) != digest(b) {
			t.Fatalf("RPC capture mismatch at %d", h.Height)
		}
		if tape.counts["eth_getBlockByNumber"] != 2 || tape.counts["eth_call"] != len(b.Details) || tape.counts["eth_getTransactionReceipt"] != len(b.Body.Transactions) {
			t.Fatal(tape.counts)
		}
		next, err := Reduce(s, got)
		must(t, err)
		tape.fork = true
		if _, err = node.Read(t.Context(), h.Height, keys(s.Orders)); !errors.Is(err, ErrFork) {
			t.Fatal(err)
		}
		s = *next.Checkpoint
	}
}

func TestLiquidationWithoutPlacement(t *testing.T) {
	b := empty(11)
	d := order(1, true)
	place(t, &b, d)
	prev, err := Reduce(opening(), b)
	must(t, err)
	b = empty(12)
	taker := order(3, false)
	taker.ReduceOnly = true
	taker.OrderType = 4
	taker.TimeInForce = 1
	taker.LimitPrice = word(0)
	taker.TriggerPrice = word(0)
	taker.SizeUsd = word(0)
	taker.SizeBase = units(1)
	taker.FilledBase = units(1)
	taker.Status = filled
	d.FilledBase = units(1)
	set(t, &b, d)
	set(t, &b, taker)
	logEvent(t, &b, true, c.Fill{MarketId: word(0), MakerOrderId: word(1), TakerOrderId: word(3), Maker: d.User, Taker: taker.User, Price: d.LimitPrice, SizeUsd: d.LimitPrice, MakerFeeUsd: word(1), TakerFeeUsd: word(1)})
	if _, err = Reduce(*prev.Checkpoint, b); err == nil {
		t.Fatal("unverified taker")
	}
	logEvent(t, &b, true, c.Liquidation{MarketId: word(0), PositionId: word(2), User: taker.User, LiquidationPrice: units(100), Penalty: word(0)})
	result, err := Reduce(*prev.Checkpoint, b)
	must(t, err)
	if len(result.Checkpoint.Orders) != 1 || result.Checkpoint.Orders["1"].Remaining != units(2).String() {
		t.Fatal(result.Checkpoint)
	}
}

func TestRejectedRequest(t *testing.T) {
	b := empty(11)
	body(&b, addr(5), c.CancelOrderArgs{OrderId: word(1)})
	b.Receipts[0].Status = qty(0)
	b.Evidence.Refusals = map[string]hexutil.Bytes{b.Body.Transactions[0].Hash.Hex(): hexutil.MustDecode("0x021901d6")}
	result, err := Reduce(opening(), b)
	must(t, err)
	if result.Records[1].Lifecycle.Fields["Refusal"] != "PerpsOpenInterestCap" {
		t.Fatal(result.Records[1])
	}
}

type changedSuffix struct {
	memory
	reads int
}

func (m *changedSuffix) Read(ctx context.Context, h uint64, live []string) (Capture, error) {
	b, err := m.memory.Read(ctx, h, live)
	if h == 13 {
		m.reads++
		if m.reads == 2 {
			b.Evidence.Software = "different"
		}
	}
	return b, err
}
func TestChangedSuffix(t *testing.T) {
	blocks := fixture(t)
	late, err := Reduce(opening(), blocks[0])
	must(t, err)
	src := &changedSuffix{memory: memory{11: blocks[0], 12: blocks[1], 13: blocks[2]}}
	if _, err = Compare(t.Context(), src, opening(), *late.Checkpoint, 13); !errors.Is(err, ErrCorrupt) {
		t.Fatal(err)
	}
}

func TestConsensusIndex(t *testing.T) {
	b := empty(11)
	mark := c.MarkPriceUpdated{MarketId: word(0), MarkPrice: units(10), IndexPrice: units(10), MidPrice: units(10)}
	logEvent(t, &b, true, mark)
	b.Logs[0].TransactionIndex = 4
	batch, err := Reduce(opening(), b)
	must(t, err)
	if got := batch.Records[0].Block.Receipts[0]; got.Index != 4 || got.Kind != "perps-endblock" {
		t.Fatal(got)
	}
	logEvent(t, &b, true, mark)
	b.Logs[1].TransactionIndex = 5
	if _, err = Reduce(opening(), b); err == nil {
		t.Fatal("split suffix")
	}
	b.Logs[1].TransactionIndex = 4
	b.Logs[1].TransactionHash = id(100)
	if _, err = Reduce(opening(), b); err == nil {
		t.Fatal("foreign suffix")
	}
}

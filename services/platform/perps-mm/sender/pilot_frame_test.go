package sender

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math/big"
	"math/rand"
	"os"
	"reflect"
	"strconv"
	"strings"
	"testing"
	"time"

	c "github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/contract"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/quote"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/common/hexutil"
	"github.com/ethereum/go-ethereum/ethclient"
	"golang.org/x/sync/errgroup"
)

func frameOrders(n *fakeNode, count int) map[string]c.GetOrderDetailsResultDetails {
	orders := make(map[string]c.GetOrderDetailsResultDetails, count)
	for i := 0; i < count; i++ {
		id := new(big.Int).SetUint64(uint64(i + 1))
		cloid := client(0, i%2 == 0, byte(i/2+1), uint64(i+1))
		orders[id.String()] = c.GetOrderDetailsResultDetails{
			OrderId: id, User: n.owner, MarketId: new(big.Int), IsLong: i%2 == 0,
			OrderType: 0, TimeInForce: 3, SizeBase: big.NewInt(100), FilledBase: new(big.Int),
			TriggerPrice: new(big.Int), AcceptablePrice: new(big.Int), SizeUsd: new(big.Int), Leverage: new(big.Int),
			LimitPrice: new(big.Int).Mul(big.NewInt(int64(59000+i)), big.NewInt(c.Scale)),
			Deadline:   uint64(time.Now().Add(time.Minute).Unix()), Cloid: cloid,
		}
	}
	return orders
}

func runFrameSnapshot(t *testing.T, latency time.Duration, haveLast bool) (time.Duration, *fakeNode) {
	t.Helper()
	n := newFakeNode(t)
	n.readLatency = latency
	n.orders = frameOrders(n, 6)
	rpc, err := ethclient.Dial(n.url())
	if err != nil {
		t.Fatal(err)
	}
	defer rpc.Close()
	p := pilot{rpc: rpc, owner: n.owner, cfg: PilotDefaults(), state: pilotJournal{Owned: map[string]bool{}}}
	for _, order := range n.orders {
		p.state.Owned[Client(order.Cloid).String()] = true
	}
	if haveLast {
		p.haveLast = true
		p.last = bookState{Orders: make([]c.GetOrderDetailsResultDetails, 0, len(n.orders))}
		for _, order := range n.orders {
			p.last.Orders = append(p.last.Orders, order)
		}
	}
	started := time.Now()
	if _, err := p.snapshot(context.Background()); err != nil {
		t.Fatal(err)
	}
	return time.Since(started), n
}

func TestPilotFrameBatchThreeRequests(t *testing.T) {
	for _, tc := range []struct {
		name string
		read time.Duration
		max  time.Duration
	}{
		{name: "a", read: 400 * time.Millisecond, max: 1700 * time.Millisecond},
		{name: "b", read: 700 * time.Millisecond, max: 2700 * time.Millisecond},
	} {
		t.Run(tc.name, func(t *testing.T) {
			elapsed, n := runFrameSnapshot(t, tc.read, true)
			n.mu.Lock()
			t.Logf("elapsed=%s requests=%d elements=%d", elapsed, n.batchRequests, n.batchElements)
			n.mu.Unlock()
			if elapsed >= tc.max {
				t.Fatalf("snapshot took %s, want under %s", elapsed, tc.max)
			}
			n.mu.Lock()
			requests, elements, waits := n.batchRequests, n.batchElements, n.requestCount
			n.mu.Unlock()
			t.Logf("waits=%d", waits)
			if requests != 0 || waits != 3 || n.requestCount != 3 {
				t.Fatalf("batch requests=%d waits=%d total=%d, want combined call and three requests", requests, waits, n.requestCount)
			}
			if elements != 0 {
				t.Fatalf("unexpected JSON-RPC batch elements=%d", elements)
			}
		})
	}
}

func TestPilotFrameFirstSnapshotFourWaits(t *testing.T) {
	_, n := runFrameSnapshot(t, 20*time.Millisecond, false)
	n.mu.Lock()
	defer n.mu.Unlock()
	if n.batchRequests != 0 || n.requestCount != 4 {
		t.Fatalf("first snapshot batches=%d waits=%d, want combined calls and 4 requests", n.batchRequests, n.requestCount)
	}
}

func TestPilotFrameVector(t *testing.T) {
	var v struct {
		EthCallData string `json:"eth_call_data"`
		Result      string `json:"result"`
		Calls       []struct {
			Name     string `json:"name"`
			Target   string `json:"target"`
			CallData string `json:"callData"`
		} `json:"calls"`
	}
	b, err := os.ReadFile("testdata/frame_vector.json")
	if err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(b, &v); err != nil {
		t.Fatal(err)
	}
	reads := make([]batchRead, len(v.Calls))
	for i, call := range v.Calls {
		codec := c.Venue
		if call.Name == "getPrice" {
			codec = c.PriceFeed
		}
		data, err := hexutil.Decode(call.CallData)
		if err != nil {
			t.Fatal(err)
		}
		_, arg, err := codec.DecodeCall(data)
		if err != nil {
			t.Fatal(err)
		}
		reads[i] = batchRead{codec: codec, to: common.HexToAddress(call.Target), arg: arg, out: new(any), idx: i}
	}
	encoded, err := encodeCombinedCall(reads)
	if err != nil || hexutil.Encode(encoded) != v.EthCallData {
		t.Fatalf("encoded vector mismatch: %v", err)
	}
	decodedCalls, err := decodeCombinedCall(encoded)
	if err != nil || len(decodedCalls) != len(reads) {
		t.Fatalf("decoded calls: %v", err)
	}
	for i := range decodedCalls {
		if decodedCalls[i].Target != reads[i].to || hexutil.Encode(decodedCalls[i].CallData) != v.Calls[i].CallData {
			t.Fatalf("call %d mismatch", i)
		}
	}
	result, err := hexutil.Decode(v.Result)
	if err != nil {
		t.Fatal(err)
	}
	decodedResults, err := decodeCombinedResults(result)
	if err != nil || len(decodedResults) != 4 || !decodedResults[0].Success || !decodedResults[1].Success || !decodedResults[2].Success || decodedResults[3].Success || hexutil.Encode(decodedResults[3].ReturnData) != "0x1930eff6" {
		t.Fatalf("decoded results: %v", err)
	}
}

func comparableBook(s bookState) bookState {
	s.validAtReadStart = false
	s.Feed.Fresh = false
	return s
}

func TestPilotFrameRandomDifferential(t *testing.T) {
	const seed int64 = 20261223
	rng := rand.New(rand.NewSource(seed))
	equal, withPosition, changedIDs, errorsSeen := 0, 0, 0, 0
	for i := 0; i < 200; i++ {
		n := newFakeNode(t)
		n.readLatency = 0
		n.fixedHeight = 300
		n.position = i%5 == 0
		n.positionID = uint64(77 + i)
		count := rng.Intn(7)
		if i < 25 {
			count = 1 + rng.Intn(6)
		}
		current := frameOrders(n, count)
		priorCount := rng.Intn(7)
		if i < 60 {
			priorCount = 1 + rng.Intn(6)
		}
		prior := frameOrders(n, priorCount)
		if i < 60 || i%3 == 0 {
			changedIDs++
			for id, order := range prior {
				order.OrderId = new(big.Int).Add(order.OrderId, big.NewInt(1000))
				prior[id] = order
				break
			}
		}
		if n.position {
			withPosition++
		}
		if i < 25 && len(current) > 0 {
			for id, order := range current {
				order.TimeInForce = 2
				current[id] = order
				break
			}
		}
		n.orders = current
		makePilot := func() *pilot {
			rpc, err := ethclient.Dial(n.url())
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(rpc.Close)
			p := &pilot{rpc: rpc, owner: n.owner, cfg: PilotDefaults(), state: pilotJournal{Owned: map[string]bool{}}}
			for _, order := range current {
				p.state.Owned[Client(order.Cloid).String()] = true
			}
			p.haveLast = i%2 == 0
			for _, order := range prior {
				p.state.Owned[Client(order.Cloid).String()] = true
				p.last.Orders = append(p.last.Orders, order)
			}
			return p
		}
		newP, oldP := makePilot(), makePilot()
		newState, newErr := newP.snapshot(context.Background())
		oldState, oldErr := oldP.snapshotOld(context.Background())
		if (newErr != nil) != (oldErr != nil) {
			t.Fatalf("seed=%d case=%d error mismatch new=%v old=%v", seed, i, newErr, oldErr)
		}
		if newErr != nil {
			errorsSeen++
		}
		if newErr == nil && !reflect.DeepEqual(comparableBook(newState), comparableBook(oldState)) {
			t.Logf("new orders=%d old orders=%d new position=%s old position=%s", len(newState.Orders), len(oldState.Orders), newState.Position.PositionId, oldState.Position.PositionId)
			t.Fatalf("seed=%d case=%d state mismatch new=%#v old=%#v", seed, i, comparableBook(newState), comparableBook(oldState))
		}
		if newErr == nil {
			equal++
		}
	}
	t.Logf("seed=%d equal=%d with_position=%d changed_ids=%d errors=%d", seed, equal, withPosition, changedIDs, errorsSeen)
	if equal+errorsSeen != 200 || withPosition < 30 || changedIDs < 60 || errorsSeen < 20 {
		t.Fatalf("random coverage equal=%d position=%d changed=%d errors=%d", equal, withPosition, changedIDs, errorsSeen)
	}
}

func TestPilotFrameHeadChanged(t *testing.T) {
	n := newFakeNode(t)
	n.readLatency = 0
	n.fixedHeight = 300
	n.headChanged = true
	n.orders = frameOrders(n, 0)
	rpc, err := ethclient.Dial(n.url())
	if err != nil {
		t.Fatal(err)
	}
	defer rpc.Close()
	p := pilot{rpc: rpc, owner: n.owner, cfg: PilotDefaults(), state: pilotJournal{Owned: map[string]bool{}}}
	if _, err := p.snapshot(context.Background()); err == nil || err.Error() != "head changed under snapshot" {
		t.Fatalf("snapshot error=%v, want head changed under snapshot", err)
	}
}

func TestPilotSettleAfterSlowWrites(t *testing.T) {
	n, _, err := runFakeServe(t, func(n *fakeNode, cfg *PilotConfig) {
		n.stall["eth_sendRawTransaction"] = 120 * time.Millisecond
		n.miningDelay = 20 * time.Millisecond
	}, 12*time.Second)
	if err != nil {
		t.Logf("serve stopped with %v", err)
	}
	var found bool
	for _, line := range strings.Split(n.output, "\n") {
		if !strings.HasPrefix(line, "phases ") || !strings.Contains(line, "sent=") {
			continue
		}
		v := parsePhaseFields(line)
		if v["sent"] < 2 || v["send_ms"] < 200 {
			continue
		}
		found = true
		t.Logf("slow-write phases=%s", line)
		if v["settle_ms"] < 50 || v["settle_ms"] > 240 || v["other_ms"] >= 100 {
			t.Fatalf("settle=%d other=%d phases=%s", v["settle_ms"], v["other_ms"], line)
		}
		oldSettle := v["settle_ms"] - v["send_ms"]
		t.Logf("old formula would report settle_ms=%d", oldSettle)
		if oldSettle >= 100 {
			t.Fatalf("old settle formula unexpectedly passes: %d", oldSettle)
		}
	}
	if !found {
		t.Fatal("no slow multi-send phases line")
	}
}

func parsePhaseFields(line string) map[string]int64 {
	fields := strings.Fields(line)
	values := make(map[string]int64, len(fields))
	for _, field := range fields[1:] {
		parts := strings.SplitN(field, "=", 2)
		if len(parts) != 2 {
			continue
		}
		v, err := strconv.ParseInt(parts[1], 10, 64)
		if err == nil {
			values[parts[0]] = v
		}
	}
	return values
}

func (p *pilot) snapshotOld(ctx context.Context) (bookState, error) {
	var s bookState
	started := time.Now().UnixMilli()
	h, err := headAt(ctx, p.rpc, "latest")
	if err != nil {
		return s, err
	}
	s.Head = h
	// A new snapshot can discover a newer price, but its pin still ages.
	ctx = context.WithValue(ctx, retryUntil{}, time.Unix(int64(h.Timestamp)+5, 0))
	n := new(big.Int).SetUint64(uint64(h.Number))
	btc := new(big.Int)
	var a c.GetAccountResult
	var ids c.GetUserOrderIdsResult
	var position c.GetPositionDetailsResult
	var cfg c.GetMarketConfigResult
	var mark c.GetMarkPriceDetailsResult
	var feed c.FeedGetPriceResult
	var group errgroup.Group
	group.SetLimit(p.cfg.MaxOpen)
	group.Go(query(ctx, p.rpc, n, c.GetAccountArgs{Account: p.owner}, &a))
	group.Go(query(ctx, p.rpc, n, c.GetUserOrderIdsArgs{User: p.owner}, &ids))
	group.Go(query(ctx, p.rpc, n, c.GetMarketConfigArgs{MarketId: btc}, &cfg))
	if err := group.Wait(); err != nil {
		return s, err
	}
	s.Account = a.State
	if s.Account.OpenOrderCount.Int64() != int64(len(ids.OrderIds)) {
		return s, errors.New("inconsistent order count")
	}
	// Account counts and all details are from the same pinned state.
	if !s.Account.PositionCount.IsUint64() || s.Account.PositionCount.Uint64() > 1 {
		return s, errors.New("unexpected positions")
	}
	if s.Account.PositionCount.Sign() != 0 {
		group.Go(func() error {
			pos, err := readAt[c.GetUserPositionIdsResult](ctx, p.rpc, n, c.GetUserPositionIdsArgs{User: p.owner})
			if err != nil {
				return err
			}
			if len(pos.PositionIds) != 1 {
				return errors.New("unexpected positions")
			}
			return query(ctx, p.rpc, n, c.GetPositionDetailsArgs{PositionId: pos.PositionIds[0]}, &position)()
		})
	}
	group.Go(query(ctx, p.rpc, n, c.GetMarkPriceDetailsArgs{MarketId: btc}, &mark))
	group.Go(query(ctx, p.rpc, n, c.FeedGetPriceArgs{MarketId: btc}, &feed))
	rows := make([]c.GetOrderDetailsResult, len(ids.OrderIds))
	for i, id := range ids.OrderIds {
		group.Go(query(ctx, p.rpc, n, c.GetOrderDetailsArgs{OrderId: id}, &rows[i]))
	}
	if err := group.Wait(); err != nil {
		return s, err
	}
	for i, v := range rows {
		id := ids.OrderIds[i]
		o := v.Details
		if o.OrderId.Cmp(id) != 0 || o.User != p.owner || o.MarketId.Sign() != 0 || o.OrderType != 0 || o.TimeInForce != 3 || o.Deadline == 0 || o.SizeBase.Cmp(o.FilledBase) <= 0 || s.lookup(o.Cloid) != nil || !p.state.Owned[Client(o.Cloid).String()] {
			return s, fmt.Errorf("unrecognized resting order %s", id)
		}
		s.Orders = append(s.Orders, o)
	}
	if s.Account.PositionCount.Sign() != 0 {
		s.Position = position.Details
		if s.Position.User != p.owner || s.Position.MarketId.Sign() != 0 {
			return s, errors.New("unexpected position")
		}
	}
	m := cfg.Config
	s.Market = m
	if m.Symbol != "BTC" || m.SzDecimals != 5 || m.PxDecimals != 1 {
		return s, fmt.Errorf("unexpected BTC grid %s %d %d", m.Symbol, m.SzDecimals, m.PxDecimals)
	}
	s.Mark, s.Feed = mark.MarkPrice, feed.Value
	s.chainFresh = s.Feed.Fresh
	s.markFresh = mark.Fresh
	s.validAtReadStart = quote.PilotIndex(0, uint64(h.Number), uint64(h.Timestamp)*1000, uint64(started), p.cfg.PriceSeconds*1000, m, s.Feed, mark) == nil
	s.Feed.Fresh = quote.PilotIndex(0, uint64(h.Number), uint64(h.Timestamp)*1000, uint64(time.Now().UnixMilli()), p.cfg.PriceSeconds*1000, m, s.Feed, mark) == nil
	check, err := headAt(ctx, p.rpc, hexutil.EncodeBig(n))
	if err != nil {
		return s, err
	}
	if check.Hash != h.Hash {
		return s, errors.New("head changed under snapshot")
	}
	p.priceUntil = time.UnixMilli(int64(s.Feed.TimestampMs + p.cfg.PriceSeconds*1000))
	p.state.Resting = s.Orders
	p.last = s
	p.haveLast = true
	p.haveStale = false
	return s, nil
}

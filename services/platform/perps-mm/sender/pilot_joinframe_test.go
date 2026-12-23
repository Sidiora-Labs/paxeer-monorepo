package sender

// Cases for the frame in three waits, on the real serve. JOIN=1, one test a process.
import (
	"encoding/json"
	"math/big"
	"os"
	"strconv"
	"strings"
	"testing"
	"time"

	c "github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/contract"
)

func slowReads(d time.Duration) func(joinCall) joinAct {
	return func(k joinCall) joinAct {
		if k.Kind == "" {
			return joinAct{Delay: d}
		}
		return joinAct{}
	}
}

func (r *joinRun) idleSteps() (v []map[string]int64) {
	lines := strings.Split(r.text(), "\n")
	for _, l := range lines {
		if strings.HasPrefix(l, "step_ms=") {
			if x := joinFields(l); x["pin_age_ms"] == 0 && x["writes"] <= 1 && x["reads"] > 0 {
				v = append(v, x)
			}
		}
	}
	return
}

// Three requests an idle step, and the step under its time.
func TestJoinFrameThreeWaits(t *testing.T) {
	ms, limit := 400, int64(1700)
	if os.Getenv("JOIN_CASE") == "700" {
		ms, limit = 700, 2700
	}
	r := joinNew(t, nil)
	r.start()
	r.six()
	time.Sleep(500 * time.Millisecond)
	from := len(r.idleSteps())
	r.setHook(slowReads(time.Duration(ms) * time.Millisecond))
	r.until("five idle steps", 30*time.Second, func() bool { return len(r.idleSteps()) > from+5 })
	good := 0
	for _, v := range r.idleSteps()[from+1:] {
		if v["reads"] == 3 && v["step_ms"] < limit {
			good++
		} else {
			t.Logf("idle step: %d ms, %d reads", v["step_ms"], v["reads"])
		}
	}
	if good < 4 || r.count("halt=") != 0 {
		t.Fatalf("only %d idle steps in three requests under %d ms, halts %d", good, limit, r.count("halt="))
	}
}

// An order that is gone answers with an error: the frame is good and the book is refilled.
func TestJoinFrameGoneOrder(t *testing.T) {
	r := joinNew(t, nil)
	r.setHook(func(k joinCall) joinAct {
		if k.Order == "" {
			return joinAct{}
		}
		r.n.mu.Lock()
		at, _ := strconv.ParseUint(strings.TrimPrefix(k.Tag, "0x"), 16, 64)
		_, ok := r.n.states[at].orders[k.Order]
		r.n.mu.Unlock()
		if !ok {
			return joinAct{Body: "execution reverted: order not found"}
		}
		return joinAct{Delay: 100 * time.Millisecond}
	})
	r.start()
	r.six()
	time.Sleep(time.Second)
	r.n.mu.Lock()
	r.n.process()
	for id := range r.n.orders {
		delete(r.n.orders, id)
		s := r.n.states[r.n.lastApplied]
		s.orders = cloneOrders(r.n.orders)
		r.n.states[r.n.lastApplied] = s
		break
	}
	r.n.mu.Unlock()
	r.until("five shown", 6*time.Second, func() bool { return strings.Contains(r.text(), "orders=5") })
	r.until("refilled", 15*time.Second, func() bool { return len(r.resting()) == 6 })
	if r.count("halt=") != 0 || r.count("draining") != 0 {
		t.Fatalf("halts %d, drains %d", r.count("halt="), r.count("draining"))
	}
}

// Every read of a step after the first head names that head's number, later batches too.
func TestJoinFrameOneHeight(t *testing.T) {
	r := joinNew(t, nil)
	r.setHook(slowReads(150 * time.Millisecond))
	r.start()
	r.six()
	time.Sleep(3 * time.Second)
	further := 0
	seen := map[int64]string{}
	for _, k := range r.since(0) {
		if k.Batch == 0 {
			continue
		}
		if !strings.HasPrefix(k.Tag, "0x") {
			t.Fatalf("a batch reads at %q: %s", k.Tag, k.Sig)
		}
		if at, ok := seen[k.Batch]; ok && at != k.Tag {
			t.Fatalf("batch %d reads at %s and %s", k.Batch, at, k.Tag)
		}
		seen[k.Batch] = k.Tag
	}
	for id, tag := range seen {
		if seen[id+1] == tag {
			further++
		}
	}
	if further == 0 {
		t.Fatal("no further batch for new orders was seen")
	}
}

// Refused elements: a pause that grows between tries, nothing sent meanwhile, and the book kept when the node returns.
func TestJoinFrameBusy(t *testing.T) {
	whole := os.Getenv("JOIN_CASE") == "whole"
	r := joinNew(t, nil)
	r.start()
	r.six()
	time.Sleep(500 * time.Millisecond)
	from, at := r.seen(), time.Now()
	r.setHook(func(k joinCall) joinAct {
		if k.Batch == 0 || !strings.HasPrefix(k.Sig, "getMarketConfig(") {
			return joinAct{}
		}
		if whole {
			return joinAct{Status: 429, Body: "server busy"}
		}
		return joinAct{Body: "eth_call rejected due to rate limit: server busy"}
	})
	time.Sleep(2 * time.Second)
	r.setHook(nil)
	took := time.Since(at)
	last, tries, elements := int64(0), 0, 0
	for _, k := range r.since(from) {
		if k.Kind != "" {
			t.Errorf("a %s was sent on a half frame", k.Kind)
		}
		if k.Batch != 0 {
			elements++
			if k.Batch != last {
				tries++
				last = k.Batch
			}
		}
	}
	// 20, 40, 80, then 160 ms: about 15 tries in two seconds
	if tries < 4 || tries > 30 {
		t.Errorf("%d batches in %s", tries, took)
	}
	// One refused read refuses the call: it is asked again as a whole, each time with every read.
	if elements < 11*(tries-1) {
		t.Errorf("%d reads in %d calls: a part was asked again", elements, tries)
	}
	time.Sleep(4 * time.Second)
	if n := len(r.resting()); n < 4 || r.count("halt=") != 0 {
		t.Fatalf("resting %d, halts %d", n, r.count("halt="))
	}
}

// Refused to the end: the busy path of today, no placement, and the pull when the price has aged.
func TestJoinFrameBusyForGood(t *testing.T) {
	r := joinNew(t, nil)
	r.start()
	r.six()
	from := r.seen()
	r.setHook(func(k joinCall) joinAct {
		if k.Batch != 0 && strings.HasPrefix(k.Sig, "getMarkPriceDetails(") {
			return joinAct{Body: "eth_call rejected due to rate limit: server busy"}
		}
		return joinAct{}
	})
	r.until("the busy path", 25*time.Second, func() bool {
		return r.count("skip busy step") > 0 || r.count("halt=") > 0
	})
	for _, k := range r.since(from) {
		if k.Kind == "place" {
			t.Fatal("a placement was sent on a half frame")
		}
	}
	if s := r.text(); strings.Contains(s, "halt=") && !strings.Contains(s, `halt="stale price"`) {
		t.Fatalf("halt of another kind: %s", s[strings.Index(s, "halt="):][:60])
	}
}

// Combined answers carry no ids: another order is refused by their types. A missing one or another error is never a zero value.
func TestJoinFrameAnswers(t *testing.T) {
	what := os.Getenv("JOIN_CASE")
	r := joinNew(t, nil)
	r.start()
	r.six()
	time.Sleep(500 * time.Millisecond)
	from, heads := r.seen(), r.count("head=")
	r.mu.Lock()
	r.mangle = func(_ int64, v []json.RawMessage) []json.RawMessage {
		if len(v) < 5 {
			return v
		}
		switch what {
		case "reversed":
			for i, j := 0, len(v)-1; i < j; i, j = i+1, j-1 {
				v[i], v[j] = v[j], v[i]
			}
		case "missing":
			return v[:len(v)-1]
		case "short":
			return append(v[:3:3], v[4:]...)
		case "error":
			var m map[string]json.RawMessage
			_ = json.Unmarshal(v[4], &m)
			v[4], _ = json.Marshal(map[string]any{"jsonrpc": "2.0", "id": m["id"], "error": map[string]any{"code": -32000, "message": "header not found"}})
		case "null":
			var m map[string]json.RawMessage
			_ = json.Unmarshal(v[3], &m)
			v[3], _ = json.Marshal(map[string]any{"jsonrpc": "2.0", "id": m["id"], "result": nil})
		}
		return v
	}
	r.mu.Unlock()
	time.Sleep(3 * time.Second)
	after := r.count("head=")
	sent := joinSent(r.since(from), "place")
	r.mu.Lock()
	r.mangle = nil
	r.mu.Unlock()
	if after > heads+1 || len(sent) != 0 {
		t.Fatalf("%d frames accepted and %d placements sent on a bad answer", after-heads, len(sent))
	}
}

// With an open position its ids and details are read at the frame's own height and reach the risk check.
func TestJoinFramePosition(t *testing.T) {
	r := joinNew(t, nil)
	r.start()
	r.six()
	reply := func(k joinCall, v any) joinAct {
		b, err := c.Venue.EncodeResult(v)
		if err != nil {
			t.Error(err)
		}
		return joinAct{Result: "0x" + big16(b)}
	}
	collateral := new(big.Int).Mul(big.NewInt(20000), big.NewInt(1000000))
	r.setHook(func(k joinCall) joinAct {
		switch {
		case strings.HasPrefix(k.Sig, "getAccount("):
			return reply(k, c.GetAccountResult{State: c.GetAccountResultState{Collateral: collateral, EquityUsd: new(big.Int).Mul(collateral, big.NewInt(c.USDPerCollateralUnit)), InitialMarginUsd: new(big.Int), MaintenanceMarginUsd: new(big.Int), Withdrawable: collateral, Volume14dUsd: new(big.Int), PositionCount: big.NewInt(1), OpenOrderCount: big.NewInt(int64(len(r.resting())))}})
		case strings.HasPrefix(k.Sig, "getUserPositionIds("):
			return reply(k, c.GetUserPositionIdsResult{PositionIds: []*big.Int{big.NewInt(77)}})
		case strings.HasPrefix(k.Sig, "getPositionDetails("):
			size := new(big.Int).Div(dollars(1), big.NewInt(1000))
			return reply(k, c.GetPositionDetailsResult{Details: c.GetPositionDetailsResultDetails{PositionId: big.NewInt(77), User: r.n.owner, MarketId: new(big.Int), IsLong: true, SizeBase: size, SizeUsdAtMark: dollars(60), EntryPrice: dollars(60000), Leverage: dollars(1), UnrealizedPnlUsd: new(big.Int), FundingOwedUsd: new(big.Int), LiquidationPrice: new(big.Int), TakeProfitPrice: new(big.Int), StopLossPrice: new(big.Int), OpenedAt: big.NewInt(1)}})
		}
		return joinAct{}
	})
	r.until("the position in the report", 8*time.Second, func() bool {
		for _, l := range strings.Split(r.text(), "\n") {
			if strings.HasPrefix(l, "head=") && joinFields(l)["inventory"] != 0 {
				return true
			}
		}
		return false
	})
	for _, k := range r.since(0) {
		if strings.HasPrefix(k.Sig, "getPosition") && !strings.HasPrefix(k.Tag, "0x") {
			t.Fatalf("the position was read at %q", k.Tag)
		}
	}
}

func big16(b []byte) string {
	const h = "0123456789abcdef"
	v := make([]byte, 0, 2*len(b))
	for _, x := range b {
		v = append(v, h[x>>4], h[x&15])
	}
	return string(v)
}

// The phases line: parts that add up to the step and do not overlap.
func TestJoinFramePhases(t *testing.T) {
	r := joinNew(t, nil)
	r.setHook(slowReads(60 * time.Millisecond))
	r.start()
	r.six()
	time.Sleep(3 * time.Second)
	lines := strings.Split(r.text(), "\n")
	sentSteps, idle := 0, 0
	names := []string{"frame_ms", "checks_ms", "probe_ms", "sign_ms", "save_ms", "send_ms", "settle_ms", "other_ms"}
	for i, l := range lines {
		if !strings.HasPrefix(l, "step_ms=") {
			continue
		}
		if i+1 >= len(lines) || !strings.HasPrefix(lines[i+1], "phases ") {
			t.Fatalf("no phases line after %q", l)
		}
		s, v := joinFields(l), joinFields(lines[i+1])
		sum := int64(0)
		for _, n := range names {
			x, ok := v[n]
			if !ok || x < 0 {
				t.Fatalf("%s in %s", n, lines[i+1])
			}
			sum += x
		}
		if d := sum - s["step_ms"]; d > 20 || d < -20 {
			t.Errorf("parts %d, step %d: %s", sum, s["step_ms"], lines[i+1])
		}
		if v["other_ms"] > 150 {
			t.Errorf("unexplained time: %s", lines[i+1])
		}
		if v["sent"] > 0 {
			sentSteps++
			if v["send_ms"]+v["settle_ms"] == 0 || v["probe_ms"] == 0 {
				t.Errorf("a sending step without its parts: %s", lines[i+1])
			}
		} else {
			idle++
		}
	}
	if sentSteps == 0 || idle == 0 {
		t.Fatalf("sending %d, idle %d", sentSteps, idle)
	}
}

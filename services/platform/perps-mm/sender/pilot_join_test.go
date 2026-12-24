package sender

// Tests of the joined pilot. Every one runs the real serve against the fake node, through a
// front that delays, refuses, alters or records calls, and judges the node's records and the pilot's output.
// JOIN=1 is needed. One test a process: serve prints to standard output.
import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"math/big"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	c "github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/contract"
	"github.com/ethereum/go-ethereum/common/hexutil"
	"github.com/ethereum/go-ethereum/core/types"
)

type joinCall struct {
	At       time.Time
	Method   string
	Sig      string // of an eth_call
	Tag      string // the block asked for
	Kind     string // of a sent transaction: place or cancel
	Cloid    Client
	Nonce    uint64
	Hash     string
	Deadline uint64
	Batch    int64  // number of the batch it came in, 0 for a request of its own
	Order    string // the order asked for
	PinMS    int64  // at a sent placement: age of the newest pin's block
	FeedMS   int64  // and of the price at that pin
}

type joinAct struct {
	Delay  time.Duration
	Status int
	Body   string
	Head   func(map[string]any) // alters a header reply
	Result string               // answers with this result, the node is not asked
	After  time.Duration        // the node takes the call, its answer comes this much later
}

type joinRun struct {
	t      *testing.T
	n      *fakeNode
	mu     sync.Mutex
	hook   func(joinCall) joinAct
	calls  []joinCall
	pin    uint64
	dir    string
	cfg    PilotConfig
	out    *os.File
	cancel context.CancelFunc
	done   chan error
	stdout *os.File
	ended  bool
	batch  atomic.Int64
	mangle func(int64, []json.RawMessage) []json.RawMessage // alters the answers of a batch
}

type joinBatch struct{}

// serveBatch puts every element through serveHTTP, one after another: the node works through a batch in sequence
// (measured 2026-12-23: 11 reads 3.2 s, one combined call 0.7 s).
func (r *joinRun) serveBatch(w http.ResponseWriter, q *http.Request, calls []json.RawMessage) {
	id := r.batch.Add(1)
	out := make([]json.RawMessage, 0, len(calls))
	for _, body := range calls {
		rec := httptest.NewRecorder()
		one := q.Clone(context.WithValue(q.Context(), joinBatch{}, id))
		one.Body = io.NopCloser(bytes.NewReader(body))
		r.serveHTTP(rec, one)
		if rec.Code != http.StatusOK {
			w.WriteHeader(rec.Code)
			_, _ = w.Write(rec.Body.Bytes())
			return
		}
		out = append(out, rec.Body.Bytes())
	}
	if r.mangle != nil {
		out = r.mangle(id, out)
	}
	w.Header().Set("content-type", "application/json")
	_ = json.NewEncoder(w).Encode(out)
}

// serveCombined puts every inner read of a combined call through serveHTTP at once, so a delay counts once.
// A status, or an error that says the node is busy, refuses the whole call; any other error is that read's failure.
func (r *joinRun) serveCombined(w http.ResponseWriter, q *http.Request, rid json.RawMessage, inner []combinedCall, tag json.RawMessage) {
	id := r.batch.Add(1)
	recs := make([]*httptest.ResponseRecorder, len(inner))
	var all sync.WaitGroup
	for i, x := range inner {
		recs[i] = httptest.NewRecorder()
		body, _ := json.Marshal(map[string]any{"jsonrpc": "2.0", "id": i, "method": "eth_call", "params": []any{map[string]any{"to": x.Target.Hex(), "data": hexutil.Encode(x.CallData)}, tag}})
		one := q.Clone(context.WithValue(q.Context(), joinBatch{}, id))
		one.Body = io.NopCloser(bytes.NewReader(body))
		all.Add(1)
		go func() { defer all.Done(); r.serveHTTP(recs[i], one) }()
	}
	all.Wait()
	if q.Context().Err() != nil {
		return
	}
	out := make([]json.RawMessage, 0, len(inner))
	for _, rec := range recs {
		if rec.Code != http.StatusOK {
			w.WriteHeader(rec.Code)
			_, _ = w.Write(rec.Body.Bytes())
			return
		}
		out = append(out, rec.Body.Bytes())
	}
	r.mu.Lock()
	mangle := r.mangle
	r.mu.Unlock()
	if mangle != nil {
		out = mangle(id, out)
	}
	results := make([]combinedResult, len(out))
	for i, b := range out {
		var v struct {
			Result string
			Error  *struct {
				Message string
				Data    string
			}
		}
		_ = json.Unmarshal(b, &v)
		if v.Error != nil {
			if strings.Contains(v.Error.Message, "busy") || strings.Contains(v.Error.Message, "rate limit") {
				_, _ = fmt.Fprintf(w, `{"jsonrpc":"2.0","id":%s,"error":{"code":-32000,"message":%q}}`, rid, v.Error.Message)
				return
			}
			results[i].ReturnData, _ = hexutil.Decode(v.Error.Data)
			continue
		}
		results[i].Success = true
		results[i].ReturnData, _ = hexutil.Decode(v.Result)
	}
	reply, err := encodeCombinedResults(results)
	if err != nil {
		r.t.Error(err)
	}
	w.Header().Set("content-type", "application/json")
	_, _ = fmt.Fprintf(w, `{"jsonrpc":"2.0","id":%s,"result":%q}`, rid, hexutil.Encode(reply))
}

func (r *joinRun) serveHTTP(w http.ResponseWriter, q *http.Request) {
	body, _ := io.ReadAll(q.Body)
	if b := bytes.TrimSpace(body); len(b) > 0 && b[0] == '[' {
		var calls []json.RawMessage
		if json.Unmarshal(b, &calls) == nil && len(calls) > 0 {
			r.serveBatch(w, q, calls)
			return
		}
	}
	var m struct {
		ID     json.RawMessage
		Method string
		Params []json.RawMessage
	}
	_ = json.Unmarshal(body, &m)
	k := joinCall{At: time.Now(), Method: m.Method}
	k.Batch, _ = q.Context().Value(joinBatch{}).(int64)
	switch m.Method {
	case "eth_getBlockByNumber":
		_ = json.Unmarshal(m.Params[0], &k.Tag)
	case "eth_call":
		var a struct{ To, Data, Input string }
		_ = json.Unmarshal(m.Params[0], &a)
		if a.Data == "" {
			a.Data = a.Input
		}
		if a.To == "" && len(m.Params) > 1 {
			b, _ := hexutil.Decode(a.Data)
			inner, err := decodeCombinedCall(b)
			if err != nil {
				r.t.Errorf("a call without a target that is no combined call: %v", err)
				return
			}
			r.serveCombined(w, q, m.ID, inner, m.Params[1])
			return
		}
		if len(m.Params) > 1 {
			_ = json.Unmarshal(m.Params[1], &k.Tag)
		}
		codec := c.Venue
		if strings.EqualFold(a.To, c.Feed) {
			codec = c.PriceFeed
		}
		if b, err := hexutil.Decode(a.Data); err == nil {
			var arg any
			k.Sig, arg, _ = codec.DecodeCall(b)
			if x, ok := arg.(c.GetOrderDetailsArgs); ok {
				k.Order = x.OrderId.String()
			}
		}
	case "eth_sendRawTransaction":
		var raw string
		_ = json.Unmarshal(m.Params[0], &raw)
		b, _ := hexutil.Decode(raw)
		tx := new(types.Transaction)
		if tx.UnmarshalBinary(b) == nil {
			k.Nonce, k.Hash = tx.Nonce(), tx.Hash().Hex()
			_, arg, _ := c.Venue.DecodeCall(tx.Data())
			switch x := arg.(type) {
			case c.PlaceOrderArgs:
				k.Kind, k.Cloid = "place", x.P.Cloid
				k.Deadline = x.P.Deadline
			case c.CancelByCloidArgs:
				k.Kind, k.Cloid = "cancel", x.Cloid
			}
		}
		if k.Kind == "place" {
			r.mu.Lock()
			pin := r.pin
			r.mu.Unlock()
			at := r.n.started.Add(time.Duration(pin-1) * 200 * time.Millisecond)
			r.n.mu.Lock()
			feed := r.n.feedStamp(pin, r.n.states[pin].feedTime)
			r.n.mu.Unlock()
			k.PinMS, k.FeedMS = k.At.UnixMilli()-at.Unix()*1000, k.At.UnixMilli()-int64(feed)
		}
	}
	r.mu.Lock()
	r.calls = append(r.calls, k)
	hook := r.hook
	r.mu.Unlock()
	var act joinAct
	if hook != nil {
		act = hook(k)
	}
	if act.Delay > 0 {
		select {
		case <-time.After(act.Delay):
		case <-q.Context().Done():
			return
		}
	}
	if act.Status != 0 {
		w.WriteHeader(act.Status)
		_, _ = w.Write([]byte(act.Body))
		return
	}
	if act.Body != "" {
		_, _ = fmt.Fprintf(w, `{"jsonrpc":"2.0","id":%s,"error":{"code":-32000,"message":%q}}`, m.ID, act.Body)
		return
	}
	if act.Result != "" {
		_, _ = fmt.Fprintf(w, `{"jsonrpc":"2.0","id":%s,"result":%q}`, m.ID, act.Result)
		return
	}
	rec := httptest.NewRecorder()
	q.Body = io.NopCloser(bytes.NewReader(body))
	r.n.handle(rec, q)
	reply := rec.Body.Bytes()
	if act.After > 0 {
		select {
		case <-time.After(act.After):
		case <-q.Context().Done():
			return
		}
	}
	if m.Method == "eth_getBlockByNumber" {
		var v map[string]any
		if json.Unmarshal(reply, &v) == nil {
			if h, ok := v["result"].(map[string]any); ok {
				if act.Head != nil {
					act.Head(h)
					reply, _ = json.Marshal(v)
				}
				if k.Tag == "latest" {
					x, _ := hexutil.DecodeUint64(h["number"].(string))
					r.mu.Lock()
					r.pin = x
					r.mu.Unlock()
				}
			}
		}
	}
	w.Header().Set("content-type", "application/json")
	w.WriteHeader(rec.Code)
	_, _ = w.Write(reply)
}

func joinNeeds(t *testing.T) {
	t.Helper()
	if os.Getenv("JOIN") == "" {
		t.Skip("set JOIN=1")
	}
}

// joinNew prepares node, front and journal. start runs the real serve.
func joinNew(t *testing.T, configure func(*joinRun)) *joinRun {
	t.Helper()
	joinNeeds(t)
	n := newFakeNode(t)
	n.readLatency, n.miningDelay = 0, 100*time.Millisecond
	r := &joinRun{t: t, n: n, dir: t.TempDir(), stdout: os.Stdout}
	front := httptest.NewServer(http.HandlerFunc(r.serveHTTP))
	t.Cleanup(front.Close)
	if err := os.Chmod(r.dir, 0700); err != nil {
		t.Fatal(err)
	}
	r.cfg, _ = fakeConfig(n, r.dir)
	r.cfg.RPC = front.URL
	capital := new(big.Int).Mul(big.NewInt(20000), big.NewInt(c.Scale))
	b, _ := json.Marshal(pilotJournal{Owner: n.owner, Open: capital, Peak: new(big.Int).Set(capital), GasUSD: new(big.Int), Owned: map[string]bool{}, Started: time.Now().Unix()})
	if err := os.WriteFile(filepath.Join(r.dir, "journal.json"), b, 0600); err != nil {
		t.Fatal(err)
	}
	var err error
	if r.out, err = os.Create(filepath.Join(t.TempDir(), "out")); err != nil {
		t.Fatal(err)
	}
	if configure != nil {
		configure(r)
	}
	return r
}

func (r *joinRun) start() {
	ctx, cancel := context.WithCancel(context.Background())
	r.cancel, r.done = cancel, make(chan error, 1)
	os.Stdout = r.out
	go func() { _, err := RunPilot(ctx, r.cfg, "serve"); r.done <- err }()
	r.t.Cleanup(func() {
		r.finish()
		if r.t.Failed() {
			lines := strings.Split(r.text(), "\n")
			fmt.Printf("last lines of %d:\n%s\n", len(lines), strings.Join(lines[max(0, len(lines)-25):], "\n"))
		}
	})
}

// finish stops serve as an operator does and checks what holds in every run.
func (r *joinRun) finish() {
	if r.ended {
		return
	}
	r.ended = true
	r.setHook(nil)
	_ = os.WriteFile(filepath.Join(r.dir, "stop"), nil, 0600)
	select {
	case <-r.done:
	case <-time.After(20 * time.Second):
		r.t.Error("serve did not end within 20 s of a stop")
		r.cancel()
		<-r.done
	}
	r.cancel()
	os.Stdout = r.stdout
	r.n.mu.Lock()
	left, unknown := len(r.n.orders), r.n.unknown
	r.n.mu.Unlock()
	if left != 0 || len(unknown) != 0 {
		r.t.Errorf("left %d orders, unknown calls %v", left, unknown)
	}
	places := 0
	for _, k := range r.since(0) {
		if k.Kind == "place" {
			places++
			if k.PinMS > 5000 || k.FeedMS > 10000 {
				r.t.Errorf("placement sent on an aged pin: block %d ms, price %d ms", k.PinMS, k.FeedMS)
			}
		}
	}
	for _, l := range strings.Split(r.text(), "\n") {
		if !strings.Contains(l, `halt="stale price"`) {
			continue
		}
		v := joinFields(l)
		if len(v) != 4 || !(v["source_age_ms"] > v["source_bound_ms"] || v["pinned_head_age_ms"] > v["head_bound_ms"]) {
			// Zero sources, a zero mark or an unset flag stop the pilot at any age.
			if !r.n.noSources && !r.n.markZero && !r.n.feedStale && !r.n.markStale {
				r.t.Errorf("a stale halt with no age over its bound: %s", l)
			}
		}
	}
}

var joinField = regexp.MustCompile(`([a-z0-9_]+)=(-?\d+)\b`)

func joinFields(line string) map[string]int64 {
	v := map[string]int64{}
	for _, m := range joinField.FindAllStringSubmatch(line, -1) {
		v[m[1]], _ = strconv.ParseInt(m[2], 10, 64)
	}
	return v
}

func (r *joinRun) setHook(h func(joinCall) joinAct) { r.mu.Lock(); r.hook = h; r.mu.Unlock() }
func (r *joinRun) text() string                     { b, _ := os.ReadFile(r.out.Name()); return string(b) }
func (r *joinRun) count(s string) int               { return strings.Count(r.text(), s) }
func (r *joinRun) seen() int                        { r.mu.Lock(); defer r.mu.Unlock(); return len(r.calls) }
func (r *joinRun) since(i int) []joinCall {
	r.mu.Lock()
	defer r.mu.Unlock()
	return append([]joinCall(nil), r.calls[i:]...)
}
func (r *joinRun) resting() map[Client]uint64 {
	r.n.mu.Lock()
	defer r.n.mu.Unlock()
	v := map[Client]uint64{}
	for _, o := range r.n.orders {
		v[Client(o.Cloid)] = o.Deadline
	}
	return v
}

func (r *joinRun) until(what string, d time.Duration, ok func() bool) {
	r.t.Helper()
	for end := time.Now().Add(d); time.Now().Before(end); time.Sleep(20 * time.Millisecond) {
		if ok() {
			return
		}
	}
	r.t.Fatalf("not within %s: %s (resting %d)", d, what, len(r.resting()))
}

func (r *joinRun) six() {
	r.t.Helper()
	r.until("six orders", 15*time.Second, func() bool { return len(r.resting()) == 6 })
}

func joinSent(calls []joinCall, kind string) (v []joinCall) {
	seen := map[uint64]bool{}
	for _, k := range calls {
		if k.Kind != "" && (kind == "" || k.Kind == kind) && !seen[k.Nonce] {
			seen[k.Nonce] = true
			v = append(v, k)
		}
	}
	return
}

// joinFeed lets the script freeze the price's own time and renew it once at a chosen second.
type joinFeed struct {
	mu          sync.Mutex
	from, renew int64 // unix seconds; zero is not set
	next        int64 // the renewed price's own second
}

func (f *joinFeed) at(_ uint64, at time.Time) uint64 {
	f.mu.Lock()
	defer f.mu.Unlock()
	s := at.Unix()
	if f.from == 0 || s < f.from {
		return uint64(s/5*5) * 1000
	}
	if f.renew != 0 && s >= f.renew {
		if f.next != 0 {
			return uint64(f.next) * 1000
		}
		return uint64(s/5*5) * 1000
	}
	return uint64(f.from/5*5) * 1000
}

// staleStep holds the price at F, renews it at F+renewAfter, and makes the snapshot that starts at an age of
// startAge or more take hold: its last header call is delayed. It returns the index of the first call after that.
func (r *joinRun) staleStep(f *joinFeed, renewAfter, next int64, startAge, hold time.Duration, after func(i int, k joinCall) joinAct, during func()) (first *int, frozen int64) {
	now := time.Now().Unix()
	from := (now/5 + 1) * 5
	f.mu.Lock()
	f.from, f.renew, f.next = from, 0, 0
	if renewAfter != 0 {
		f.renew = from + renewAfter
	}
	if next != 0 {
		f.next = from + next
	}
	f.mu.Unlock()
	armed, held := false, false
	idx, n := -1, 0
	var mu sync.Mutex
	r.setHook(func(k joinCall) joinAct {
		mu.Lock()
		defer mu.Unlock()
		if held {
			n++
			if after != nil {
				return after(n, k)
			}
			return joinAct{}
		}
		if k.Method != "eth_getBlockByNumber" {
			return joinAct{}
		}
		if k.Tag == "latest" {
			armed = time.Since(time.Unix(from, 0)) >= startAge
			if armed && during != nil {
				during()
			}
			return joinAct{}
		}
		if armed {
			held = true
			idx = r.seen()
			return joinAct{Delay: hold}
		}
		return joinAct{}
	})
	return &idx, from
}

const joinOK = "price reread ok"

func TestJoinRereadGoodKeepsBook(t *testing.T) {
	f := new(joinFeed)
	r := joinNew(t, func(r *joinRun) { r.n.feedMS = f.at })
	r.start()
	r.six()
	before := r.resting()
	idx, from := r.staleStep(f, 10, 0, 9300*time.Millisecond, 1300*time.Millisecond, nil, nil)
	r.until("a fresh read", 20*time.Second, func() bool { return r.count("price reread ") > 0 })
	time.Sleep(1500 * time.Millisecond)
	if r.count(joinOK) != 1 || r.count("halt=") != 0 {
		t.Fatalf("reread ok %d, halts %d", r.count(joinOK), r.count("halt="))
	}
	if got := joinSent(r.since(*idx), ""); len(got) != 0 {
		t.Fatalf("%d transactions after the fresh read", len(got))
	}
	now := r.resting()
	for id := range before {
		if _, ok := now[id]; !ok {
			t.Fatal("an order was lost")
		}
	}
	text := r.text()
	if rest := text[strings.Index(text, joinOK):]; !strings.Contains(rest, "head=") {
		t.Fatal("no ordinary step after the fresh read")
	}
	_ = from
}

// Every call of the fresh read is slow, as at the start of a minute: it must still fit. JOIN_CASE is the delay in ms.
func TestJoinRereadSlowKeepsBook(t *testing.T) {
	joinNeeds(t)
	ms, _ := strconv.Atoi(os.Getenv("JOIN_CASE"))
	if ms == 0 {
		t.Skip("JOIN_CASE=434|600")
	}
	f := new(joinFeed)
	r := joinNew(t, func(r *joinRun) { r.n.feedMS = f.at })
	r.start()
	r.six()
	idx, _ := r.staleStep(f, 10, 0, 9300*time.Millisecond, 1300*time.Millisecond, func(i int, k joinCall) joinAct {
		if i >= 1 && i <= 4 {
			return joinAct{Delay: time.Duration(ms) * time.Millisecond}
		}
		return joinAct{}
	}, nil)
	r.until("a fresh read", 20*time.Second, func() bool { return r.count("price reread ") > 0 })
	time.Sleep(1500 * time.Millisecond)
	if r.count(joinOK) != 1 || r.count("halt=") != 0 {
		t.Fatalf("reread ok %d, halts %d", r.count(joinOK), r.count("halt="))
	}
	if got := joinSent(r.since(*idx), "cancel"); len(got) != 0 {
		t.Fatalf("%d cancellations after the fresh read", len(got))
	}
}

// joinPull is the common end of a stale pull: six cancellations soon, verified zero, then resuming.
func (r *joinRun) joinPull(idx *int, limit time.Duration, reread string) {
	r.t.Helper()
	r.until("the stale halt", 20*time.Second, func() bool { return r.count(`halt="stale price"`) > 0 })
	r.until("verified zero", 8*time.Second, func() bool { return r.count("halt verified zero") > 0 })
	calls := r.since(*idx)
	cancels := joinSent(calls, "cancel")
	if len(cancels) != 6 || len(joinSent(calls, "place")) != 0 && calls[0].Kind == "place" {
		r.t.Errorf("%d cancellations", len(cancels))
	}
	if len(calls) > 0 && len(cancels) > 0 {
		// calls[0] is the first call after the held header, so the snapshot has just ended.
		d := cancels[0].At.Sub(calls[0].At)
		fmt.Fprintf(r.stdout, "PULL first cancellation %d ms after the snapshot (%s)\n", d.Milliseconds(), reread)
		if d > limit {
			r.t.Errorf("first cancellation after %s, limit %s", d, limit)
		}
	}
	if n := r.count("price reread "); reread == "none" && n != 0 || reread != "none" && r.count("price reread "+reread) != 1 {
		r.t.Errorf("fresh reads: %d, wanted %q", n, reread)
	}
	r.until("resuming", 30*time.Second, func() bool { return r.count("resuming height=") > 0 })
}

func TestJoinRereadOldPulls(t *testing.T) {
	f := new(joinFeed)
	r := joinNew(t, func(r *joinRun) { r.n.feedMS = f.at })
	r.start()
	r.six()
	idx, _ := r.staleStep(f, 14, 0, 9300*time.Millisecond, 1300*time.Millisecond, nil, nil)
	r.joinPull(idx, 700*time.Millisecond, "old")
}

// The fresh read is four calls: head, price, mark, head again. JOIN_CASE is call,fault.
func TestJoinRereadFailedReadPulls(t *testing.T) {
	joinNeeds(t)
	call, _ := strconv.Atoi(strings.Split(os.Getenv("JOIN_CASE")+",", ",")[0])
	fault := strings.Split(os.Getenv("JOIN_CASE")+",", ",")[1]
	if call == 0 {
		t.Skip("JOIN_CASE=1..4,error|429|busy|hang|older|fork|changed")
	}
	f := new(joinFeed)
	r := joinNew(t, func(r *joinRun) { r.n.feedMS = f.at })
	r.start()
	r.six()
	var pinned string
	var once sync.Once
	begun := time.Time{}
	idx, _ := r.staleStep(f, 10, 0, 9300*time.Millisecond, 1300*time.Millisecond, func(i int, k joinCall) joinAct {
		if i == 1 {
			begun = time.Now()
		}
		// A refusal is retried by the pilot: it must last for the whole fresh read.
		if fault == "429" || fault == "busy" {
			if i >= call && time.Since(begun) < 1980*time.Millisecond && k.Kind == "" {
				if fault == "429" {
					return joinAct{Status: 429, Body: "server busy"}
				}
				return joinAct{Body: "eth_call rejected due to rate limit: server busy"}
			}
			return joinAct{}
		}
		if i != call {
			return joinAct{}
		}
		var a joinAct
		once.Do(func() {
			switch fault {
			case "error":
				a = joinAct{Body: "internal failure"}
			case "hang":
				a = joinAct{Delay: 5 * time.Second}
			case "older":
				a = joinAct{Head: func(h map[string]any) {
					x, _ := hexutil.DecodeUint64(h["number"].(string))
					r.n.mu.Lock()
					old := r.n.header(x - 40)
					r.n.mu.Unlock()
					for key, v := range old {
						h[key] = v
					}
				}}
			case "fork":
				a = joinAct{Head: func(h map[string]any) {
					h["number"] = pinned
					h["hash"] = "0x" + strings.Repeat("ab", 32)
				}}
			case "changed":
				a = joinAct{Head: func(h map[string]any) { h["hash"] = "0x" + strings.Repeat("cd", 32) }}
			}
		})
		return a
	}, func() {
		// the pin of the held snapshot, for the fork
		r.n.mu.Lock()
		pinned = hexutil.EncodeUint64(r.n.height())
		r.n.mu.Unlock()
	})
	r.joinPull(idx, 2200*time.Millisecond, "failed")
}

// JOIN_CASE: old, sources, mark, chain, markflag. Nothing is read again when the price was bad from the start.
func TestJoinRereadNoReadWhenBadFromStart(t *testing.T) {
	joinNeeds(t)
	what := os.Getenv("JOIN_CASE")
	f := new(joinFeed)
	r := joinNew(t, func(r *joinRun) { r.n.feedMS = f.at })
	r.start()
	r.six()
	at := r.seen()
	if what == "old" {
		// Hold one snapshot's first call so that the next one starts with the price already over its bound.
		from := (time.Now().Unix()/5 + 1) * 5
		f.mu.Lock()
		f.from, f.renew = from, from+14
		f.mu.Unlock()
		held := false
		r.setHook(func(k joinCall) joinAct {
			age := time.Since(time.Unix(from, 0))
			if !held && k.Tag == "latest" && age > 9*time.Second {
				held = true
				return joinAct{Delay: 10200*time.Millisecond - age}
			}
			return joinAct{}
		})
		// The held step itself started below the bound: only the output of a read is judged for the later ones.
		r.until("the stale halt", 25*time.Second, func() bool { return r.count(`halt="stale price"`) > 0 })
		r.until("resuming", 30*time.Second, func() bool { return r.count("resuming height=") > 0 })
		if n := r.count(joinOK); n != 0 {
			t.Fatalf("%d fresh reads said ok on an old price", n)
		}
		return
	}
	r.n.mu.Lock()
	switch what {
	case "sources":
		r.n.noSources = true
	case "mark":
		r.n.markZero = true
	case "chain":
		r.n.feedStale = true
	case "markflag":
		r.n.markStale = true
	default:
		r.n.mu.Unlock()
		t.Skip("JOIN_CASE not set")
	}
	r.n.mu.Unlock()
	r.until("a halt", 5*time.Second, func() bool { return r.count("halt=") > 0 })
	r.until("zero orders", 8*time.Second, func() bool { return len(r.resting()) == 0 })
	if r.count("price reread ") != 0 || len(joinSent(r.since(at), "cancel")) != 6 {
		t.Fatalf("fresh reads %d, cancellations %d", r.count("price reread "), len(joinSent(r.since(at), "cancel")))
	}
	r.n.mu.Lock()
	r.n.noSources, r.n.markZero, r.n.feedStale, r.n.markStale = false, false, false, false
	r.n.mu.Unlock()
	r.n.noSources = false
	// The halt line is judged by finish only for age stops; here the flags were off.
	r.finishFlags()
}

func (r *joinRun) finishFlags() {
	r.ended = true
	_ = os.WriteFile(filepath.Join(r.dir, "stop"), nil, 0600)
	<-r.done
	r.cancel()
	os.Stdout = r.stdout
}

// The price renewed once is itself about to age: the next slow step must pull without a second read.
func TestJoinRereadOnceOnly(t *testing.T) {
	f := new(joinFeed)
	r := joinNew(t, func(r *joinRun) { r.n.feedMS = f.at })
	r.start()
	r.six()
	second := false
	idx, _ := r.staleStep(f, 10, 2, 9300*time.Millisecond, 1300*time.Millisecond, func(i int, k joinCall) joinAct {
		// Calls 1 to 4 are the fresh read; the next pinned header after them ends the second snapshot.
		if i > 4 && !second && k.Method == "eth_getBlockByNumber" && k.Tag != "latest" {
			second = true
			return joinAct{Delay: 2 * time.Second}
		}
		return joinAct{}
	}, nil)
	r.until("the stale halt", 20*time.Second, func() bool { return r.count(`halt="stale price"`) > 0 })
	if r.count(joinOK) != 1 || r.count("price reread ") != 1 {
		t.Fatalf("fresh reads %d, ok %d", r.count("price reread "), r.count(joinOK))
	}
	_ = idx
	r.until("verified zero", 8*time.Second, func() bool { return r.count("halt verified zero") > 0 })
	// After a full pull a new read is allowed.
	f.mu.Lock()
	f.renew, f.next = 0, 0
	f.from = 0
	f.mu.Unlock()
	r.setHook(nil)
	r.six()
	r.staleStep(f, 10, 0, 9300*time.Millisecond, 1300*time.Millisecond, nil, nil)
	r.until("a second read", 20*time.Second, func() bool { return r.count(joinOK) == 2 })
}

// Stale, aged pin, stale: the aged pin in between does not allow another read.
func TestJoinRereadNotReopenedByAgedPin(t *testing.T) {
	f := new(joinFeed)
	r := joinNew(t, func(r *joinRun) { r.n.feedMS = f.at; r.n.headLag = 2 * time.Second })
	r.start()
	r.six()
	step := 0
	// The renewed price is 5 s younger: fresh for the aged-pin step (about 2.9 s), stale again after it.
	r.staleStep(f, 8, 5, 9300*time.Millisecond, 1300*time.Millisecond, func(i int, k joinCall) joinAct {
		if i > 4 && k.Method == "eth_getBlockByNumber" && k.Tag != "latest" {
			step++
			if step == 1 {
				return joinAct{Delay: 3100 * time.Millisecond}
			}
			if step == 2 {
				return joinAct{Delay: 1900 * time.Millisecond}
			}
		}
		return joinAct{}
	}, nil)
	r.until("the stale halt", 25*time.Second, func() bool { return r.count(`halt="stale price"`) > 0 })
	if r.count("price reread ") != 1 || r.count(joinOK) != 1 {
		t.Fatalf("fresh reads %d, ok %d", r.count("price reread "), r.count(joinOK))
	}
	if step < 2 {
		t.Fatalf("the aged step did not happen: %d", step)
	}
}

// Two orders are missing, so the step would place: nothing is sent until the next snapshot, then two are placed.
func TestJoinRereadNoOrderBetween(t *testing.T) {
	f := new(joinFeed)
	r := joinNew(t, func(r *joinRun) { r.n.feedMS = f.at })
	r.start()
	r.six()
	idx, _ := r.staleStep(f, 10, 0, 9300*time.Millisecond, 1300*time.Millisecond, nil, func() {
		r.n.mu.Lock()
		defer r.n.mu.Unlock()
		s, gone := r.n.states[r.n.lastApplied], 0
		for id := range s.orders {
			if gone < 2 {
				delete(s.orders, id)
				gone++
			}
		}
	})
	r.until("a fresh read", 20*time.Second, func() bool { return r.count(joinOK) == 1 })
	r.until("two placements", 5*time.Second, func() bool { return len(joinSent(r.since(*idx), "place")) == 2 })
	latest := 0
	for _, k := range r.since(*idx) {
		if k.Tag == "latest" {
			latest++
		}
		if k.Kind != "" && latest < 2 { // the first is the fresh read's own head
			t.Fatalf("a %s was sent in the step of the fresh read", k.Kind)
		}
	}
	if n := len(joinSent(r.since(*idx), "cancel")); n != 0 || r.count("halt=") != 0 {
		t.Fatalf("%d cancellations, halts %d", n, r.count("halt="))
	}
}

// JOIN_CASE: daily, total, operator, signal, in the very step in which the price aged.
func TestJoinRereadOtherStopsWin(t *testing.T) {
	joinNeeds(t)
	what := os.Getenv("JOIN_CASE")
	want := map[string]string{"daily": "daily loss", "total": "total loss", "operator": "operator stop", "signal": "signal"}[what]
	if want == "" {
		t.Skip("JOIN_CASE not set")
	}
	f := new(joinFeed)
	r := joinNew(t, func(r *joinRun) { r.n.feedMS = f.at })
	r.start()
	r.six()
	idx, _ := r.staleStep(f, 10, 0, 9300*time.Millisecond, 1300*time.Millisecond, func(i int, k joinCall) joinAct {
		if what == "signal" && i == 1 {
			r.cancel()
		}
		return joinAct{}
	}, func() {
		r.n.mu.Lock()
		defer r.n.mu.Unlock()
		switch what {
		case "daily":
			r.n.equityLoss = 250
		case "total":
			r.n.equityLoss = 450
		case "operator":
			_ = os.WriteFile(filepath.Join(r.dir, "stop"), nil, 0600)
		}
	})
	r.until("the end of serve", 25*time.Second, func() bool { return len(r.done) == 1 })
	if r.count(fmt.Sprintf("halt=%q", want)) != 1 || r.count("halt verified zero") != 1 || r.count("resuming") != 0 {
		t.Fatalf("wanted %q and a verified zero", want)
	}
	if n := len(joinSent(r.since(*idx), "cancel")); n != 6 {
		t.Fatalf("%d cancellations", n)
	}
	if n := r.count("price reread "); what != "signal" && n != 0 {
		t.Fatalf("%d fresh reads", n)
	}
}

// The step has under half a second left when the fresh read begins, and that read hangs.
func TestJoinRereadShortBudget(t *testing.T) {
	f := new(joinFeed)
	r := joinNew(t, func(r *joinRun) { r.n.feedMS = f.at })
	r.start()
	r.six()
	r.staleStep(f, 10, 0, 6600*time.Millisecond, 3600*time.Millisecond, func(i int, k joinCall) joinAct {
		if i == 1 {
			return joinAct{Delay: 3 * time.Second}
		}
		return joinAct{}
	}, nil)
	r.until("a halt", 20*time.Second, func() bool { return r.count("halt=") > 0 })
	if r.count(`halt="stale price"`) != 1 || r.count("watchdog timeout") != 0 {
		t.Fatal("not a stale-price pull")
	}
	r.until("resuming", 30*time.Second, func() bool { return r.count("resuming height=") > 0 })
}

// 150 s with the real 60 s quotes: about six renewals of one level each.
func TestJoinRenewsOneLevel(t *testing.T) {
	r := joinNew(t, func(r *joinRun) { r.n.miningDelay = 500 * time.Millisecond })
	r.start()
	r.six()
	began := time.Now()
	at := r.seen()
	time.Sleep(150 * time.Second)
	ended := time.Now()
	calls := r.since(at)
	low, zero, total, full := 6, 0, 0, 0
	r.n.mu.Lock()
	for _, b := range r.n.blockCounts {
		if b.At.After(began.Add(time.Second)) && b.At.Before(ended) {
			total++
			low = min(low, b.Orders)
			if b.Orders == 6 {
				full++
			}
			if b.Orders == 0 {
				zero++
			}
		}
	}
	r.n.mu.Unlock()
	cancels, places := joinSent(calls, "cancel"), joinSent(calls, "place")
	fmt.Fprintf(r.stdout, "RENEW cancels=%d places=%d low=%d full=%.1f%% zero=%d tx_per_min=%.1f\n", len(cancels), len(places), low, 100*float64(full)/float64(max(1, total)), zero, float64(len(cancels)+len(places))/ended.Sub(began).Minutes())
	if low < 4 {
		t.Errorf("only %d orders rested", low)
	}
	if len(cancels) < 8 || float64(len(cancels)+len(places))/ended.Sub(began).Minutes() > 14.5 {
		t.Errorf("%d cancellations, %d placements in 150 s", len(cancels), len(places))
	}
	for i := 0; i+1 < len(cancels); i += 2 {
		if cancels[i].Cloid[9] != cancels[i+1].Cloid[9] {
			t.Error("two levels in one renewal")
		}
	}
	// Deadlines of different levels stay ten seconds apart, both orders of a level share one.
	deadline := map[byte]uint64{}
	for _, k := range joinSent(r.since(0), "place") {
		if k.Deadline > uint64(k.At.Unix())+60 {
			t.Error("a quote longer than 60 s")
		}
		deadline[k.Cloid[9]] = k.Deadline
		for l, d := range deadline {
			if l != k.Cloid[9] && d > uint64(k.At.Unix()) && max(d, k.Deadline)-min(d, k.Deadline) < 10 {
				t.Errorf("levels %d and %d end %d s apart", l, k.Cloid[9], max(d, k.Deadline)-min(d, k.Deadline))
			}
		}
	}
	if r.count("halt=") != 0 {
		t.Error("a halt")
	}
}

// joinDue waits for the snapshot in which the earliest level has become due, and runs act before it is answered.
func (r *joinRun) joinDue(act func()) *int {
	idx, done := -1, false
	var mu sync.Mutex
	r.setHook(func(k joinCall) joinAct {
		if k.Tag != "latest" || k.Method != "eth_getBlockByNumber" {
			return joinAct{}
		}
		mu.Lock()
		defer mu.Unlock()
		if done {
			return joinAct{}
		}
		for _, d := range r.resting() {
			// Held until the level is surely due, so that the due level and the full pull meet in one step.
			if left := time.Until(time.Unix(int64(d)-10, 0)); left < 900*time.Millisecond {
				done, idx = true, r.seen()
				act()
				return joinAct{Delay: max(left, 0) + 100*time.Millisecond}
			}
		}
		return joinAct{}
	})
	return &idx
}

// JOIN_CASE: crossed, operator, stale. A due level never makes a full pull smaller.
func TestJoinFullPullTakesAll(t *testing.T) {
	joinNeeds(t)
	what := os.Getenv("JOIN_CASE")
	r := joinNew(t, nil)
	r.start()
	r.six()
	idx := r.joinDue(func() {
		r.n.mu.Lock()
		defer r.n.mu.Unlock()
		switch what {
		case "crossed":
			r.n.jumpAt, r.n.priceJump = r.n.lastApplied+1, new(big.Int).Mul(big.NewInt(60400), big.NewInt(c.Scale))
		case "operator":
			_ = os.WriteFile(filepath.Join(r.dir, "stop"), nil, 0600)
		case "stale":
			r.n.noSources = true
		}
	})
	r.until("six cancellations", 60*time.Second, func() bool { return *idx >= 0 && len(joinSent(r.since(*idx), "cancel")) >= 6 })
	cancels := joinSent(r.since(*idx), "cancel")
	latest := 0
	for _, k := range r.since(*idx) {
		if k.Tag == "latest" && k.At.Before(cancels[5].At) && k.At.After(cancels[0].At) {
			latest++
		}
	}
	if latest != 0 {
		t.Fatalf("the six cancellations were spread over %d snapshots", latest+1)
	}
	if what == "stale" {
		r.until("verified zero", 8*time.Second, func() bool { return r.count("halt verified zero") > 0 })
		r.finishFlags()
	}
}

// The receipts of a level's cancellation are refused as busy: the later steps settle it.
func TestJoinRenewalInterrupted(t *testing.T) {
	r := joinNew(t, nil)
	r.start()
	r.six()
	at, before := r.seen(), r.resting()
	refused, first := 0, time.Time{}
	var mu sync.Mutex
	r.setHook(func(k joinCall) joinAct {
		mu.Lock()
		defer mu.Unlock()
		if k.Kind == "cancel" && first.IsZero() {
			first = k.At
		}
		if k.Method == "eth_getTransactionReceipt" && !first.IsZero() && time.Since(first) < 6*time.Second {
			refused++
			return joinAct{Status: 429, Body: "server busy"}
		}
		return joinAct{}
	})
	r.until("a renewed level", 60*time.Second, func() bool { return len(joinSent(r.since(at), "place")) == 2 })
	cancels := joinSent(r.since(at), "cancel")
	if len(cancels) != 2 || cancels[0].Cloid[9] != cancels[1].Cloid[9] || refused == 0 || r.count("skip busy step") == 0 {
		t.Fatalf("%d cancellations, %d refusals, busy steps %d", len(cancels), refused, r.count("skip busy step"))
	}
	now, kept := r.resting(), 0
	for id := range before {
		if _, ok := now[id]; ok {
			kept++
		}
	}
	if kept != 4 || r.count("halt=") != 0 {
		t.Fatalf("%d of the other four orders kept, halts %d", kept, r.count("halt="))
	}
	b, _ := os.ReadFile(filepath.Join(r.dir, "journal.json"))
	if !bytes.Contains(b, []byte(`"Pulling":false`)) && !bytes.Contains(b, []byte(`"pulling":false`)) && bytes.Contains(bytes.ToLower(b), []byte(`"pulling":true`)) {
		t.Fatal("the journal says a full pull is under way")
	}
}

// TestJoinChild is serve in a process of its own, to be killed.
func TestJoinChild(t *testing.T) {
	path := os.Getenv("JOIN_CHILD")
	if path == "" {
		t.Skip("the child of TestJoinRenewalKilled")
	}
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	var cfg PilotConfig
	if err = json.Unmarshal(b, &cfg); err != nil {
		t.Fatal(err)
	}
	_, err = RunPilot(context.Background(), cfg, "serve")
	fmt.Println("child ended", err)
}

func TestJoinRenewalKilled(t *testing.T) {
	r := joinNew(t, func(r *joinRun) { r.n.miningDelay = 700 * time.Millisecond })
	b, _ := json.Marshal(r.cfg)
	path := filepath.Join(t.TempDir(), "cfg")
	if err := os.WriteFile(path, b, 0600); err != nil {
		t.Fatal(err)
	}
	child := func() *exec.Cmd {
		x := exec.Command(os.Args[0], "-test.run", "^TestJoinChild$", "-test.v")
		x.Env = append(os.Environ(), "JOIN_CHILD="+path)
		x.Stdout, x.Stderr = r.out, r.out
		if err := x.Start(); err != nil {
			t.Fatal(err)
		}
		return x
	}
	one := child()
	killed := make(chan bool, 1)
	defer func() { _ = one.Process.Kill() }()
	r.six()
	at := r.seen()
	var once sync.Once
	r.setHook(func(k joinCall) joinAct {
		if k.Kind == "cancel" {
			once.Do(func() { _ = one.Process.Kill(); killed <- true })
		}
		return joinAct{}
	})
	select {
	case <-killed:
	case <-time.After(60 * time.Second):
		t.Fatal("no level was cancelled")
	}
	_ = one.Wait()
	r.setHook(nil)
	two := child()
	defer func() { _ = two.Process.Kill(); _ = two.Wait() }()
	zero := false
	r.until("zero, then six again", 30*time.Second, func() bool {
		if len(r.resting()) == 0 {
			zero = true
		}
		return zero && len(r.resting()) == 6
	})
	seen := map[Client]int{}
	for _, k := range joinSent(r.since(at), "cancel") {
		seen[k.Cloid]++
	}
	for id, n := range seen {
		if n != 1 {
			t.Errorf("order %x cancelled %d times", id, n)
		}
	}
	if len(seen) != 6 {
		t.Errorf("%d orders cancelled", len(seen))
	}
	_ = os.WriteFile(filepath.Join(r.dir, "stop"), nil, 0600)
	r.until("zero at the stop", 15*time.Second, func() bool { return len(r.resting()) == 0 })
}

// ageProbe delays the first probe of every step while on() holds, so the pin ages before anything is sent.
func (r *joinRun) ageProbe(on func() bool) {
	var mu sync.Mutex
	fresh := false
	r.setHook(func(k joinCall) joinAct {
		mu.Lock()
		defer mu.Unlock()
		if k.Method == "eth_getBlockByNumber" && k.Tag == "latest" {
			fresh = true
		}
		if fresh && strings.HasPrefix(k.Sig, "placeOrder(") && on() {
			fresh = false
			r.mu.Lock()
			pin := r.pin
			r.mu.Unlock()
			at := time.Unix(r.n.started.Add(time.Duration(pin-1)*200*time.Millisecond).Unix(), 0)
			return joinAct{Delay: time.Until(at.Add(5150 * time.Millisecond))}
		}
		return joinAct{}
	})
}

// JOIN_CASE: empty or resting. Three pins in a row are taken again, the fourth pulls; then the count starts anew.
func TestJoinRepinThreeThenHalt(t *testing.T) {
	joinNeeds(t)
	r := joinNew(t, func(r *joinRun) { r.n.headLag = 2500 * time.Millisecond })
	limit := 1 << 30
	on := func() bool { return r.count("repin=") < limit }
	resting := os.Getenv("JOIN_CASE") == "resting"
	if !resting {
		r.ageProbe(on)
	}
	r.start()
	if resting {
		r.six()
		r.ageProbe(on)
	}
	r.until("the halt", 70*time.Second, func() bool { return r.count("halt=") > 0 })
	text := r.text()
	for i, s := range []string{"repin=1/3", "repin=2/3", "repin=3/3", "repin="} {
		if want := []int{1, 1, 1, 3}[i]; strings.Count(text, s) != want {
			t.Errorf("%s printed %d times", s, strings.Count(text, s))
		}
	}
	if r.count(`halt="expired approval"`) != 1 {
		t.Error("not the expired approval halt")
	}
	first := strings.Index(text, "repin=1/3")
	_ = first
	limit = 4
	r.until("resuming", 20*time.Second, func() bool { return r.count("resuming height=") == 1 })
	r.until("one more aged pin", 20*time.Second, func() bool { return r.count("repin=1/3") == 2 })
	r.six()
	if r.count("halt=") != 1 || r.count("halt verified zero") != 1 {
		t.Errorf("halts %d, verified %d", r.count("halt="), r.count("halt verified zero"))
	}
}

// Two aged pins, a placement, then three more: no halt, because the placement clears the count.
func TestJoinRepinCounter(t *testing.T) {
	r := joinNew(t, func(r *joinRun) { r.n.headLag = 2500 * time.Millisecond })
	limit := 2
	r.ageProbe(func() bool { return r.count("repin=") < limit })
	r.start()
	r.six()
	limit = 5
	r.until("three more", 60*time.Second, func() bool { return r.count("repin=") == 5 })
	time.Sleep(time.Second)
	r.six()
	if r.count("repin=1/3") != 2 || r.count("repin=2/3") != 2 || r.count("repin=3/3") != 1 || r.count("halt=") != 0 {
		t.Fatalf("counts %d %d %d, halts %d", r.count("repin=1/3"), r.count("repin=2/3"), r.count("repin=3/3"), r.count("halt="))
	}
}

// The step line's own figures against what the front saw.
func TestJoinStepLine(t *testing.T) {
	r := joinNew(t, func(r *joinRun) { r.n.headLag = 900 * time.Millisecond })
	r.setHook(func(k joinCall) joinAct {
		if k.Method == "eth_call" {
			return joinAct{Delay: 40 * time.Millisecond}
		}
		return joinAct{}
	})
	r.start()
	r.six()
	time.Sleep(2 * time.Second)
	placing, idle := 0, 0
	for _, l := range strings.Split(r.text(), "\n") {
		if !strings.HasPrefix(l, "step_ms=") {
			continue
		}
		v := joinFields(l)
		for _, name := range []string{"budget_ms", "p95_ms", "reads", "read_ms", "write_ms", "write_max_ms", "writes", "pin_age_ms"} {
			if _, ok := v[name]; !ok {
				t.Fatalf("no %s in %s", name, l)
			}
		}
		if v["write_max_ms"] > v["write_ms"] || v["write_ms"] > v["step_ms"] {
			t.Errorf("impossible: %s", l)
		}
		switch {
		case v["pin_age_ms"] > 0:
			placing++
			// one intent write for the whole window; the rest goes to the background writer
			if v["writes"] < 1 || v["writes"] > 2 || v["pin_age_ms"] < 900 || v["pin_age_ms"] > 5000 || v["read_ms"] < 200 {
				t.Errorf("a placing step: %s", l)
			}
		case v["reads"] > 0:
			idle++
			if v["writes"] > 3 {
				t.Errorf("an idle step: %s", l)
			}
		}
	}
	if placing == 0 || idle == 0 {
		t.Fatalf("placing %d, idle %d", placing, idle)
	}
}

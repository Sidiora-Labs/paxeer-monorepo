package nodechoice

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"
)

type testClock struct {
	mu sync.Mutex
	t  time.Time
}

func (c *testClock) Now() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.t
}

func (c *testClock) Add(d time.Duration) {
	c.mu.Lock()
	c.t = c.t.Add(d)
	c.mu.Unlock()
}

type testNode struct {
	mu        sync.Mutex
	height    uint64
	timestamp int64
	chain     string
	fail      bool
	hang      bool
	requests  map[string]int
}

func newTestNode(height uint64, timestamp int64) *testNode {
	return &testNode{height: height, timestamp: timestamp, chain: "0x7d", requests: make(map[string]int)}
}

func (n *testNode) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	var request struct {
		Method string `json:"method"`
	}
	_ = json.NewDecoder(r.Body).Decode(&request)
	n.mu.Lock()
	n.requests[request.Method]++
	fail, hang := n.fail, n.hang
	height, timestamp, chain := n.height, n.timestamp, n.chain
	n.mu.Unlock()
	if hang {
		<-r.Context().Done()
		return
	}
	if fail {
		http.Error(w, "down", http.StatusServiceUnavailable)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	switch request.Method {
	case "eth_chainId":
		fmt.Fprintf(w, `{"jsonrpc":"2.0","id":1,"result":%q}`, chain)
	case "eth_getBlockByNumber":
		fmt.Fprintf(w, `{"jsonrpc":"2.0","id":2,"result":{"number":"0x%x","timestamp":"0x%x"}}`, height, timestamp)
	default:
		http.Error(w, "unknown method", http.StatusBadRequest)
	}
}

func (n *testNode) set(height uint64, timestamp int64) {
	n.mu.Lock()
	n.height, n.timestamp = height, timestamp
	n.mu.Unlock()
}

func (n *testNode) setFail(fail bool) {
	n.mu.Lock()
	n.fail = fail
	n.mu.Unlock()
}

func (n *testNode) count(method string) int {
	n.mu.Lock()
	defer n.mu.Unlock()
	return n.requests[method]
}

func testChoice(t *testing.T, first, second *testNode, clock *testClock) (*Choice, *httptest.Server, *httptest.Server) {
	t.Helper()
	firstServer := httptest.NewServer(first)
	secondServer := httptest.NewServer(second)
	choice := New(firstServer.URL, secondServer.URL, Options{Now: clock.Now, ProbeTimeout: 5 * time.Second, Logger: slog.New(slog.NewTextHandler(io.Discard, nil))})
	t.Cleanup(firstServer.Close)
	t.Cleanup(secondServer.Close)
	return choice, firstServer, secondServer
}

func readChoice(t *testing.T, choice *Choice, clock *testClock, advance time.Duration) {
	t.Helper()
	clock.Add(advance)
	choice.Read(context.Background())
}

func moveToSecond(t *testing.T, choice *Choice, clock *testClock) {
	t.Helper()
	readChoice(t, choice, clock, 0)
	readChoice(t, choice, clock, time.Second)
	readChoice(t, choice, clock, time.Second)
	if choice.Chosen() != "second" {
		t.Fatalf("chosen = %s, want second", choice.Chosen())
	}
}

// The first node's newest block is 11 s OLDER than the second's: the second is asked.
func TestLateFirstNodeMovesToSecond(t *testing.T) {
	clock := &testClock{t: time.Unix(1000, 0)}
	first, second := newTestNode(10, 1000), newTestNode(11, 1011)
	choice, firstServer, secondServer := testChoice(t, first, second, clock)
	moveToSecond(t, choice, clock)
	var got string
	base := roundTripFunc(func(req *http.Request) (*http.Response, error) {
		got = req.URL.String()
		return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader("ok")), Header: make(http.Header), Request: req}, nil
	})
	request, _ := http.NewRequest(http.MethodGet, firstServer.URL, nil)
	if _, err := choice.Transport(base).RoundTrip(request); err != nil {
		t.Fatal(err)
	}
	if got != secondServer.URL {
		t.Fatalf("request went to %q, want %q", got, secondServer.URL)
	}
}

func TestTransportMatchesFirstEndpointWithEmptyOrSlashPath(t *testing.T) {
	var firstCalls, secondCalls int
	first := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { firstCalls++ }))
	second := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		secondCalls++
		w.WriteHeader(http.StatusOK)
	}))
	defer first.Close()
	defer second.Close()

	for _, endpoint := range []string{first.URL, first.URL + "/"} {
		choice := New(endpoint, second.URL, Options{})
		choice.chosen.Store(1)
		client := &http.Client{Transport: choice.Transport(http.DefaultTransport)}
		response, err := client.Get(endpoint)
		if err != nil {
			t.Fatal(err)
		}
		response.Body.Close()
	}
	if firstCalls != 0 || secondCalls != 2 {
		t.Fatalf("requests first=%d second=%d, want first=0 second=2", firstCalls, secondCalls)
	}
}

// The second node's newest block is 11 s OLDER than the first's: nothing changes.
func TestLateSecondNodeChangesNothing(t *testing.T) {
	clock := &testClock{t: time.Unix(1000, 0)}
	choice, _, _ := testChoice(t, newTestNode(11, 1011), newTestNode(10, 1000), clock)
	for range 4 {
		readChoice(t, choice, clock, time.Second)
	}
	if choice.Chosen() != "first" {
		t.Fatalf("chosen = %s, want first", choice.Chosen())
	}
}

// The opening pair moves immediately when the first node is beyond the late limit.
func TestOpeningPairMovesImmediately(t *testing.T) {
	clock := &testClock{t: time.Unix(1000, 0)}
	choice, _, _ := testChoice(t, newTestNode(10, 1000), newTestNode(11, 1011), clock)
	readChoice(t, choice, clock, 0)
	if choice.Chosen() != "second" {
		t.Fatalf("chosen = %s, want second", choice.Chosen())
	}
}

func TestOpeningWaitFallsBackToFirstForUnavailableOrInvalidSecond(t *testing.T) {
	tests := []struct {
		name  string
		setup func(*testNode)
	}{
		{name: "dead", setup: func(n *testNode) { n.setFail(true) }},
		{name: "wrong chain", setup: func(n *testNode) { n.mu.Lock(); n.chain = "0x1"; n.mu.Unlock() }},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			clock := &testClock{t: time.Unix(1000, 0)}
			first, second := newTestNode(10, 1000), newTestNode(11, 1011)
			tc.setup(second)
			choice, _, _ := testChoice(t, first, second, clock)
			choice.Read(context.Background())
			openingCtx, cancel := context.WithTimeout(context.Background(), 10*time.Millisecond)
			ready := choice.WaitOpening(openingCtx)
			cancel()
			if tc.name == "wrong chain" && !ready || tc.name == "dead" && ready || choice.Chosen() != "first" {
				t.Fatalf("opening chosen=%s", choice.Chosen())
			}
		})
	}
}

func TestOpeningTimeoutPreventsLaterSwitch(t *testing.T) {
	clock := &testClock{t: time.Unix(1000, 0)}
	second := newTestNode(11, 1011)
	second.setFail(true)
	choice, _, _ := testChoice(t, newTestNode(10, 1000), second, clock)
	choice.Read(context.Background())
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Millisecond)
	defer cancel()
	if choice.WaitOpening(ctx) {
		t.Fatal("failed probe closed opening before timeout")
	}
	second.setFail(false)
	for i, want := range []string{"first", "first", "second"} {
		readChoice(t, choice, clock, time.Second)
		if got := choice.Chosen(); got != want {
			t.Fatalf("late reading %d after timeout chose %s, want %s", i+1, got, want)
		}
	}
}

func TestOpeningRecoversAfterProbeTimeout(t *testing.T) {
	clock := &testClock{t: time.Unix(1000, 0)}
	first := newTestNode(10, 1000)
	first.hang = true
	choice, _, _ := testChoice(t, first, newTestNode(11, 1400), clock)
	choice.probeTimeout = 50 * time.Millisecond
	choice.Read(context.Background())
	first.mu.Lock()
	first.hang = false
	first.mu.Unlock()
	choice.probeTimeout = time.Second
	readChoice(t, choice, clock, time.Second)
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	if !choice.WaitOpening(ctx) || choice.Chosen() != "second" {
		t.Fatalf("first complete pair chose %s", choice.Chosen())
	}
}

func TestOpeningTimeoutAndReadingAgree(t *testing.T) {
	type sample = struct {
		index   int
		reading reading
		err     error
	}
	for range 100 {
		choice := New("http://first.example", "http://second.example", Options{Logger: slog.New(slog.NewTextHandler(io.Discard, nil))})
		ctx, cancel := context.WithCancel(context.Background())
		done := make(chan bool, 1)
		go func() { done <- choice.WaitOpening(ctx) }()
		cancel()
		choice.apply(sample{reading: reading{10, 1000}}, sample{reading: reading{11, 1400}})
		if ready := <-done; ready != (choice.Chosen() == "second") {
			t.Fatalf("opening ready=%t choice=%s", ready, choice.Chosen())
		}
	}
}

func TestOpeningWaitIsImmediateWithoutSecond(t *testing.T) {
	choice := New("http://first.example", "", Options{})
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	if !choice.WaitOpening(ctx) {
		t.Fatal("single-node opening did not complete")
	}
}

// The first catches up in one level reading after sixty seconds of near-equal timestamps: it returns then.
func TestReturnsAfterSixtySecondsInStep(t *testing.T) {
	clock := &testClock{t: time.Unix(1000, 0)}
	first, second := newTestNode(100, 1000), newTestNode(103, 1011)
	choice, _, _ := testChoice(t, first, second, clock)
	moveToSecond(t, choice, clock)
	first.set(100, 2000)
	second.set(103, 2000)
	readChoice(t, choice, clock, 0) // This is the first reading in the recovery window.
	for i := range 60 {
		first.set(uint64(101+i), int64(2001+i))
		second.set(uint64(104+i), int64(2001+i))
		readChoice(t, choice, clock, time.Second)
		if choice.Chosen() != "second" {
			t.Fatal("returned before the recovery window elapsed")
		}
	}
	first.set(163, 2061)
	readChoice(t, choice, clock, 0)
	if choice.Chosen() != "first" {
		t.Fatalf("chosen = %s, want first", choice.Chosen())
	}
}

// A single late reading during recovery breaks the sixty-second window and starts it again.
func TestABreakStartsTheSixtySecondsAgain(t *testing.T) {
	clock := &testClock{t: time.Unix(1000, 0)}
	first, second := newTestNode(100, 1000), newTestNode(103, 1011)
	choice, _, _ := testChoice(t, first, second, clock)
	moveToSecond(t, choice, clock)
	first.set(103, 2000)
	second.set(103, 2000)
	for i := range 30 {
		first.set(uint64(103+i+1), int64(2001+i+1))
		second.set(uint64(103+i+2), int64(2001+i+1))
		readChoice(t, choice, clock, time.Second)
	}
	first.set(134, 2031)
	second.set(134, 2035) // Four seconds late breaks the recovery window.
	readChoice(t, choice, clock, time.Second)
	first.set(134, 2035)
	second.set(134, 2035)
	readChoice(t, choice, clock, 0) // The first good reading starts a new window.
	for i := range 59 {
		first.set(uint64(135+i), int64(2036+i))
		second.set(uint64(135+i), int64(2036+i))
		readChoice(t, choice, clock, time.Second)
	}
	if choice.Chosen() != "second" {
		t.Fatal("returned before the restarted recovery window elapsed")
	}
	readChoice(t, choice, clock, time.Second)
	if choice.Chosen() != "first" {
		t.Fatalf("chosen = %s, want first", choice.Chosen())
	}
}

// The second answers a lower height once: recovery waits for the highest height ever seen.
func TestNeverStepsBackInHeight(t *testing.T) {
	clock := &testClock{t: time.Unix(1000, 0)}
	first, second := newTestNode(100, 1000), newTestNode(105, 1011)
	choice, _, _ := testChoice(t, first, second, clock)
	moveToSecond(t, choice, clock)
	first.set(199, 2000)
	second.set(200, 2000)
	readChoice(t, choice, clock, 0)
	first.set(189, 2001)
	second.set(190, 2001)
	readChoice(t, choice, clock, time.Second)
	for height := uint64(195); height <= 199; height++ {
		first.set(height-1, int64(2001+height-190))
		second.set(height, int64(2001+height-190))
		readChoice(t, choice, clock, time.Second)
	}
	first.set(200, 2007)
	second.set(201, 2007) // Grow the highest height before the long recovery step.
	readChoice(t, choice, clock, time.Second)
	for i := range 55 {
		first.set(uint64(200+i), int64(2008+i))
		second.set(uint64(201+i), int64(2008+i))
		readChoice(t, choice, clock, time.Second)
	}
	if choice.Chosen() != "second" {
		t.Fatal("returned below the highest second height")
	}
	first.set(256, 2063)
	second.set(255, 2063) // The last answer drops, but the highest answer remains 256.
	readChoice(t, choice, clock, time.Second)
	if choice.Chosen() != "first" {
		t.Fatalf("chosen = %s, want first", choice.Chosen())
	}
}

// The second node goes down after being chosen: the first returns immediately.
func TestSecondDownReturns(t *testing.T) {
	clock := &testClock{t: time.Unix(1000, 0)}
	first, second := newTestNode(10, 1000), newTestNode(11, 1011)
	choice, _, _ := testChoice(t, first, second, clock)
	moveToSecond(t, choice, clock)
	second.setFail(true)
	readChoice(t, choice, clock, time.Second)
	if choice.Chosen() != "second" {
		t.Fatalf("chosen after one failure = %s, want second", choice.Chosen())
	}
	readChoice(t, choice, clock, time.Second)
	if choice.Chosen() != "first" {
		t.Fatalf("chosen = %s, want first", choice.Chosen())
	}
}

// Both nodes go down while the second is chosen: the first remains selected.
func TestBothDownReturnsToFirst(t *testing.T) {
	clock := &testClock{t: time.Unix(1000, 0)}
	first, second := newTestNode(10, 1000), newTestNode(11, 1011)
	choice, _, _ := testChoice(t, first, second, clock)
	moveToSecond(t, choice, clock)
	first.setFail(true)
	second.setFail(true)
	readChoice(t, choice, clock, time.Second)
	if choice.Chosen() != "second" {
		t.Fatalf("chosen after one failure = %s, want second", choice.Chosen())
	}
	readChoice(t, choice, clock, time.Second)
	if choice.Chosen() != "first" {
		t.Fatalf("chosen = %s, want first", choice.Chosen())
	}
}

func TestOneFailedReadingOfTheSecondKeepsIt(t *testing.T) {
	clock := &testClock{t: time.Unix(1000, 0)}
	first, second := newTestNode(10, 1000), newTestNode(11, 1011)
	choice, _, _ := testChoice(t, first, second, clock)
	moveToSecond(t, choice, clock)
	second.setFail(true)
	readChoice(t, choice, clock, time.Second)
	if choice.Chosen() != "second" {
		t.Fatalf("chosen = %s, want second", choice.Chosen())
	}
	second.setFail(false)
	readChoice(t, choice, clock, time.Second)
	if choice.Chosen() != "second" {
		t.Fatalf("chosen after recovery = %s, want second", choice.Chosen())
	}
}

func TestTwoFailedReadingsReturn(t *testing.T) {
	clock := &testClock{t: time.Unix(1000, 0)}
	first, second := newTestNode(10, 1000), newTestNode(11, 1011)
	choice, _, _ := testChoice(t, first, second, clock)
	moveToSecond(t, choice, clock)
	second.setFail(true)
	readChoice(t, choice, clock, time.Second)
	readChoice(t, choice, clock, time.Second)
	if choice.Chosen() != "first" {
		t.Fatalf("chosen = %s, want first", choice.Chosen())
	}
}

func TestSecondOfAnotherChainReturnsAtOnce(t *testing.T) {
	clock := &testClock{t: time.Unix(1000, 0)}
	first, second := newTestNode(10, 1000), newTestNode(11, 1011)
	choice, _, _ := testChoice(t, first, second, clock)
	moveToSecond(t, choice, clock)
	second.setFail(true)
	readChoice(t, choice, clock, time.Second)
	if choice.Chosen() != "second" {
		t.Fatalf("chosen after one failure = %s, want second", choice.Chosen())
	}
	second.setFail(false)
	second.mu.Lock()
	second.chain = "0x1"
	second.mu.Unlock()
	readChoice(t, choice, clock, time.Second)
	if choice.Chosen() != "first" {
		t.Fatalf("chosen = %s, want first", choice.Chosen())
	}
}

// The first fails while the second stands still: the first returns at once.
func TestFirstDownSecondStandsStillReturns(t *testing.T) {
	clock := &testClock{t: time.Unix(1000, 0)}
	first, second := newTestNode(10, 1000), newTestNode(11, 1011)
	choice, _, _ := testChoice(t, first, second, clock)
	moveToSecond(t, choice, clock)
	first.setFail(true)
	clock.Add(10 * time.Second)
	choice.Read(context.Background())
	if choice.Chosen() != "first" {
		t.Fatalf("chosen = %s, want first", choice.Chosen())
	}
}

// The second node stands still for ten seconds: the first returns.
func TestSecondStandsStillReturns(t *testing.T) {
	clock := &testClock{t: time.Unix(1000, 0)}
	first, second := newTestNode(10, 1000), newTestNode(11, 1011)
	choice, _, _ := testChoice(t, first, second, clock)
	moveToSecond(t, choice, clock)
	clock.Add(10 * time.Second)
	choice.Read(context.Background())
	if choice.Chosen() != "first" {
		t.Fatalf("chosen = %s, want first", choice.Chosen())
	}
}

func TestStandingSecondIsNotChosenAgain(t *testing.T) {
	clock := &testClock{t: time.Unix(1000, 0)}
	first, second := newTestNode(10, 1000), newTestNode(11, 1011)
	choice, _, _ := testChoice(t, first, second, clock)
	moveToSecond(t, choice, clock)
	clock.Add(10 * time.Second)
	choice.Read(context.Background())
	if choice.Chosen() != "first" {
		t.Fatalf("chosen = %s, want first", choice.Chosen())
	}
	for range 5 {
		readChoice(t, choice, clock, time.Second)
	}
	if choice.Chosen() != "first" {
		t.Fatalf("chosen with standing second = %s, want first", choice.Chosen())
	}
	second.set(12, 1012)
	for range 3 {
		readChoice(t, choice, clock, time.Second)
	}
	if choice.Chosen() != "second" {
		t.Fatalf("chosen after second grows = %s, want second", choice.Chosen())
	}
}

// The second node is on another chain: it is never chosen and chain identity is checked again.
func TestSecondOfAnotherChainIsNeverChosen(t *testing.T) {
	clock := &testClock{t: time.Unix(1000, 0)}
	first, second := newTestNode(10, 1000), newTestNode(11, 1011)
	second.chain = "0x1"
	choice, _, _ := testChoice(t, first, second, clock)
	for range 4 {
		readChoice(t, choice, clock, time.Second)
	}
	if choice.Chosen() != "first" || second.count("eth_chainId") != 4 {
		t.Fatalf("chosen=%s chain checks=%d, want first and 4 checks", choice.Chosen(), second.count("eth_chainId"))
	}
}

// Both nodes are late by the same amount: nothing moves.
func TestBothLateStaysWithFirst(t *testing.T) {
	clock := &testClock{t: time.Unix(2000, 0)}
	choice, _, _ := testChoice(t, newTestNode(10, 1000), newTestNode(11, 1000), clock)
	for range 4 {
		readChoice(t, choice, clock, time.Second)
	}
	if choice.Chosen() != "first" {
		t.Fatalf("chosen = %s, want first", choice.Chosen())
	}
}

// An empty second node keeps the single-node transport and run behaviour.
func TestNoSecondNodeIsAsToday(t *testing.T) {
	choice := New("http://first.example", "", Options{})
	base := &testTransport{}
	if choice.Transport(base) != base {
		t.Fatal("Transport did not return base")
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	choice.Run(ctx)
}

func TestCommittedLagReturnsToFirstAndPinsChoice(t *testing.T) {
	clock := &testClock{t: time.Unix(1000, 0)}
	first, second := newTestNode(10, 1000), newTestNode(11, 1011)
	firstServer := httptest.NewServer(first)
	secondServer := httptest.NewServer(second)
	defer firstServer.Close()
	defer secondServer.Close()
	committed := uint64(5)
	choice := New(firstServer.URL, secondServer.URL, Options{
		Now:             clock.Now,
		ProbeTimeout:    5 * time.Second,
		CommittedHeight: func() uint64 { return committed },
		Logger:          slog.New(slog.NewTextHandler(io.Discard, nil)),
	})
	moveToSecond(t, choice, clock)
	for height := uint64(62); height < 84; height++ {
		first.set(height, int64(1000+height))
		second.set(height+1, int64(1011+height))
		readChoice(t, choice, clock, time.Second)
	}
	if choice.Chosen() != "first" {
		t.Fatalf("chosen = %s, want first after committed lag", choice.Chosen())
	}
	second.set(100, 1200)
	readChoice(t, choice, clock, time.Minute)
	if choice.Chosen() != "first" {
		t.Fatalf("chosen = %s, want forced first", choice.Chosen())
	}
}

// A second node whose committed distance wobbles from five to twelve blocks is still safe to use.
func TestCommittedLagSmallWobbleStaysOnSecond(t *testing.T) {
	clock := &testClock{t: time.Unix(1000, 0)}
	first, second := newTestNode(4, 1000), newTestNode(5, 1011)
	choice, _, _ := testChoice(t, first, second, clock)
	committed := uint64(0)
	choice.SetCommittedHeight(func() uint64 { return committed })
	moveToSecond(t, choice, clock)
	for i := 0; i < 60; i++ {
		distance := uint64(5)
		switch {
		case i >= 20 && i < 40:
			distance = []uint64{10, 11, 10, 11, 12, 11}[i%6]
		case i >= 40:
			distance = []uint64{11, 12, 11, 12, 12}[i%5]
		}
		base := uint64(100 + i)
		committed = base
		first.set(base+distance-1, int64(2000+i))
		second.set(base+distance, int64(2011+i))
		readChoice(t, choice, clock, time.Second)
		if choice.Chosen() != "second" {
			t.Fatalf("chosen = %s at second %d, want second", choice.Chosen(), i+1)
		}
	}
}

// A rapidly growing committed distance returns at the same reading as the old growth-only rule.
func TestCommittedLagLargeGrowthReturnsAtSameSecond(t *testing.T) {
	clock := &testClock{t: time.Unix(1000, 0)}
	first, second := newTestNode(100, 1000), newTestNode(101, 1011)
	choice, _, _ := testChoice(t, first, second, clock)
	committed := uint64(95)
	choice.SetCommittedHeight(func() uint64 { return committed })
	moveToSecond(t, choice, clock)
	returnedAt := 0
	for i := 1; i <= 40; i++ {
		made := uint64((57*i + 5) / 10)
		taken := uint64((115*i + 50) / 100)
		committed = 95 + taken
		first.set(100+made, int64(2000+i))
		second.set(101+made, int64(2011+i))
		readChoice(t, choice, clock, time.Second)
		if choice.Chosen() == "first" {
			returnedAt = i
			t.Logf("returned at second=%d distance=%d", i, 101+made-committed)
			break
		}
	}
	if returnedAt == 0 {
		t.Fatal("choice did not return to first")
	}
	if choice.forcedFirstUntil.IsZero() {
		t.Fatal("return did not start the first-node hold")
	}
}

// After a small-lag window, recovery returns to first and a new late spell moves to second without a hold.
func TestCommittedLagSmallWobbleRecoversAndCanMoveAgain(t *testing.T) {
	clock := &testClock{t: time.Unix(1000, 0)}
	first, second := newTestNode(4, 1000), newTestNode(5, 1011)
	choice, _, _ := testChoice(t, first, second, clock)
	committed := uint64(0)
	choice.SetCommittedHeight(func() uint64 { return committed })
	moveToSecond(t, choice, clock)
	for i := 0; i < 60; i++ {
		distance := uint64(5)
		switch {
		case i >= 20 && i < 40:
			distance = []uint64{10, 11, 10, 11, 12, 11}[i%6]
		case i >= 40:
			distance = []uint64{11, 12, 11, 12, 12}[i%5]
		}
		base := uint64(100 + i)
		committed = base
		first.set(base+distance-1, int64(2000+i))
		second.set(base+distance, int64(2011+i))
		readChoice(t, choice, clock, time.Second)
	}
	if choice.Chosen() != "second" {
		t.Fatalf("chosen after small wobble = %s, want second", choice.Chosen())
	}

	height := uint64(160)
	for i := 0; i <= 60; i++ {
		committed = height
		first.set(height, int64(3000+i))
		second.set(height, int64(3000+i))
		readChoice(t, choice, clock, time.Second)
		height++
	}
	if choice.Chosen() != "first" {
		t.Fatalf("chosen after recovery = %s, want first", choice.Chosen())
	}

	for i := 1; i <= 3; i++ {
		first.set(height+uint64(i), int64(4000+i))
		second.set(height+uint64(i)+1, int64(4011+i))
		readChoice(t, choice, clock, time.Second)
	}
	if choice.Chosen() != "second" {
		t.Fatalf("chosen after renewed late spell = %s, want second", choice.Chosen())
	}
	if !choice.forcedFirstUntil.IsZero() {
		t.Fatal("renewed late spell unexpectedly started a hold")
	}
}

// heldOnFirst turns to the second node, lets the committed height fall behind it and returns once
// the choice is held on the first. Both nodes stand at the returned height and time.
func heldOnFirst(t *testing.T) (*Choice, *testClock, *testNode, *testNode, uint64, int64) {
	t.Helper()
	clock := &testClock{t: time.Unix(1000, 0)}
	first, second := newTestNode(60, 1000), newTestNode(61, 1011)
	choice, _, _ := testChoice(t, first, second, clock)
	choice.SetCommittedHeight(func() uint64 { return 5 })
	moveToSecond(t, choice, clock)
	height, stamp := uint64(61), int64(1000)
	for i := 0; i < 40 && choice.Chosen() == "second"; i++ {
		height, stamp = height+1, stamp+1
		first.set(height, stamp)
		second.set(height+1, stamp+11)
		readChoice(t, choice, clock, time.Second)
	}
	if choice.Chosen() != "first" {
		t.Fatalf("chosen = %s, want first after committed lag", choice.Chosen())
	}
	return choice, clock, first, second, height, stamp
}

// The first node is late but still brings blocks: the hold lasts its five minutes, then ends.
func TestHoldLastsWhileTheFirstNodeMoves(t *testing.T) {
	choice, clock, first, second, height, stamp := heldOnFirst(t)
	for i := 1; i <= 330; i++ {
		first.set(height+uint64(i), stamp+int64(i))
		second.set(height+uint64(i)+1, stamp+int64(i)+20)
		readChoice(t, choice, clock, time.Second)
		if i < 299 && choice.Chosen() != "first" {
			t.Fatalf("chosen = %s after %d s of the hold, want first", choice.Chosen(), i)
		}
		if choice.Chosen() == "second" {
			return
		}
	}
	t.Fatal("the hold did not end after five minutes")
}

// The first node answers the same block again and again during the hold: the second is asked.
func TestHoldEndsWhenTheFirstNodeStandsStill(t *testing.T) {
	choice, clock, _, second, height, stamp := heldOnFirst(t)
	for i := 1; i <= 15; i++ {
		second.set(height+uint64(i)+1, stamp+int64(i)+11)
		readChoice(t, choice, clock, time.Second)
		if i < 9 && choice.Chosen() != "first" {
			t.Fatalf("chosen = %s after %d s without a block, want first", choice.Chosen(), i)
		}
	}
	if choice.Chosen() != "second" {
		t.Fatalf("chosen = %s, want second once the first node stands still", choice.Chosen())
	}
}

// The first node stops answering during the hold and comes back far behind: no hold is left to wait for.
func TestHoldEndsWhenTheFirstNodeFails(t *testing.T) {
	choice, clock, first, second, height, stamp := heldOnFirst(t)
	first.setFail(true)
	for i := 1; i <= 12; i++ {
		second.set(height+uint64(i)+1, stamp+int64(i)+11)
		readChoice(t, choice, clock, time.Second)
	}
	first.setFail(false)
	for i := 13; i <= 16; i++ {
		first.set(height+uint64(i)-12, stamp+int64(i)-12)
		second.set(height+uint64(i)+1, stamp+int64(i)+11)
		readChoice(t, choice, clock, time.Second)
	}
	if choice.Chosen() != "second" {
		t.Fatalf("chosen = %s, want second after the first node failed", choice.Chosen())
	}
}

func TestCommittedLagUsesHistoricalWindowForSawtoothDistance(t *testing.T) {
	clock := &testClock{t: time.Unix(2000, 0)}
	first, second := newTestNode(100, 1000), newTestNode(101, 1011)
	firstServer := httptest.NewServer(first)
	secondServer := httptest.NewServer(second)
	defer firstServer.Close()
	defer secondServer.Close()
	committed := uint64(0)
	choice := New(firstServer.URL, secondServer.URL, Options{
		Now:             clock.Now,
		ProbeTimeout:    5 * time.Second,
		CommittedHeight: func() uint64 { return committed },
		Logger:          slog.New(slog.NewTextHandler(io.Discard, nil)),
	})
	moveToSecond(t, choice, clock)
	for i := 0; i < 30; i++ {
		distance := uint64(10 + i*5/2)
		if i > 0 && i%4 == 0 {
			distance--
		}
		first.set(distance-1, int64(1000+i))
		second.set(distance, int64(1011+i))
		readChoice(t, choice, clock, time.Second)
		if i == 24 && choice.Chosen() != "first" {
			t.Fatalf("chosen = %s after 25 seconds of rising committed lag, want first", choice.Chosen())
		}
	}

	clock = &testClock{t: time.Unix(3000, 0)}
	committed = 80
	first, second = newTestNode(100, 1000), newTestNode(101, 1011)
	firstServer = httptest.NewServer(first)
	secondServer = httptest.NewServer(second)
	defer firstServer.Close()
	defer secondServer.Close()
	choice = New(firstServer.URL, secondServer.URL, Options{
		Now:             clock.Now,
		ProbeTimeout:    5 * time.Second,
		CommittedHeight: func() uint64 { return committed },
		Logger:          slog.New(slog.NewTextHandler(io.Discard, nil)),
	})
	moveToSecond(t, choice, clock)
	for i := 0; i < 45; i++ {
		committed = uint64(80 + i)
		height := uint64(100 + i%2 + i)
		first.set(height-1, int64(1000+i))
		second.set(height, int64(1011+i))
		readChoice(t, choice, clock, time.Second)
	}
	if choice.Chosen() != "second" {
		t.Fatalf("chosen = %s for constant sawtooth lag, want second", choice.Chosen())
	}
}

// A hanging first reading does not hold the caller past the probe timeout.
func TestHangingFirstReadingDoesNotHoldACaller(t *testing.T) {
	clock := &testClock{t: time.Unix(1000, 0)}
	first, second := newTestNode(10, 1000), newTestNode(11, 1000)
	first.hang = true
	firstServer, secondServer := httptest.NewServer(first), httptest.NewServer(second)
	t.Cleanup(firstServer.Close)
	t.Cleanup(secondServer.Close)
	choice := New(firstServer.URL, secondServer.URL, Options{Now: clock.Now, ProbeTimeout: 50 * time.Millisecond, Logger: slog.New(slog.NewTextHandler(io.Discard, nil))})
	started := time.Now()
	choice.Read(context.Background())
	if elapsed := time.Since(started); elapsed > 250*time.Millisecond {
		t.Fatalf("read took %s", elapsed)
	}
}

// A choice-change log contains no node address.
func TestLogHoldsNoAddress(t *testing.T) {
	clock := &testClock{t: time.Unix(1000, 0)}
	first, second := newTestNode(10, 1000), newTestNode(11, 1011)
	firstServer, secondServer := httptest.NewServer(first), httptest.NewServer(second)
	t.Cleanup(firstServer.Close)
	t.Cleanup(secondServer.Close)
	var logs bytes.Buffer
	choice := New(firstServer.URL, secondServer.URL, Options{Now: clock.Now, Logger: slog.New(slog.NewTextHandler(&logs, nil))})
	moveToSecond(t, choice, clock)
	if strings.Contains(logs.String(), firstServer.URL) || strings.Contains(logs.String(), secondServer.URL) {
		t.Fatalf("log contains an address: %s", logs.String())
	}
}

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

type testTransport struct{}

func (*testTransport) RoundTrip(*http.Request) (*http.Response, error) { return nil, io.EOF }

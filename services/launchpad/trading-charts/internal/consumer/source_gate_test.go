package consumer

import (
	"bytes"
	"context"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/shared/canonicalsource"
)

// sourceGateClock is a settable clock shared by a gate and the test.
type sourceGateClock struct {
	mu  sync.Mutex
	now time.Time
}

func (c *sourceGateClock) Now() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.now
}
func (c *sourceGateClock) Advance(d time.Duration) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.now = c.now.Add(d)
}

// sourceGateLog is a concurrency-safe log sink.
type sourceGateLog struct {
	mu  sync.Mutex
	buf bytes.Buffer
}

func (l *sourceGateLog) Write(p []byte) (int, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.buf.Write(p)
}
func (l *sourceGateLog) Count(s string) int {
	l.mu.Lock()
	defer l.mu.Unlock()
	return strings.Count(l.buf.String(), s)
}
func (l *sourceGateLog) String() string {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.buf.String()
}

// sourceGateSource is a settable canonical source reading.
type sourceGateSource struct {
	mu      sync.Mutex
	reading canonicalsource.Freshness
	err     error
	reads   atomic.Int64
}

func (s *sourceGateSource) Set(f canonicalsource.Freshness, err error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.reading, s.err = f, err
}
func (s *sourceGateSource) Read(ctx context.Context) (canonicalsource.Freshness, error) {
	s.reads.Add(1)
	if err := ctx.Err(); err != nil {
		return canonicalsource.Freshness{State: canonicalsource.StateUnavailable}, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.reading, s.err
}

func sourceGateCurrent(typed, head int64) canonicalsource.Freshness {
	return canonicalsource.Freshness{TypedHeight: typed, HeadHeight: head, LagBlocks: max(0, head-typed), LeaseAlive: true, State: canonicalsource.StateCurrent}
}
func sourceGateBehind(typed, head int64) canonicalsource.Freshness {
	return canonicalsource.Freshness{TypedHeight: typed, HeadHeight: head, LagBlocks: head - typed, LeaseAlive: true, State: canonicalsource.StateBehind}
}

func sourceGateFixture(t *testing.T) (*SourceGate, *sourceGateSource, *sourceGateClock, *sourceGateLog) {
	t.Helper()
	source := &sourceGateSource{}
	source.Set(sourceGateCurrent(100, 100), nil)
	clock := &sourceGateClock{now: time.Unix(1700000000, 0)}
	output := &sourceGateLog{}
	cfg, err := canonicalsource.ConfigFromEnv(func(string) string { return "" })
	if err != nil {
		t.Fatal(err)
	}
	gate, err := NewSourceGate(source.Read, cfg, slog.New(slog.NewJSONHandler(output, nil)), clock.Now)
	if err != nil {
		t.Fatal(err)
	}
	return gate, source, clock, output
}

// The source authority's watermark is served only while the shared
// definition calls the canonical source current.
func TestSourceGateWatermarkRequiresCurrentSource(t *testing.T) {
	for _, tc := range []struct {
		name    string
		reading canonicalsource.Freshness
		want    int64
	}{
		{"current", sourceGateCurrent(102, 104), 102},
		{"behind", sourceGateBehind(102, 1600), -1},
		{"unavailable", canonicalsource.Freshness{TypedHeight: 102, HeadHeight: 104, LagBlocks: 2, State: canonicalsource.StateUnavailable}, -1},
		{"unread", canonicalsource.Freshness{}, -1},
	} {
		t.Run(tc.name, func(t *testing.T) {
			peer, rpc, p, _ := completenessRefreshFixture(t)
			completenessRefreshAdvanceSource(t, peer, 102)
			peer.mutate(t, func(s *completenessRefreshState) { s.Watermark.Source = tc.reading })
			tx, err := peer.Begin(context.Background())
			if err != nil {
				t.Fatal(err)
			}
			defer func() { _ = tx.Rollback(context.Background()) }()
			authority := sourceAuthority{reader: tx, rpc: rpc, projection: "market-v1"}
			height, err := authority.watermark(context.Background())
			if tc.want >= 0 {
				if err != nil || height != tc.want {
					t.Fatalf("current source refused: %d, %v", height, err)
				}
				return
			}
			var notCurrent *SourceNotCurrentError
			if !errors.Is(err, ErrAccountingSourceUnavailable) || !errors.As(err, &notCurrent) || notCurrent.Freshness != tc.reading {
				t.Fatalf("source not current was served: %d, %v", height, err)
			}
			if tc.name == "behind" && !strings.Contains(err.Error(), "lag 1498 blocks") {
				t.Fatalf("refusal does not carry the lag: %v", err)
			}
			if err = authority.authorizeFill(context.Background(), *p.Fill); !errors.Is(err, ErrAccountingSourceUnavailable) {
				t.Fatalf("fill authorized against a source that is not current: %v", err)
			}
			if _, err = authority.checkpoint(context.Background(), p); !errors.Is(err, ErrAccountingSourceUnavailable) {
				t.Fatalf("checkpoint taken against a source that is not current: %v", err)
			}
		})
	}
}

// Over the bound the completeness refresh leaves every clock where it is, and
// moves again once the source is current.
func TestSourceGateCompletenessHoldsWhileBehind(t *testing.T) {
	peer, rpc, p, _ := completenessRefreshFixture(t)
	c := completenessRefreshConsumer(peer, rpc)
	completenessRefreshAdvanceSource(t, peer, 102)
	peer.mutate(t, func(s *completenessRefreshState) { s.Watermark.Source = sourceGateBehind(102, 1600) })
	if _, err := c.refreshCompletenessBatch(context.Background(), "", completenessBatchSize); !errors.Is(err, ErrAccountingSourceUnavailable) {
		t.Fatalf("refresh against a behind source: %v", err)
	}
	bar, revision := completenessRefreshBar(t, peer, p)
	if bar.SourceWatermarkHeight != 100 || revision != 1 {
		t.Fatal("clock advanced against a behind source", bar, revision)
	}
	peer.mutate(t, func(s *completenessRefreshState) { s.Watermark.Source = sourceGateCurrent(102, 103) })
	if _, err := c.refreshCompletenessBatch(context.Background(), "", completenessBatchSize); err != nil {
		t.Fatal(err)
	}
	bar, revision = completenessRefreshBar(t, peer, p)
	if bar.SourceWatermarkHeight != 102 || bar.CompletenessStatus != "complete_through_watermark" || revision != 2 {
		t.Fatal("clock did not move once the source was current", bar, revision)
	}
}

// The completeness loop stops advancing while the source is behind, says why
// at most once per minute, and records its last successful sweep.
func TestSourceGateCompletenessLoopSaysWhyOncePerMinute(t *testing.T) {
	peer, rpc, p, _ := completenessRefreshFixture(t)
	completenessRefreshAdvanceSource(t, peer, 102)
	gate, source, clock, output := sourceGateFixture(t)
	source.Set(sourceGateBehind(102, 1600), nil)
	c := completenessRefreshConsumer(peer, rpc)
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error, 1)
	go func() {
		done <- c.runCompleteness(ctx, slog.New(slog.NewJSONHandler(output, nil)), time.Millisecond, gate)
	}()
	defer func() {
		cancel()
		select {
		case err := <-done:
			if !errors.Is(err, context.Canceled) {
				t.Error(err)
			}
		case <-time.After(2 * time.Second):
			t.Error("completeness loop did not stop")
		}
	}()
	waitReads := func(n int64) {
		t.Helper()
		target := source.reads.Load() + n
		deadline := time.Now().Add(2 * time.Second)
		for source.reads.Load() < target {
			if time.Now().After(deadline) {
				t.Fatal("completeness loop did not read the source")
			}
			time.Sleep(time.Millisecond)
		}
	}
	const held = "chart completeness held: canonical source not current"
	waitReads(20)
	if got := output.Count(held); got != 1 {
		t.Fatalf("reason logged %d times within one minute: %s", got, output.String())
	}
	if !strings.Contains(output.String(), `"lag_blocks":1498`) || !strings.Contains(output.String(), `"state":"behind"`) || !strings.Contains(output.String(), `"max_lag_blocks":1400`) {
		t.Fatalf("reason does not carry the reading: %s", output.String())
	}
	if strings.Contains(output.String(), "chart completeness refresh failed") {
		t.Fatalf("held sweep logged as a failure: %s", output.String())
	}
	bar, revision := completenessRefreshBar(t, peer, p)
	if bar.SourceWatermarkHeight != 100 || revision != 1 {
		t.Fatal("loop advanced against a behind source", bar, revision)
	}
	if !gate.Snapshot().CompletenessSuccess.IsZero() {
		t.Fatal("held sweep recorded as a success")
	}
	clock.Advance(time.Minute)
	waitReads(20)
	if got := output.Count(held); got != 2 {
		t.Fatalf("reason logged %d times over two minutes: %s", got, output.String())
	}
	source.Set(sourceGateCurrent(102, 103), nil)
	peer.mutate(t, func(s *completenessRefreshState) { s.Watermark.Source = sourceGateCurrent(102, 103) })
	deadline := time.Now().Add(2 * time.Second)
	for {
		bar, _ = completenessRefreshBar(t, peer, p)
		if bar.SourceWatermarkHeight == 102 && gate.Snapshot().CompletenessSuccess.Equal(clock.Now()) {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("loop did not resume once the source was current", bar, gate.Snapshot())
		}
		time.Sleep(time.Millisecond)
	}
	if got := output.Count(held); got != 2 {
		t.Fatalf("current source logged as held: %s", output.String())
	}
}

// A failed read is held the same way and fails closed.
func TestSourceGateUnreadableSourceFailsClosed(t *testing.T) {
	gate, source, _, _ := sourceGateFixture(t)
	source.Set(canonicalsource.Freshness{State: canonicalsource.StateUnavailable}, errors.New("read freshness: connection refused"))
	reading, err := gate.Observe(context.Background())
	if reading.State != canonicalsource.StateUnavailable || !errors.Is(err, ErrAccountingSourceUnavailable) || !strings.Contains(err.Error(), "connection refused") {
		t.Fatalf("unreadable source: %+v, %v", reading, err)
	}
	if err = gate.Check(context.Background()); err == nil {
		t.Fatal("unreadable source is ready")
	}
	if got := gate.Snapshot().Freshness.State; got != canonicalsource.StateUnavailable {
		t.Fatalf("gauges do not show the failed read: %s", got)
	}
}

// One info heartbeat every five minutes carries the reading.
func TestSourceGateHeartbeatEveryFiveMinutes(t *testing.T) {
	gate, source, clock, output := sourceGateFixture(t)
	source.Set(sourceGateCurrent(1000, 1003), nil)
	const heartbeat = "canonical source heartbeat"
	observe := func(want int) {
		t.Helper()
		if _, err := gate.Observe(context.Background()); err != nil {
			t.Fatal(err)
		}
		if got := output.Count(heartbeat); got != want {
			t.Fatalf("heartbeats = %d, want %d: %s", got, want, output.String())
		}
	}
	observe(1)
	for _, field := range []string{`"level":"INFO"`, `"typed_height":1000`, `"head_height":1003`, `"lag_blocks":3`, `"state":"current"`, `"lease_alive":true`} {
		if !strings.Contains(output.String(), field) {
			t.Fatalf("heartbeat lacks %s: %s", field, output.String())
		}
	}
	clock.Advance(5*time.Minute - time.Second)
	observe(1)
	clock.Advance(time.Second)
	observe(2)
	source.Set(sourceGateBehind(1000, 2500), nil)
	clock.Advance(time.Minute)
	if _, err := gate.Observe(context.Background()); err == nil {
		t.Fatal("behind source observed as current")
	}
	if got := output.Count(heartbeat); got != 2 {
		t.Fatalf("heartbeat not on its five-minute cadence: %s", output.String())
	}
	clock.Advance(4 * time.Minute)
	_, _ = gate.Observe(context.Background())
	if got := output.Count(heartbeat); got != 3 || !strings.Contains(output.String(), `"state":"behind"`) {
		t.Fatalf("behind heartbeat: %s", output.String())
	}
}

// The three gauges and the completeness success timestamp carry the numbers
// of the last reading.
func TestSourceGateMetrics(t *testing.T) {
	gate, source, clock, _ := sourceGateFixture(t)
	next := http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { _, _ = io.WriteString(w, "service_up 1\n") })
	handler := gate.Metrics(next, "chartsd", "test", "zone-a")
	scrape := func() string {
		t.Helper()
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/metrics", nil))
		if response.Code != http.StatusOK {
			t.Fatal(response.Code)
		}
		return response.Body.String()
	}
	labels := `{service="chartsd",environment="test",zone="zone-a"}`
	body := scrape()
	for _, line := range []string{"service_up 1\n", "canonical_source_typed_height" + labels + " 0\n", "canonical_source_head_distance_blocks" + labels + " 0\n", `canonical_source_state{service="chartsd",environment="test",zone="zone-a",state="unavailable"} 1` + "\n", "chart_completeness_last_success_timestamp_seconds" + labels + " 0\n"} {
		if !strings.Contains(body, line) {
			t.Fatalf("unread gauges lack %q:\n%s", line, body)
		}
	}
	source.Set(sourceGateBehind(1000, 2401), nil)
	_, _ = gate.Observe(context.Background())
	gate.completenessSucceeded()
	clock.Advance(time.Second)
	body = scrape()
	for _, line := range []string{
		"canonical_source_typed_height" + labels + " 1000\n",
		"canonical_source_head_distance_blocks" + labels + " 1401\n",
		`canonical_source_state{service="chartsd",environment="test",zone="zone-a",state="current"} 0` + "\n",
		`canonical_source_state{service="chartsd",environment="test",zone="zone-a",state="behind"} 1` + "\n",
		`canonical_source_state{service="chartsd",environment="test",zone="zone-a",state="unavailable"} 0` + "\n",
		"chart_completeness_last_success_timestamp_seconds" + labels + " 1.7e+09\n",
	} {
		if !strings.Contains(body, line) {
			t.Fatalf("gauges lack %q:\n%s", line, body)
		}
	}
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, httptest.NewRequest(http.MethodPost, "/metrics", nil))
	if strings.Contains(response.Body.String(), "canonical_source_") {
		t.Fatal("gauges appended to a non-GET response")
	}
}

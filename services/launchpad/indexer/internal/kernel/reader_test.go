package kernel

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"
)

type readerTestFrame struct {
	seq       uint64
	relayedAt time.Time
}

func runReaderFrames(t *testing.T, frames []readerTestFrame, wantReceived, wantResets, wantGaps uint64) (received []uint64, connections uint64) {
	t.Helper()
	var requests atomic.Uint64
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		requests.Add(1)
		flusher := w.(http.Flusher)
		fmt.Fprintln(w, `data: {"v":1,"type":"hello","chain":125,"headSeq":0,"oldestSeq":1}`)
		for _, frame := range frames {
			fmt.Fprintf(w, `data: {"v":1,"type":"tx","seq":%d,"height":1,"hash":"0x%064x","status":1,"relayedAtMs":%d}`+"\n", frame.seq, frame.seq+100, frame.relayedAt.UnixMilli())
		}
		flusher.Flush()
		<-r.Context().Done()
	}))
	defer server.Close()

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	stats := new(Counters)
	var resets atomic.Uint64
	var got []uint64
	reader := Reader{URL: server.URL, Stats: stats}
	done := make(chan struct{})
	go func() {
		reader.Run(ctx, func(f Frame) bool {
			got = append(got, f.Seq)
			if uint64(len(got)) >= wantReceived && wantResets == 0 {
				cancel()
			}
			return true
		}, func() {
			resets.Add(1)
			cancel()
		})
		close(done)
	}()
	select {
	case <-done:
	case <-time.After(2 * time.Second):
		t.Fatal("reader did not stop")
	}
	if gotResets := resets.Load(); gotResets != wantResets {
		t.Fatalf("resets = %d, want %d", gotResets, wantResets)
	}
	if gotGaps := stats.Gaps.Load(); gotGaps != wantGaps {
		t.Fatalf("gaps = %d, want %d", gotGaps, wantGaps)
	}
	return got, requests.Load()
}

func TestLateTransactionWithinOneAndTenSecondsDoesNotReset(t *testing.T) {
	frames := []readerTestFrame{
		{seq: 1, relayedAt: time.Now()},
		{seq: 2, relayedAt: time.Now().Add(-1500 * time.Millisecond)},
		{seq: 3, relayedAt: time.Now()},
	}
	got, connections := runReaderFrames(t, frames, 3, 0, 0)
	if connections != 1 || fmt.Sprint(got) != "[1 2 3]" {
		t.Fatalf("received %v over %d connections", got, connections)
	}
}

func TestFiveSecondLateTransactionIsReceived(t *testing.T) {
	frames := []readerTestFrame{
		{seq: 1, relayedAt: time.Now()},
		{seq: 2, relayedAt: time.Now().Add(-5 * time.Second)},
		{seq: 3, relayedAt: time.Now()},
	}
	got, connections := runReaderFrames(t, frames, 3, 0, 0)
	if connections != 1 || fmt.Sprint(got) != "[1 2 3]" {
		t.Fatalf("received %v over %d connections", got, connections)
	}
}

func TestOutOfWindowTransactionIsSkipped(t *testing.T) {
	frames := []readerTestFrame{
		{seq: 1, relayedAt: time.Now().Add(-11 * time.Second)},
		{seq: 2, relayedAt: time.Now().Add(2 * time.Second)},
		{seq: 3, relayedAt: time.Now()},
	}
	got, connections := runReaderFrames(t, frames, 1, 0, 0)
	if connections != 1 || fmt.Sprint(got) != "[3]" {
		t.Fatalf("received %v over %d connections", got, connections)
	}
}

func TestSequenceJumpAfterLateTransactionStillResets(t *testing.T) {
	frames := []readerTestFrame{
		{seq: 1, relayedAt: time.Now().Add(-5 * time.Second)},
		{seq: 3, relayedAt: time.Now()},
	}
	got, connections := runReaderFrames(t, frames, 1, 1, 1)
	if connections != 1 || fmt.Sprint(got) != "[1]" {
		t.Fatalf("received %v over %d connections", got, connections)
	}
}

func TestResumeAndGap(t *testing.T) {
	s := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Query().Get("from") != "6" || r.Header.Get("Authorization") != "Bearer local" {
			t.Error("missing resume or authentication")
		}
		fmt.Fprintln(w, `data: {"v":1,"type":"hello","chain":125,"headSeq":6,"oldestSeq":3}`)
		for _, n := range []int{6, 7, 9} {
			fmt.Fprintf(w, "data: "+`{"v":1,"type":"tx","seq":%d,"height":1,"hash":"0x%064x","status":1,"relayedAtMs":%d}`+"\n\n", n, n, time.Now().UnixMilli())
		}
	}))
	defer s.Close()
	previous := http.DefaultTransport
	http.DefaultTransport = s.Client().Transport
	defer func() { http.DefaultTransport = previous }()
	cursor := uint64(5)
	seen := 0
	err := (Reader{URL: s.URL, Token: "local", Stats: new(Counters)}).read(context.Background(), &cursor, func(f Frame) bool { seen++; return f.Seq == 7 })
	if err != errGap || seen != 1 || cursor != 7 {
		t.Fatal(err, seen, cursor)
	}
}

func runReaderEvents(t *testing.T, events []string, wantReceived, wantResets uint64) ([]uint64, *Counters, uint64) {
	t.Helper()
	var requests atomic.Uint64
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		requests.Add(1)
		flusher := w.(http.Flusher)
		fmt.Fprintln(w, `data: {"v":1,"type":"hello","chain":125,"headSeq":0,"oldestSeq":1}`)
		for _, event := range events {
			fmt.Fprintln(w, "data: "+event)
		}
		flusher.Flush()
		<-r.Context().Done()
	}))
	defer server.Close()
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	stats := new(Counters)
	var resets atomic.Uint64
	var got []uint64
	done := make(chan struct{})
	go func() {
		(Reader{URL: server.URL, Stats: stats}).Run(ctx, func(f Frame) bool {
			got = append(got, f.Seq)
			if uint64(len(got)) >= wantReceived {
				cancel()
			}
			return true
		}, func() {
			resets.Add(1)
			cancel()
		})
		close(done)
	}()
	select {
	case <-done:
	case <-time.After(2 * time.Second):
		t.Fatal("reader did not stop")
	}
	if gotResets := resets.Load(); gotResets != wantResets {
		t.Fatalf("resets = %d, want %d", gotResets, wantResets)
	}
	return got, stats, requests.Load()
}

func txEvent(seq uint64) string {
	return fmt.Sprintf(`{"v":1,"type":"tx","seq":%d,"height":1,"hash":"0x%064x","status":1,"relayedAtMs":%d}`, seq, seq, time.Now().UnixMilli())
}

func TestUnconfirmedGapAdvancesWithoutReset(t *testing.T) {
	events := []string{txEvent(1), `{"v":1,"type":"gap","fromSeq":2,"toSeq":2,"reason":"unconfirmed"}`, `{"v":1,"type":"seal","lastSeq":2}`, `{"v":1,"type":"open","lastSeq":2}`, txEvent(3)}
	got, stats, connections := runReaderEvents(t, events, 2, 0)
	if fmt.Sprint(got) != "[1 3]" || connections != 1 || stats.Gaps.Load() != 0 || stats.Skipped.Load() != 1 {
		t.Fatalf("received %v over %d connections, gaps=%d skipped=%d", got, connections, stats.Gaps.Load(), stats.Skipped.Load())
	}
}

func TestUnconfirmedGapRangeCountsSkipped(t *testing.T) {
	events := []string{txEvent(1), `{"v":1,"type":"gap","fromSeq":2,"toSeq":4,"reason":"unconfirmed"}`, txEvent(5)}
	got, stats, connections := runReaderEvents(t, events, 2, 0)
	if fmt.Sprint(got) != "[1 5]" || connections != 1 || stats.Gaps.Load() != 0 || stats.Skipped.Load() != 3 {
		t.Fatalf("received %v over %d connections, gaps=%d skipped=%d", got, connections, stats.Gaps.Load(), stats.Skipped.Load())
	}
}

func TestUnconfirmedGapStillRejectsSequenceJump(t *testing.T) {
	events := []string{txEvent(1), `{"v":1,"type":"gap","fromSeq":2,"toSeq":2,"reason":"unconfirmed"}`, txEvent(4)}
	got, stats, connections := runReaderEvents(t, events, 2, 1)
	if fmt.Sprint(got) != "[1]" || connections != 1 || stats.Gaps.Load() != 1 || stats.Skipped.Load() != 1 {
		t.Fatalf("received %v over %d connections, gaps=%d skipped=%d", got, connections, stats.Gaps.Load(), stats.Skipped.Load())
	}
}

func TestInvalidGapsReset(t *testing.T) {
	tests := []struct {
		name string
		gap  string
	}{
		{name: "without numbers", gap: `{"v":1,"type":"gap","reason":"unconfirmed"}`},
		{name: "other reason", gap: `{"v":1,"type":"gap","fromSeq":2,"toSeq":2,"reason":"other"}`},
		{name: "without reason", gap: `{"v":1,"type":"gap","fromSeq":2,"toSeq":2}`},
		{name: "from ahead", gap: `{"v":1,"type":"gap","fromSeq":3,"toSeq":3,"reason":"unconfirmed"}`},
		{name: "from behind", gap: `{"v":1,"type":"gap","fromSeq":1,"toSeq":2,"reason":"unconfirmed"}`},
		{name: "to below from", gap: `{"v":1,"type":"gap","fromSeq":2,"toSeq":1,"reason":"unconfirmed"}`},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got, stats, connections := runReaderEvents(t, []string{txEvent(1), tt.gap}, 2, 1)
			if fmt.Sprint(got) != "[1]" || connections != 1 || stats.Gaps.Load() != 1 || stats.Skipped.Load() != 0 {
				t.Fatalf("received %v over %d connections, gaps=%d skipped=%d", got, connections, stats.Gaps.Load(), stats.Skipped.Load())
			}
		})
	}
}

func TestUnconfirmedGapInReplayAdvancesResume(t *testing.T) {
	s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Query().Get("from") != "6" {
			t.Error("missing resume")
		}
		fmt.Fprintln(w, `data: {"v":1,"type":"hello","chain":125,"headSeq":6,"oldestSeq":3}`)
		fmt.Fprintln(w, `data: {"v":1,"type":"gap","fromSeq":6,"toSeq":6,"reason":"unconfirmed"}`)
		fmt.Fprintln(w, "data: "+txEvent(7))
	}))
	defer s.Close()
	cursor := uint64(5)
	stats := new(Counters)
	var seen []uint64
	err := (Reader{URL: s.URL, Stats: stats}).read(context.Background(), &cursor, func(f Frame) bool {
		seen = append(seen, f.Seq)
		return true
	})
	if err != nil || fmt.Sprint(seen) != "[7]" || cursor != 7 || stats.Skipped.Load() != 1 {
		t.Fatalf("err=%v seen=%v cursor=%d skipped=%d", err, seen, cursor, stats.Skipped.Load())
	}
}

func TestNativeMaintainsSequence(t *testing.T) {
	s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprintln(w, `data: {"v":1,"type":"hello","chain":"125","headSeq":0}`)
		for i := 1; i < 50; i++ {
			fmt.Fprintf(w, `data: {"v":1,"type":"tx","seq":%d,"native":true,"from":"0x0000000000000000000000000000000000000000","status":1}`+"\n", i)
			fmt.Fprintf(w, `data: {"v":1,"type":"open","lastSeq":%d}`+"\n", i)
		}
		fmt.Fprintf(w, `data: {"v":1,"type":"tx","seq":50,"height":2,"hash":"0x%064x","status":1,"relayedAtMs":%d}`+"\n", 50, time.Now().UnixMilli())
		fmt.Fprintln(w, `data: {"v":1,"type":"gap"}`)
	}))
	defer s.Close()
	var cursor uint64
	stats := new(Counters)
	var seen []uint64
	err := (Reader{URL: s.URL, Stats: stats}).read(context.Background(), &cursor, func(f Frame) bool { seen = append(seen, f.Seq); return true })
	if err != errGap || len(seen) != 1 || seen[0] != 50 || cursor != 50 || stats.Native.Load() != 49 || stats.EVM.Load() != 1 {
		t.Fatal(err, seen, cursor, stats)
	}
}

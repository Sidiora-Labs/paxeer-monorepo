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

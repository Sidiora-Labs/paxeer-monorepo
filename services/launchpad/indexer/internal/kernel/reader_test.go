package kernel

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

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

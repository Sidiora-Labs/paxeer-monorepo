package preview

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"math/big"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/core/indexer/internal/kernel"
	"github.com/Sidiora-Technologies/KindleLaunch/core/indexer/internal/store"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/crypto"
)

func swap() kernel.Frame {
	ord := uint32(0)
	data := []byte{}
	for _, v := range []int64{1, 10, 21, 0, 1, 1000, 11} {
		data = append(data, common.LeftPadBytes(big.NewInt(v).Bytes(), 32)...)
	}
	return kernel.Frame{Seq: 1, Height: 11, Hash: common.HexToHash("0x123"), From: common.HexToAddress("0x1"), Logs: []kernel.Log{{Ord: &ord, Address: common.HexToAddress("0x2"), Topics: []common.Hash{crypto.Keccak256Hash([]byte("Swap(bytes32,address,bool,uint256,uint256,uint256,uint256,uint256,uint256)")), common.HexToHash("0x3"), common.HexToHash("0x1")}, Data: data}}}
}
func TestComparisonUsesRelayAndCommitTimes(t *testing.T) {
	var buf bytes.Buffer
	f := swap()
	f.RelayedAtMs = 2000
	o := New(f.Logs[0].Address.Hex(), slog.New(slog.NewJSONHandler(&buf, nil)))
	if !o.Accept(f) || len(o.rows) != 1 || o.matched.Load() != 1 {
		t.Fatal("decode")
	}
	for h := uint64(11); h <= 14; h++ {
		o.compare(context.Background(), observation{at: time.UnixMilli(2421), height: h})
		if (len(o.rows) == 0) != (h == 14) {
			t.Fatal(h)
		}
	}
	var got map[string]any
	if err := json.Unmarshal(buf.Bytes(), &got); err != nil || got["equal"] != false || got["lead_ms"] != float64(421) {
		t.Fatal(err, got)
	}
}

func TestComparisonBound(t *testing.T) {
	f := swap()
	o := New(f.Logs[0].Address.Hex(), slog.Default())
	if !o.Accept(f) {
		t.Fatal("decode")
	}
	o.expire(time.Now().Add(61 * time.Second))
	if len(o.rows) != 0 {
		t.Fatal("expired comparison retained")
	}
	o.mu.Lock()
	defer o.mu.Unlock()
	for i := 0; i <= cap(o.commits); i++ {
		o.Commit(context.Background(), store.CanonicalBatch{Blocks: []store.BlockCompleteness{{Height: 11}}}, nil)
	}
	if o.dropped.Load() != 1 {
		t.Fatal("expected one dropped observation")
	}
}

func shown(t *testing.T, buf *bytes.Buffer) (*Overlay, kernel.Frame, string) {
	t.Helper()
	f := swap()
	o := New(f.Logs[0].Address.Hex(), slog.New(slog.NewJSONHandler(buf, nil)))
	o.EnableDisplay()
	if !o.Accept(f) {
		t.Fatal("decode")
	}
	return o, f, strings.ToLower(common.HexToAddress("0x3").Hex())
}

func TestDisplayWithdrawsUnconfirmedRow(t *testing.T) {
	var buf bytes.Buffer
	o, f, pool := shown(t, &buf)
	rows := o.snapshot(pool)
	if len(rows) != 1 || rows[0].Token != "21" || rows[0].Quote != "10" || rows[0].Seq != "1" {
		t.Fatal(rows)
	}
	o.resetDisplay()
	if len(o.snapshot(pool)) != 0 || len(o.rows) != 1 {
		t.Fatal("a gap keeps the comparison and withdraws the row")
	}
	o.Accept(f)
	for h := uint64(11); h <= 14; h++ {
		o.compare(context.Background(), observation{at: time.Now(), height: h})
		if (len(o.snapshot(pool)) == 0) != (h == 14) {
			t.Fatal(h)
		}
	}
	o, _, pool = shown(t, &buf)
	o.expire(time.Now().Add(pendingFor - time.Second))
	if len(o.snapshot(pool)) != 1 {
		t.Fatal("withdrawn before its block was read")
	}
	o.expire(time.Now().Add(pendingFor))
	if len(o.snapshot(pool)) != 0 || len(o.rows) != 1 {
		t.Fatal("display expiry lost the comparison")
	}
	o.expire(time.Now().Add(61 * time.Second))
	if len(o.rows) != 0 {
		t.Fatal("comparison ledger did not expire")
	}
}

func TestDisplayKeepsReadRowForItsPublication(t *testing.T) {
	var buf bytes.Buffer
	o, _, pool := shown(t, &buf)
	at := time.Now()
	for k, r := range o.rows {
		r.LogIndex, r.received = "7", at
		o.rows[k] = r
	}
	buf.Reset()
	for h := uint64(11); h <= 20; h++ {
		o.compare(context.Background(), observation{at: at, height: h})
	}
	o.resetDisplay()
	if len(o.snapshot(pool)) != 1 || buf.Len() != 0 {
		t.Fatal("a read row was withdrawn or judged twice", buf.String())
	}
	o.expire(at.Add(committedFor))
	if len(o.rows) != 0 {
		t.Fatal("read row retained")
	}
}

func TestAcceptingLateTradeKeepsEarlierPoolTrade(t *testing.T) {
	var buf bytes.Buffer
	o, _, firstPool := shown(t, &buf)
	late := swap()
	late.Seq = 2
	late.Height = 12
	late.Hash = common.HexToHash("0x456")
	late.Logs[0].Topics[1] = common.HexToHash("0x4")
	late.RelayedAtMs = time.Now().Add(-5 * time.Second).UnixMilli()
	if !o.Accept(late) {
		t.Fatal("late trade rejected")
	}
	if got := len(o.snapshotPools(map[string]struct{}{firstPool: {}, strings.ToLower(common.HexToAddress("0x4").Hex()): {}})); got != 2 {
		t.Fatalf("snapshot contains %d trades after accepting late trade, want 2", got)
	}
	if got := len(o.snapshot(firstPool)); got != 1 || len(o.rows) != 2 {
		t.Fatalf("earlier trade was removed: rows=%d pool=%d", len(o.rows), got)
	}
}

func TestDisplayKeepsEarlyTradeAcrossUnconfirmedGap(t *testing.T) {
	var buf bytes.Buffer
	first := swap()
	first.V, first.Type, first.Status, first.RelayedAtMs = 1, "tx", 1, time.Now().UnixMilli()
	second := first
	second.Seq, second.Height, second.Hash = 3, 12, common.HexToHash("0x456")
	second.Logs = []kernel.Log{{Ord: first.Logs[0].Ord, Address: first.Logs[0].Address, Topics: append([]common.Hash(nil), first.Logs[0].Topics...), Data: append([]byte(nil), first.Logs[0].Data...)}}
	firstJSON, err := json.Marshal(first)
	if err != nil {
		t.Fatal(err)
	}
	secondJSON, err := json.Marshal(second)
	if err != nil {
		t.Fatal(err)
	}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		flusher := w.(http.Flusher)
		fmt.Fprintln(w, `data: {"v":1,"type":"hello","chain":125,"headSeq":0,"oldestSeq":1}`)
		fmt.Fprintln(w, "data: "+string(firstJSON))
		fmt.Fprintln(w, `data: {"v":1,"type":"gap","fromSeq":2,"toSeq":2,"reason":"unconfirmed"}`)
		fmt.Fprintln(w, "data: "+string(secondJSON))
		flusher.Flush()
		<-r.Context().Done()
	}))
	defer server.Close()
	o := New(first.Logs[0].Address.Hex(), slog.New(slog.NewJSONHandler(&buf, nil)))
	o.EnableDisplay()
	pool := strings.ToLower(common.HexToAddress("0x3").Hex())
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	done := make(chan struct{})
	go func() {
		o.Run(ctx, kernel.Reader{URL: server.URL})
		close(done)
	}()
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		if len(o.snapshot(pool)) == 2 {
			break
		}
		time.Sleep(5 * time.Millisecond)
	}
	if got := len(o.snapshot(pool)); got != 2 {
		t.Fatal("gap removed early trade", got)
	}
	cancel()
	select {
	case <-done:
	case <-time.After(time.Second):
		t.Fatal("overlay did not stop")
	}
}

func TestAcceptDoesNotShowTradeAtReadHeight(t *testing.T) {
	var buf bytes.Buffer
	o, f, pool := shown(t, &buf)
	o.rows = make(map[key]row)
	o.height = f.Height
	if !o.Accept(f) {
		t.Fatal("read trade rejected")
	}
	if got := len(o.snapshot(pool)); got != 0 || len(o.rows) != 0 {
		t.Fatalf("trade at read height shown: snapshot=%d rows=%d", got, len(o.rows))
	}
}

func TestDisplayStream(t *testing.T) {
	var buf bytes.Buffer
	o, _, pool := shown(t, &buf)
	server := httptest.NewServer(o)
	defer server.Close()
	for _, bad := range []string{"", "0x3", "zz"} {
		res, err := http.Get(server.URL + "?pool=" + bad)
		if err != nil || res.StatusCode != http.StatusNotFound {
			t.Fatal(bad, err)
		}
		res.Body.Close()
	}
	res, err := http.Get(server.URL + "?pool=" + pool)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	scan := bufio.NewScanner(res.Body)
	next := func() []map[string]any {
		for scan.Scan() {
			if line, ok := strings.CutPrefix(scan.Text(), "data: "); ok {
				var rows []map[string]any
				if err := json.Unmarshal([]byte(line), &rows); err != nil || rows == nil {
					t.Fatal(err, line)
				}
				return rows
			}
		}
		t.Fatal("stream ended", scan.Err())
		return nil
	}
	if rows := next(); len(rows) != 1 || rows[0]["Token"] != "21" || rows[0]["PriceWad"] == "" {
		t.Fatal(rows)
	}
	started := time.Now()
	o.resetDisplay()
	if rows := next(); len(rows) != 0 || time.Since(started) > time.Second {
		t.Fatal("withdrawal", rows)
	}
	shadow := New(common.HexToAddress("0x2").Hex(), slog.Default())
	rec := httptest.NewRecorder()
	shadow.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/?pool="+pool, nil))
	if rec.Code != http.StatusNotFound || len(shadow.snapshot(pool)) != 0 {
		t.Fatal("shadow mode answers")
	}
}

func TestDisplayPoolListValidationAndIsolation(t *testing.T) {
	var buf bytes.Buffer
	o, _, pool := shown(t, &buf)
	other := "0x0000000000000000000000000000000000000004"
	server := httptest.NewServer(o)
	defer server.Close()
	for _, query := range []string{"?pools=", "?pools=" + pool + "," + pool, "?pools=" + pool + ",0x000000000000000000000000000000000000000A", "?pools=" + strings.Repeat(pool+",", 50) + pool} {
		res, err := http.Get(server.URL + query)
		if err != nil || res.StatusCode != http.StatusNotFound {
			t.Fatal(query, err, res.StatusCode)
		}
		res.Body.Close()
	}
	res, err := http.Get(server.URL + "?pools=" + pool + "," + other)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	scan := bufio.NewScanner(res.Body)
	for scan.Scan() {
		line, ok := strings.CutPrefix(scan.Text(), "data: ")
		if !ok {
			continue
		}
		var rows []row
		if err := json.Unmarshal([]byte(line), &rows); err != nil || len(rows) != 1 || rows[0].Pool != pool {
			t.Fatal(err, rows)
		}
		break
	}
}

func TestOldPoolWaitsForQualification(t *testing.T) {
	f := swap()
	old := "0x67e1b3d89c1c660f06589a94d9e58d5f540c83f5"
	f.Logs[0].Topics[1] = common.HexToHash(old)
	o := New(f.Logs[0].Address.Hex(), slog.Default())
	o.EnableDisplay()
	if !o.Accept(f) || len(o.snapshot(old)) != 0 || len(o.rows) != 1 {
		t.Fatal("listed preview exposed or lost before qualification")
	}
}

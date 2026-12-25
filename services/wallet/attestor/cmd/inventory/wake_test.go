package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"github.com/Sidiora-Labs/Paxeer-X-Network/human/wallet/attestor/internal/server"
)

func TestIdleRoundsWriteNothing(t *testing.T) {
	s, _, f := newServeFixture(t, nil)
	for range 3 {
		if err := s.round(context.Background()); err != nil {
			t.Fatal(err)
		}
		w := httptest.NewRecorder()
		s.healthHandler().ServeHTTP(w, httptest.NewRequest("GET", "/healthz", nil))
		if w.Code != 200 {
			t.Fatal("idle round failed to refresh health")
		}
	}
	if _, err := os.Stat(filepath.Join(f.dir, stateJournalName)); !os.IsNotExist(err) {
		t.Fatal("idle round created a journal")
	}
}

func TestHealthDuringHeldRequest(t *testing.T) {
	s, _, _ := newServeFixture(t, nil)
	started := make(chan struct{})
	release := make(chan struct{})
	gateway := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		close(started)
		select {
		case <-release:
			_ = json.NewEncoder(w).Encode(requestEnvelope{})
		case <-r.Context().Done():
		}
	}))
	defer gateway.Close()
	s.settings.gatewayURL = gateway.URL
	s.settings.interval = 5 * time.Second
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	status := func(want int) {
		t.Helper()
		w := httptest.NewRecorder()
		s.healthHandler().ServeHTTP(w, httptest.NewRequest("GET", "/healthz", nil))
		if w.Code != want {
			t.Fatalf("health %d, want %d", w.Code, want)
		}
	}
	s.markRound(time.Now().Add(-2 * s.settings.interval))
	done := make(chan error, 1)
	go func() { done <- s.round(ctx) }()
	select {
	case <-started:
	case <-time.After(2 * time.Second):
		t.Fatal("gateway did not receive request")
	}
	status(http.StatusOK)
	s.markRound(time.Now().Add(-3*s.settings.interval - time.Millisecond))
	status(http.StatusServiceUnavailable)
	close(release)
	if err := <-done; err != nil {
		t.Fatal(err)
	}
	status(http.StatusOK)
}

func TestUnapprovedCountChangesAcrossRestart(t *testing.T) {
	s, g, f := newServeFixture(t, nil)
	denied := signingRequest("account:user:standard:ed25519:0", "ed25519", "user")
	denied2 := signingRequest("account:user2:standard:ed25519:0", "ed25519", "user2")
	for i, n := range []int{1, 1, 2, 2, 0, 0} {
		if i == 1 || i == 4 {
			s = &inventoryService{settings: s.settings, private: s.private, verifier: s.verifier, client: s.client}
		}
		g.mu.Lock()
		g.requests = []server.InventoryKey{denied, denied2}[:n]
		g.mu.Unlock()
		if err := s.round(context.Background()); err != nil {
			t.Fatal(err)
		}
	}
	file, err := os.Open(filepath.Join(f.dir, stateJournalName))
	if err != nil {
		t.Fatal(err)
	}
	defer file.Close()
	dec := json.NewDecoder(file)
	for _, want := range []int{1, 2, 0} {
		var line journalLine
		if err := dec.Decode(&line); err != nil || line.Kind != "round" || line.Unapproved != want {
			t.Fatalf("want %d, got %+v, %v", want, line, err)
		}
	}
	if dec.More() {
		t.Fatal("repeated count written")
	}
}

type measuredReader struct {
	io.ReaderAt
	bytes   int
	largest int
}

func (r *measuredReader) ReadAt(p []byte, off int64) (int, error) {
	n, err := r.ReaderAt.ReadAt(p, off)
	r.bytes += n
	r.largest = max(r.largest, n)
	return n, err
}

// Reference implementation from before incremental journal reads.
func wholeJournal(r io.Reader, now time.Time) (int, error) {
	decoder := json.NewDecoder(r)
	count := 0
	for {
		var line journalLine
		err := decoder.Decode(&line)
		if errors.Is(err, io.EOF) {
			return count, nil
		}
		if err != nil {
			return 0, errors.New("inventory journal is invalid")
		}
		at, err := time.Parse(time.RFC3339Nano, line.Time)
		if err != nil {
			return 0, errors.New("inventory journal time is invalid")
		}
		if line.Kind == "approval" && at.After(now.Add(-time.Hour)) && !at.After(now) && hasString(line.Operations, "generate") {
			count++
		}
	}
}

func TestRecentGenerationsTailMatchesWholeRead(t *testing.T) {
	now := time.Now().UTC()
	line := func(delta time.Duration) string {
		raw, err := json.Marshal(journalLine{Kind: "approval", Time: now.Add(delta).Format(time.RFC3339Nano), Sequence: "1", Operations: []string{"generate"}})
		if err != nil {
			t.Fatal(err)
		}
		return string(raw) + "\n"
	}
	old, recent := line(-2*time.Hour), line(-time.Second)
	for _, tc := range []struct{ name, raw string }{
		{"empty", ""},
		{"one line", recent},
		{"complete without newline", strings.TrimSpace(recent)},
		{"cut last line", old + recent[:len(recent)-4]},
		{"100000 lines", recent + strings.Repeat(old, 99997) + line(-time.Hour) + recent},
		{"out of order restart", recent + strings.Repeat(old, 5000) + line(time.Minute) + line(0)},
		{"bad old time", strings.Replace(old, now.Add(-2*time.Hour).Format(time.RFC3339Nano), "invalid", 1) + strings.Repeat(old, 2000)},
		{"large record", strings.Replace(recent, "approval", strings.Repeat("a", 2*journalBlock), 1) + recent},
	} {
		t.Run(tc.name, func(t *testing.T) {
			file, err := os.CreateTemp(t.TempDir(), "journal")
			if err != nil {
				t.Fatal(err)
			}
			defer file.Close()
			if _, err := file.WriteString(tc.raw); err != nil {
				t.Fatal(err)
			}
			var index journalIndex
			check := func(at time.Time, expectedBytes int) {
				t.Helper()
				info, err := file.Stat()
				if err != nil {
					t.Fatal(err)
				}
				start := time.Now()
				want, wholeErr := wholeJournal(io.NewSectionReader(file, 0, info.Size()), at)
				wholeTime := time.Since(start)
				reader := &measuredReader{ReaderAt: file}
				start = time.Now()
				got, tailErr := index.update(reader, info, at)
				t.Logf("full %d bytes in %v, incremental %d bytes in %v, count %d", info.Size(), wholeTime, reader.bytes, time.Since(start), got)
				if got != want || fmt.Sprint(wholeErr) != fmt.Sprint(tailErr) {
					t.Fatalf("got %d %v, want %d %v", got, tailErr, want, wholeErr)
				}
				if reader.largest > journalBlock || (expectedBytes >= 0 && reader.bytes != expectedBytes) {
					t.Fatalf("read %d bytes (largest %d), expected %d", reader.bytes, reader.largest, expectedBytes)
				}
			}
			check(now, -1)
			if strings.HasPrefix(tc.name, "cut") || strings.HasPrefix(tc.name, "bad") {
				return
			}
			check(now, 0)
			if _, err := file.WriteString(recent); err != nil {
				t.Fatal(err)
			}
			check(now, len(recent))
			check(now.Add(time.Minute), 0)
			check(now.Add(2*time.Hour), 0)
			check(now, -1)
		})
	}
}

func TestGatewayPolling(t *testing.T) {
	for _, mode := range []string{"old gateway", "new gateway holds", "holds too long", "refused key"} {
		t.Run(mode, func(t *testing.T) {
			s, _, _ := newServeFixture(t, nil)
			s.settings.interval = 1600 * time.Millisecond

			ctx, cancel := context.WithCancel(context.Background())
			defer cancel()
			calls := make(chan time.Time, 4)
			gateway := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				wait, err := strconv.ParseFloat(r.URL.Query().Get("wait"), 64)
				if err != nil || wait <= 0 || wait >= s.settings.interval.Seconds() || wait > 10 {
					t.Error("invalid wait")
				}
				calls <- time.Now()
				if mode != "old gateway" {
					w.Header().Set("Inventory-Wait", "1")
				}
				var keys []server.InventoryKey
				switch mode {
				case "new gateway holds":
					time.Sleep(1100 * time.Millisecond)
				case "holds too long":
					<-r.Context().Done()
					return
				case "refused key":
					keys = []server.InventoryKey{{KeyID: "invalid"}}
				}
				_ = json.NewEncoder(w).Encode(requestEnvelope{InventoryRequests: keys})
			}))
			defer gateway.Close()
			s.settings.gatewayURL = gateway.URL
			s.settings.listenAddr = net.JoinHostPort(gateway.Listener.Addr().(*net.TCPAddr).IP.String(), "0")
			done := make(chan error, 1)
			go func() { done <- s.serve(ctx, nil) }()
			defer func() {
				cancel()
				if err := <-done; err != nil {
					t.Error(err)
				}
			}()
			timeout := 2300 * time.Millisecond
			if mode == "holds too long" {
				// At 1.6s the gateway gets 600ms plus 5s for the reply.
				timeout = 6200 * time.Millisecond
			}
			next := func() time.Time {
				select {
				case at := <-calls:
					return at
				case <-time.After(timeout):
					t.Fatal("poll did not resume")
					return time.Time{}
				}
			}
			first := next()
			delta := next().Sub(first)
			t.Logf("GET spacing %v", delta)
			low, high := time.Second, 1450*time.Millisecond
			switch mode {
			case "holds too long":
				low, high = 5550*time.Millisecond, 6100*time.Millisecond
			case "refused key":
				low, high = 1550*time.Millisecond, 2000*time.Millisecond
			case "old gateway":
				low, high = 1550*time.Millisecond, 2100*time.Millisecond
			}
			if delta < low || delta > high {
				t.Fatalf("unexpected retry after %v", delta)
			}
			s.mu.RLock()
			healthy := !s.lastRound.IsZero()
			s.mu.RUnlock()
			if healthy != (mode != "holds too long") {
				t.Error("wrong health after wait")
			}
		})
	}
}

// Exercise the real poll loop, state files and gateway handler with a virtual
// clock. Network I/O would prevent synctest from advancing the clock.
type wakeTransport func(*http.Request) (*http.Response, error)

func (f wakeTransport) RoundTrip(r *http.Request) (*http.Response, error) {
	return f(r)
}

func wakeService(t *testing.T, onRead func(*http.Request, *loopbackGateway)) (*inventoryService, *loopbackGateway) {
	t.Helper()
	s, g, _ := newServeFixture(t, nil)
	g.server.Close()
	s.settings.interval = 5 * time.Second
	s.client = &http.Client{Timeout: 15 * time.Second, Transport: wakeTransport(func(r *http.Request) (*http.Response, error) {
		w := httptest.NewRecorder()
		if r.URL.Path == requestsPath {
			w.Header().Set("Inventory-Wait", "1")
			onRead(r, g)
			if err := r.Context().Err(); err != nil {
				return nil, err
			}
		}
		g.server.Config.Handler.ServeHTTP(w, r)
		return w.Result(), nil
	})}
	return s, g
}

func requestedWait(r *http.Request) time.Duration {
	raw := r.URL.Query().Get("wait")
	if raw == "" {
		return 0
	}
	wait, err := time.ParseDuration(raw + "s")
	if err != nil {
		panic(err)
	}
	return wait
}

func TestWakeWaitAndDeadline(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		var hold, limit time.Duration
		s, _ := wakeService(t, func(r *http.Request, _ *loopbackGateway) {
			hold = requestedWait(r)
			deadline, _ := r.Context().Deadline()
			limit = time.Until(deadline)
		})
		for _, tc := range []struct{ interval, wait, timeout int }{
			{500, 0, 5000}, {1000, 0, 5000}, {2000, 1000, 6000}, {5000, 4000, 9000},
			{10000, 9000, 14000}, {30000, 9999, 14999}, {60000, 9999, 14999},
		} {
			s.settings.interval = time.Duration(tc.interval) * time.Millisecond
			if err := s.round(context.Background()); err != nil {
				t.Fatal(err)
			}
			if hold != time.Duration(tc.wait)*time.Millisecond || limit != time.Duration(tc.timeout)*time.Millisecond {
				t.Errorf("%d ms interval: wait %v, limit %v, want %d ms and %d ms", tc.interval, hold, limit, tc.wait, tc.timeout)
			}
		}
	})
}

func TestWakeAnswerAfterHold(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		s, _ := wakeService(t, func(r *http.Request, _ *loopbackGateway) {
			time.Sleep(requestedWait(r) + 300*time.Millisecond)
		})
		start := time.Now()
		err := s.round(context.Background())
		t.Logf("round %v, error %v", time.Since(start), err)
		if err != nil || time.Since(start) != 4300*time.Millisecond {
			t.Fatal("expected successful 4s hold plus 300ms")
		}
	})
}

func TestWakeLateAnswersKeepHealth(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		out, err := os.CreateTemp(t.TempDir(), "stderr")
		if err != nil {
			t.Fatal(err)
		}
		defer out.Close()
		old := os.Stderr
		os.Stderr = out
		defer func() { os.Stderr = old }()
		s, g := wakeService(t, func(r *http.Request, _ *loopbackGateway) {
			select {
			case <-time.After(requestedWait(r) + 1500*time.Millisecond):
			case <-r.Context().Done():
			}
		})
		start := time.Now()
		s.markRound(start)
		ctx, cancel := context.WithCancel(context.Background())
		defer cancel()
		go s.poll(ctx)
		health := s.healthHandler()
		bad := 0
		for range 170 {
			time.Sleep(100 * time.Millisecond)
			w := httptest.NewRecorder()
			health.ServeHTTP(w, httptest.NewRequest("GET", "/healthz", nil))
			if w.Code != http.StatusOK {
				bad++
			}
		}
		cancel()
		synctest.Wait()
		lines := strings.Count(string(readFile(t, out.Name())), "\n")
		t.Logf("17s: %d responses, last success %v, %d unhealthy samples, %d error lines", g.requestReads, s.lastRound.Sub(start), bad, lines)
		if bad != 0 || lines != 0 || g.requestReads != 3 || s.lastRound.Sub(start) != 16500*time.Millisecond {
			t.Fatal("late replies failed to refresh health")
		}
	})
}

func TestWakeRefusedReadCount(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		first := generationRequest("account:first:standard:ed25519:0", "ed25519", "first")
		blocked := generationRequest("account:other:standard:ed25519:0", "ed25519", "other")
		start := time.Now()
		var reads []time.Duration
		s, g := wakeService(t, func(r *http.Request, g *loopbackGateway) {
			if len(g.posts) == 0 {
				g.requests = []server.InventoryKey{first}
				return
			}
			reads = append(reads, time.Since(start))
			time.Sleep(250 * time.Millisecond)
			g.requests = []server.InventoryKey{blocked}
		})
		s.settings.maxGenerationsHour = 1
		ctx, cancel := context.WithTimeout(context.Background(), 14*time.Second)
		defer cancel()
		s.poll(ctx)
		t.Logf("refused reads in 14s: %v", reads)
		if len(g.posts) != 1 || !slices.Equal(reads, []time.Duration{0, 5 * time.Second, 10 * time.Second}) {
			t.Fatal("refused generation should be read once per interval from round start")
		}
	})
}

func TestWakeRefusedThenNewKey(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		first := generationRequest("account:first:standard:ed25519:0", "ed25519", "first")
		wrong := first
		wrong.Owner = "wrong"
		next := generationRequest("account:new:standard:ed25519:0", "ed25519", "new")
		start := time.Now()
		var reads []time.Duration
		s, g := wakeService(t, func(r *http.Request, g *loopbackGateway) {
			reads = append(reads, time.Since(start))
			switch len(reads) {
			case 1:
				g.requests = []server.InventoryKey{first}
			case 2:
				g.requests = []server.InventoryKey{wrong}
			default:
				g.requests = []server.InventoryKey{wrong, next}
			}
		})
		ctx, cancel := context.WithTimeout(context.Background(), 5500*time.Millisecond)
		defer cancel()
		s.poll(ctx)
		t.Logf("GETs %v, posts %d", reads, len(g.posts))
		if !slices.Equal(reads, []time.Duration{0, 0, 5 * time.Second, 5 * time.Second}) || len(g.posts) != 2 || len(g.posts[1].Keys) != 2 || g.posts[1].Keys[0].Owner != first.Owner || g.posts[1].Keys[1].KeyID != next.KeyID {
			t.Fatal("expected new key at next interval and immediate rearm despite refusal")
		}
	})
}

func TestWakeReplayThenSign(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		gen := generationRequest("account:first:standard:ed25519:0", "ed25519", "first")
		sign := signingRequest(gen.KeyID, gen.Curve, gen.Owner)
		start := time.Now()
		var reads []time.Duration
		s, g := wakeService(t, func(r *http.Request, g *loopbackGateway) {
			reads = append(reads, time.Since(start))
			switch len(reads) {
			case 1, 2:
				g.requests = []server.InventoryKey{gen}
			case 3:
				g.requests = []server.InventoryKey{sign}
			default:
				g.requests = nil
			}
		})
		ctx, cancel := context.WithTimeout(context.Background(), 1500*time.Millisecond)
		defer cancel()
		s.poll(ctx)
		journal := readFile(t, filepath.Join(s.settings.stateDir, stateJournalName))
		t.Logf("GETs %v, posts %d, refusal records %d", reads, len(g.posts), strings.Count(string(journal), "unapproved"))
		if !slices.Equal(reads, []time.Duration{0, 0, time.Second, time.Second}) || len(g.posts) != 2 || !hasOperation(g.posts[1].Keys[0], "sign") || strings.Contains(string(journal), "unapproved") {
			t.Fatal("replayed approval should neither count as refused nor delay signing")
		}
	})
}

func TestWakeNeverAnswers(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		start := time.Now()
		var reads []time.Duration
		s, _ := wakeService(t, func(r *http.Request, _ *loopbackGateway) {
			reads = append(reads, time.Since(start))
			<-r.Context().Done()
		})
		ctx, cancel := context.WithTimeout(context.Background(), 9500*time.Millisecond)
		defer cancel()
		s.poll(ctx)
		t.Logf("GETs %v", reads)
		if !slices.Equal(reads, []time.Duration{0, 9 * time.Second}) || !s.lastRound.IsZero() {
			t.Fatal("expected immediate retry at 9s without advancing health")
		}
	})
}

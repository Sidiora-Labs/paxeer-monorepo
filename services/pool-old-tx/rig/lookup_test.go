package rig

import (
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func answer(method string, n int, id string) string {
	field := "hash"
	if method == receipt {
		field = "transactionHash"
	}
	return fmt.Sprintf(`{"jsonrpc":"2.0","id":%s,"result":{"%s":"0x%064x","blockNumber":"0x1234"}}`, id, field, n)
}

func TestLookup(t *testing.T) {
	s := start(t)
	s.pool.reply(0, 200, found)
	s.check(t, call(receipt, 1, "1"), found)
	s.calls(t, 1, 0)
	s.pool.reply(0, 200, null)
	s.archive.handle(func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		if string(b) != call(receipt, 10, "1") && string(b) != call(transaction, 10, "1") {
			t.Error("wrong archive question")
		}
		method := receipt
		if string(b) == call(transaction, 10, "1") {
			method = transaction
		}
		io.WriteString(w, answer(method, 10, "1"))
	})
	for _, method := range []string{receipt, transaction} {
		for _, id := range []string{"900719925474099345678901", `"a\u0026<b>"`, "null", "-0.20e+4"} {
			s.check(t, call(method, 10, id), answer(method, 10, id))
		}
	}
	s.pool.reply(0, 200, `{"result":{"new":true}}`)
	s.check(t, call(receipt, 10, "1"), `{"result":{"new":true}}`)
	s.calls(t, 10, 2)
	c := s.counts(t)
	if c["found"] != 2 || c["nulls"] != 8 || c["requests"] != 10 {
		t.Fatal("wrong counters")
	}
}

func TestMinedNextPoll(t *testing.T) {
	s := start(t)
	q := call(receipt, 1, "1")
	s.check(t, q, null)
	time.Sleep(time.Second)
	s.pool.reply(0, 200, found)
	s.check(t, q, found)
	s.calls(t, 2, 1)
}

func TestPolling(t *testing.T) {
	for _, rate := range []int{1, 10} {
		t.Run(strconv.Itoa(rate), func(t *testing.T) {
			s := start(t)
			q := call(receipt, 2, "1")
			start := time.Now()
			for i := 0; i <= 2*rate; i++ {
				time.Sleep(time.Until(start.Add(time.Duration(i) * time.Second / time.Duration(rate))))
				s.check(t, q, null)
			}
			s.calls(t, int64(2*rate+1), 1)
			if s.counts(t)["archive_null"] != 1 {
				t.Fatal("expected one archive null")
			}
		})
	}
}

func TestConcurrent(t *testing.T) {
	for _, distinct := range []bool{false, true} {
		t.Run(fmt.Sprint("distinct=", distinct), func(t *testing.T) {
			n := 32
			s := start(t)
			s.archive.reply(350*time.Millisecond, 200, answer(receipt, 10, "1"))
			if distinct {
				n = 200
				s.archive.reply(350*time.Millisecond, 200, null)
			}
			// Synchronize at the pool, after opening the client and proxy
			// connections. Only the null replies contend for archive slots.
			arrived := make(chan struct{}, n)
			release := make(chan struct{})
			s.pool.handle(func(w http.ResponseWriter, r *http.Request) {
				io.Copy(io.Discard, r.Body)
				arrived <- struct{}{}
				<-release
				io.WriteString(w, null)
			})
			var wg sync.WaitGroup
			ready := make(chan struct{})
			for i := range n {
				wg.Add(1)
				go func() {
					defer wg.Done()
					<-ready
					id := strconv.Itoa(i)
					k, want := 10, answer(receipt, 10, id)
					if distinct {
						k, want = i, null
					}
					s.check(t, call(receipt, k, id), want)
				}()
			}
			close(ready)
			timeout := time.After(10 * time.Second)
			for range n {
				select {
				case <-arrived:
				case <-timeout:
					close(release)
					wg.Wait()
					t.Fatal("pool barrier timed out")
				}
			}
			start := time.Now()
			close(release)
			wg.Wait()
			c := s.counts(t)
			t.Logf("elapsed=%d ms pool=%d asked=%d refused=%d", time.Since(start).Milliseconds(), c["requests"], c["archive_asked"], c["refused"])
			if distinct {
				s.calls(t, 200, 2)
				if c["refused"] != 198 {
					t.Fatal("cap did not reject excess immediately")
				}
			} else {
				s.calls(t, 32, 1)
			}
		})
	}
}

func TestArchiveFailures(t *testing.T) {
	success := answer(receipt, 1, "1")
	for _, tc := range []struct {
		name   string
		delay  time.Duration
		code   int
		answer string
	}{
		{"silent", 0, 0, ""}, {"slow-success", 1900 * time.Millisecond, 200, success}, {"too-slow", 5 * time.Second, 200, success},
		{"refused", 0, 0, ""}, {"error", 0, 200, `{"error":{"code":-1},"result":null}`},
		{"rubbish", 0, 200, "oops"}, {"missing", 0, 200, "{}"}, {"status", 0, 503, success}, {"wrong-type", 0, 200, `{"id":1,"result":true}`},
	} {
		t.Run(tc.name, func(t *testing.T) {
			s := start(t)
			switch tc.name {
			case "silent":
				s.archive.handle(func(w http.ResponseWriter, r *http.Request) { io.Copy(io.Discard, r.Body); <-r.Context().Done() })
			case "refused":
				s.archive.Close()
			default:
				s.archive.reply(tc.delay, tc.code, tc.answer)
			}
			q := call(receipt, 1, "1")
			replied := make(chan time.Time, 2)
			s.pool.handle(func(w http.ResponseWriter, r *http.Request) {
				io.Copy(io.Discard, r.Body)
				replied <- time.Now()
				io.WriteString(w, null)
			})
			want := null
			if tc.name == "slow-success" {
				want = success
			}
			s.check(t, q, want)
			elapsed := time.Since(<-replied)
			t.Logf("pool reply to caller %.3f ms", float64(elapsed)/1e6)
			if elapsed > 2*time.Second || ((tc.name == "silent" || tc.name == "too-slow") && elapsed < 1950*time.Millisecond) {
				t.Error("deadline missed")
			}
			s.check(t, q, want)
			calls := int64(1)
			if tc.name == "refused" {
				calls = 0
			}
			s.calls(t, 2, calls)
			// The caller's hard timer can fire just before the transport returns.
			for end := time.Now().Add(time.Second); ; {
				c := s.counts(t)
				if c["archive_asked"] == 1 && ((want == success && c["found"] == 1) || (want == null && c["failed"] == 1)) {
					break
				}
				if time.Now().After(end) {
					t.Fatal("wrong archive outcome")
				}
				time.Sleep(time.Millisecond)
			}
		})
	}
}

func TestArchiveRecovery(t *testing.T) {
	for _, tc := range []struct {
		name, method string
		delay        time.Duration
		code         int
	}{
		{"timeout", receipt, 5 * time.Second, 200},
		{"502", transaction, 0, 502},
	} {
		t.Run(tc.name, func(t *testing.T) {
			s := start(t)
			q, success := call(tc.method, 1, "1"), answer(tc.method, 1, "1")
			s.archive.reply(tc.delay, tc.code, success)
			s.check(t, q, null)
			s.archive.reply(0, 200, success)
			// A timeout can return to the caller just before the failure is recorded.
			for end := time.Now().Add(time.Second); s.counts(t)["failed"] != 1; {
				if time.Now().After(end) {
					t.Fatal("failure not recorded")
				}
				time.Sleep(time.Millisecond)
			}
			since := time.Now()
			time.Sleep(time.Until(since.Add(4500 * time.Millisecond)))
			s.check(t, q, null)
			s.calls(t, 2, 1)
			t.Logf("within window at %d ms, archive=%d", time.Since(since).Milliseconds(), s.archive.calls.Load())
			time.Sleep(time.Until(since.Add(5100 * time.Millisecond)))
			s.check(t, q, success)
			s.calls(t, 3, 2)
			t.Logf("first retry at %d ms, archive=%d", time.Since(since).Milliseconds(), s.archive.calls.Load())
		})
	}
}

func TestArchiveNullRetention(t *testing.T) {
	s := start(t)
	q := call(receipt, 1, "1")
	s.check(t, q, null)
	s.archive.reply(0, 200, answer(receipt, 1, "1"))
	time.Sleep(6 * time.Second)
	s.check(t, q, null)
	s.calls(t, 2, 1)
	if s.counts(t)["archive_null"] != 1 {
		t.Fatal("expected one honest archive null")
	}
}

func TestPollingFailedHash(t *testing.T) {
	s := start(t)
	q := call(receipt, 1, "1")
	var failed atomic.Int64
	s.archive.handle(func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		switch string(b) {
		case q:
			failed.Add(1)
			w.WriteHeader(502)
		case call(receipt, 2, "1"):
			io.WriteString(w, answer(receipt, 2, "1"))
		case call(receipt, 3, "1"):
			io.WriteString(w, answer(receipt, 3, "1"))
		default:
			t.Error("unexpected archive question")
		}
	})
	start := time.Now()
	for i := range 120 {
		time.Sleep(time.Until(start.Add(time.Duration(i) * 100 * time.Millisecond)))
		s.check(t, q, null)
		// Break the failure streak between retries, away from the rate limit.
		if i == 25 || i == 75 {
			n := 2 + i/50
			s.check(t, call(receipt, n, "1"), answer(receipt, n, "1"))
		}
	}
	time.Sleep(time.Until(start.Add(12 * time.Second)))
	s.calls(t, 122, 5)
	c := s.counts(t)
	t.Logf("120 polls in %d ms, failed hash asked %d times, found=%d", time.Since(start).Milliseconds(), failed.Load(), c["found"])
	if failed.Load() != 3 || c["failed"] != 3 || c["found"] != 2 || c["paused"] != 0 || c["refused"] != 0 {
		t.Fatalf("unexpected polling counters %v", c)
	}
}

func TestPause(t *testing.T) {
	s := start(t)
	s.expectMinute = true
	s.archive.reply(0, 200, answer(transaction, 0, "2"))
	for i := range 3 {
		if i == 1 {
			s.archive.reply(0, 502, "")
		}
		if i == 2 {
			time.Sleep(1050 * time.Millisecond)
		}
		s.check(t, call(transaction, i, "1"), null)
	}
	since := time.Now()
	s.archive.reply(0, 200, answer(transaction, 4, "1"))
	s.check(t, call(transaction, 4, "1"), null)
	time.Sleep(time.Until(since.Add(6 * time.Second)))
	s.check(t, call(transaction, 2, "1"), null)
	s.calls(t, 5, 3)
	if s.counts(t)["paused"] != 2 {
		t.Fatal("expired failure should hit the global pause")
	}
	time.Sleep(time.Until(since.Add(59 * time.Second)))
	s.check(t, call(transaction, 4, "1"), null)
	s.calls(t, 6, 3)
	time.Sleep(time.Until(since.Add(60100 * time.Millisecond)))
	s.check(t, call(transaction, 4, "1"), answer(transaction, 4, "1"))
	s.calls(t, 7, 4)
	c := s.counts(t)
	if c["failed"] != 3 || c["paused"] != 3 || c["found"] != 1 {
		t.Fatal("wrong pause counters")
	}
}

func TestArchiveIdentity(t *testing.T) {
	for _, method := range []string{receipt, transaction} {
		hash := fmt.Sprintf("0x%064x", 0xabc)
		valid := answer(method, 0xabc, "1")
		upper := strings.Replace(valid, hash, strings.ToUpper(hash), 1)
		for _, tc := range []struct{ name, reply string }{
			{"different", answer(method, 0xdef, "1")},
			{"missing", found},
			{"non-string", strings.Replace(valid, `"`+hash+`"`, "123", 1)},
			{"foreign-id", answer(method, 0xabc, "2")},
			{"string-id", answer(method, 0xabc, `"1"`)},
			{"missing-id", strings.Replace(valid, `"id":1,`, "", 1)},
			{"foreign-null", strings.Replace(null, `"id":1`, `"id":2`, 1)},
			{"foreign-error", `{"jsonrpc":"2.0","id":2,"error":{"code":-1}}`},
			{"uppercase", upper},
		} {
			t.Run(method+"/"+tc.name, func(t *testing.T) {
				s := start(t)
				s.archive.reply(0, 200, tc.reply)
				want := null
				foreign := uint64(1)
				if tc.name == "uppercase" {
					want, foreign = upper, 0
				}
				q := call(method, 0xabc, "1")
				s.check(t, q, want)
				s.check(t, q, want)
				s.calls(t, 2, 1)
				c := s.counts(t)
				if c["foreign"] != foreign || c["failed"] != foreign || c["found"] != 1-foreign || c["archive_null"] != 0 {
					t.Fatalf("unexpected identity counters %v", c)
				}
			})
		}
	}
}

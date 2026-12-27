package rig

import (
	"bytes"
	"compress/gzip"
	"io"
	"net"
	"net/http"
	"strings"
	"testing"
	"time"
)

func TestEligibility(t *testing.T) {
	s := start(t)
	q := call(receipt, 1, "1")
	h := strings.Repeat("0", 63) + "1"
	for i, body := range []string{
		"[" + q + "]", "[" + q + "," + send + "]", ordinary, "bad JSON", q + "{}", q + "!",
		strings.Replace(q, h, h[1:], 1), strings.Replace(q, h, h+"a", 1),
		strings.Replace(q, h, "g"+h[1:], 1), strings.Replace(q, "0x", "0X", 1),
		strings.Replace(q, `"]`, `",1]`, 1), strings.Replace(q, `"id":1,`, "", 1),
		call(receipt, 1, "true"), call(receipt, 1, "[]"), call(receipt, 1, "{}"),
		strings.Replace(q, "params", "Params", 1), strings.Replace(q, "method", "METHOD", 1),
	} {
		s.check(t, body, null)
		s.calls(t, int64(i+1), 0)
	}
	for _, answer := range []string{"{}", "no", "[" + null + "]", null + "1", `{"result":false}`, `{"result":null,"error":{"code":-1}}`, found} {
		s.pool.reply(0, 200, answer)
		s.check(t, q, answer)
	}
	s.pool.reply(0, 500, null)
	if b, status := s.post(s.url, q); status != 500 || b != null {
		t.Fatal("wrong pool error response")
	}
	if s.archive.calls.Load() != 0 {
		t.Fatal("unexpected archive question")
	}
}

func TestPassthrough(t *testing.T) {
	s := start(t)
	q := call(receipt, 1, "1")
	big := strings.Repeat("a\x00\xff", 1<<20)
	var compressed bytes.Buffer
	z := gzip.NewWriter(&compressed)
	io.WriteString(z, null)
	z.Close()
	for _, tc := range []struct {
		name, method, body, answer string
		code                       int
		chunk                      bool
	}{
		{"get", "GET", "", null, 200, false}, {"options", "OPTIONS", "", null, 200, false},
		{"batch", "POST", "[" + q + "," + ordinary + "]", "[ " + found + "," + null + "]", 200, false},
		{"binary", "POST", "\x00\xff\n", "\xff\x00\n", 207, false},
		{"large-body", "POST", big, null, 200, false}, {"chunked", "POST", big, big, 200, true},
		{"large-answer", "POST", q, big, 200, false}, {"chunked-query", "POST", q, null, 200, true},
		{"gzip", "POST", q, compressed.String(), 200, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			const path = "/rpc%2Ftest?b=2&a=1&a=%2B"
			s.pool.handle(func(w http.ResponseWriter, r *http.Request) {
				b, err := io.ReadAll(r.Body)
				if err != nil || string(b) != tc.body || r.Method != tc.method || r.RequestURI != path ||
					r.Host != "wallet.invalid" || r.Header.Get("X-Test") != "test" || r.Header.Get("X-Forwarded-Proto") != "https" {
					t.Error("pool received changed request")
				}
				w.Header().Add("X-Test", "first")
				w.Header().Add("X-Test", "second")
				w.Header().Set("Content-Type", "application/octet-stream")
				if tc.name == "gzip" {
					w.Header().Set("Content-Encoding", "gzip")
				}
				w.WriteHeader(tc.code)
				if tc.chunk {
					w.(http.Flusher).Flush()
				}
				io.WriteString(w, tc.answer)
			})
			req, _ := http.NewRequest(tc.method, s.url+path, strings.NewReader(tc.body))
			req.Host = "wallet.invalid"
			req.Header.Set("X-Test", "test")
			req.Header.Set("X-Forwarded-Proto", "https")
			if tc.chunk {
				req.ContentLength = -1
			}
			resp, err := s.client.Do(req)
			if err != nil {
				t.Fatal("proxy request failed")
			}
			defer resp.Body.Close()
			b, err := io.ReadAll(resp.Body)
			if err != nil || string(b) != tc.answer || resp.StatusCode != tc.code ||
				strings.Join(resp.Header.Values("X-Test"), ",") != "first,second" || resp.Header.Get("Content-Type") != "application/octet-stream" {
				t.Error("pool response changed")
			}
		})
	}
	s.calls(t, 9, 1)
}

func TestSendOnce(t *testing.T) {
	for _, tc := range []struct {
		name   string
		status int
	}{
		{"ok", 200}, {"redirect", 307}, {"bad-gateway", 502}, {"broken", 0}, {"truncated", -1},
	} {
		t.Run(tc.name, func(t *testing.T) {
			s := start(t)
			s.check(t, ordinary, null) // prime a reused connection
			s.pool.handle(func(w http.ResponseWriter, r *http.Request) {
				b, _ := io.ReadAll(r.Body)
				if string(b) != send {
					t.Error("transaction bytes changed")
				}
				if tc.status <= 0 {
					conn, _, _ := w.(http.Hijacker).Hijack()
					if tc.status < 0 {
						io.WriteString(conn, "HTTP/1.1 200 OK\r\nContent-Length: 100\r\n\r\nshort")
					}
					conn.Close()
					return
				}
				if tc.status == 307 {
					w.Header().Set("Location", "/again")
				}
				w.WriteHeader(tc.status)
				io.WriteString(w, null)
			})
			req, _ := http.NewRequest("POST", s.url, strings.NewReader(send))
			req.Header.Set("Idempotency-Key", "example")
			req.GetBody = nil
			r, err := s.client.Do(req)
			if err == nil {
				b, readErr := io.ReadAll(r.Body)
				r.Body.Close()
				if tc.status > 0 && (r.StatusCode != tc.status || readErr != nil || string(b) != null) {
					t.Error("response changed")
				}
				if tc.status <= 0 && r.StatusCode != 502 && readErr == nil {
					t.Error("broken connection looked successful")
				}
			} else if tc.status >= 0 {
				t.Error("missing response")
			}
			s.calls(t, 2, 0)
		})
	}
}

func TestSIGTERM(t *testing.T) {
	for _, blocked := range []bool{false, true} {
		name := "drain"
		if blocked {
			name = "deadline"
		}
		t.Run(name, func(t *testing.T) {
			s := start(t)
			arrived := make(chan struct{})
			release := make(chan struct{})
			s.pool.handle(func(w http.ResponseWriter, r *http.Request) {
				io.Copy(io.Discard, r.Body)
				close(arrived)
				select {
				case <-release:
					io.WriteString(w, found)
				case <-r.Context().Done():
				}
			})
			done := make(chan string, 1)
			go func() { b, _ := s.post(s.url, send); done <- b }()
			select {
			case <-arrived:
			case <-time.After(5 * time.Second):
				t.Fatal("pool did not see request")
			}
			start := time.Now()
			s.term(t)
			for _, endpoint := range []string{s.url, s.status} {
				addr := strings.Split(strings.TrimPrefix(endpoint, "http://"), "/")[0]
				for {
					conn, err := net.DialTimeout("tcp", addr, 100*time.Millisecond)
					if err != nil {
						break
					}
					conn.Close()
					if time.Since(start) > time.Second {
						t.Fatal("still accepting connections")
					}
					time.Sleep(5 * time.Millisecond)
				}
			}
			if !blocked {
				close(release)
			}
			b := <-done
			elapsed := time.Since(start)
			t.Logf("SIGTERM to caller %.3f ms", float64(elapsed)/1e6)
			if !blocked && b != found {
				t.Fatal("interrupted active request")
			}
			if blocked && (b != "" || elapsed < 9700*time.Millisecond || elapsed > 10*time.Second) {
				t.Fatal("wrong drain deadline")
			}
			s.calls(t, 1, 0)
		})
	}
}

func TestSendAfterIdle(t *testing.T) {
	closed := make(chan time.Time, 2)
	s := startWithPool(t, func(server *http.Server) {
		server.IdleTimeout = 45 * time.Second
		server.ConnState = func(_ net.Conn, state http.ConnState) {
			if state == http.StateClosed {
				closed <- time.Now()
			}
		}
	})
	s.check(t, ordinary, null)
	idle := time.Now()
	// Observe the helper retiring the connection before the pool does.
	select {
	case at := <-closed:
		elapsed := at.Sub(idle)
		t.Logf("pool connection closed after %d ms", elapsed.Milliseconds())
		if elapsed < 29*time.Second || elapsed > 35*time.Second {
			t.Errorf("unexpected idle duration %v", elapsed)
		}
	case <-time.After(40 * time.Second):
		t.Error("helper left idle connection open")
	}
	const success = `{"jsonrpc":"2.0","id":1,"result":"0x1234"}`
	s.pool.handle(func(w http.ResponseWriter, r *http.Request) {
		b, err := io.ReadAll(r.Body)
		if err != nil || string(b) != send {
			t.Error("expected unchanged send")
		}
		io.WriteString(w, success)
	})
	time.Sleep(time.Until(idle.Add(time.Minute)))
	s.check(t, send, success)
	s.calls(t, 2, 0)
}

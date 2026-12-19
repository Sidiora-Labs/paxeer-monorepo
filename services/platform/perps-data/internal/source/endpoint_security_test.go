package source_test

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-data/internal/decode"
	. "github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-data/internal/source"
)

type sourceFixtureRequest struct {
	Method string `json:"method"`
	ID     int64  `json:"id"`
}

var sourceFixtureSecrets = []string{"sentinelUser1483", "sentinelPass1483", "sentinelPath1483", "sentinelQuery1483", "sentinelFragment1483"}

type sourceFixtureCapture struct {
	mu     sync.Mutex
	buffer bytes.Buffer
}

func (c *sourceFixtureCapture) Write(p []byte) (int, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.buffer.Write(p)
}
func (c *sourceFixtureCapture) String() string {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.buffer.String()
}
func sourceFixtureURL(t *testing.T, base string) string {
	t.Helper()
	u, err := url.Parse(base)
	if err != nil {
		t.Fatal(err)
	}
	u.User = url.UserPassword(sourceFixtureSecrets[0], sourceFixtureSecrets[1])
	u.Path = "/" + sourceFixtureSecrets[2]
	u.RawQuery = "key=" + sourceFixtureSecrets[3]
	u.Fragment = sourceFixtureSecrets[4]
	return u.String()
}
func sourceFixturePrivate(t *testing.T, value string) {
	t.Helper()
	for _, secret := range sourceFixtureSecrets {
		if strings.Contains(value, secret) {
			t.Errorf("endpoint secret %q escaped into diagnostics", secret)
		}
	}
}
func sourceFixtureContains(t *testing.T, value string, want ...string) {
	t.Helper()
	for _, part := range want {
		if !strings.Contains(value, part) {
			t.Errorf("diagnostic missing %q: %s", part, value)
		}
	}
}

func TestSourceRPCURLCredentials(t *testing.T) {
	for _, format := range []string{"text", "json"} {
		t.Run(format, func(t *testing.T) {
			var capture sourceFixtureCapture
			var handler slog.Handler = slog.NewTextHandler(&capture, nil)
			if format == "json" {
				handler = slog.NewJSONHandler(&capture, nil)
			}
			var mode atomic.Int32
			var requests atomic.Int32
			node := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				requests.Add(1)
				user, pass, ok := r.BasicAuth()
				if !ok || user != sourceFixtureSecrets[0] || pass != sourceFixtureSecrets[1] || r.URL.Path != "/"+sourceFixtureSecrets[2] || r.URL.Query().Get("key") != sourceFixtureSecrets[3] {
					t.Error("transport changed the authenticated endpoint")
				}
				var request sourceFixtureRequest
				if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
					t.Error(err)
					return
				}
				switch mode.Load() {
				case 1:
					http.Error(w, strings.Join(sourceFixtureSecrets, "/"), http.StatusServiceUnavailable)
				case 2:
					_ = json.NewEncoder(w).Encode(map[string]any{"jsonrpc": "2.0", "id": request.ID, "error": map[string]any{"code": -32601, "message": strings.Join(sourceFixtureSecrets, "/")}})
				case 3:
					conn, _, err := w.(http.Hijacker).Hijack()
					if err != nil {
						t.Error(err)
						return
					}
					_ = conn.Close()
				case 4:
					_ = json.NewEncoder(w).Encode(map[string]any{"jsonrpc": "2.0", "id": request.ID, "error": map[string]any{"code": -32000, "message": "too many results " + strings.Join(sourceFixtureSecrets, "/")}})
				case 5:
					_ = json.NewEncoder(w).Encode(map[string]any{"jsonrpc": "2.0", "id": request.ID, "error": map[string]any{"code": -32000, "message": "missing trie node " + strings.Join(sourceFixtureSecrets, "/")}})
				case 6:
					_ = json.NewEncoder(w).Encode(map[string]any{"jsonrpc": "2.0", "id": request.ID, "error": map[string]any{"code": 3, "message": strings.Join(sourceFixtureSecrets, "/"), "data": "0x1234"}})
				default:
					_ = json.NewEncoder(w).Encode(map[string]any{"jsonrpc": "2.0", "id": request.ID, "result": "0x100"})
				}
			}))
			defer node.Close()
			pool, err := NewRPC(context.Background(), RPCOptions{URLs: []string{sourceFixtureURL(t, node.URL)}, Logger: slog.New(handler), HealthInterval: time.Hour})
			if err != nil {
				t.Fatal(err)
			}
			defer pool.Close()
			if head, err := pool.Head(context.Background()); err != nil || head != 256 {
				t.Fatalf("authenticated head=%d err=%v", head, err)
			}
			if head := pool.LastHead(); head != 256 {
				t.Fatalf("last observed head=%d, want 256", head)
			}
			for _, failure := range []struct {
				mode  int32
				class string
			}{{1, "http_503"}, {2, "rpc_-32601"}, {3, "transport"}} {
				mode.Store(failure.mode)
				_, err := pool.Head(context.Background())
				if err == nil {
					t.Fatal("failed endpoint returned success")
				}
				sourceFixturePrivate(t, err.Error())
				sourceFixtureContains(t, err.Error(), "endpoint 0", "eth_blockNumber", failure.class)
			}
			// The consumer receives the same safe error through the pool's real
			// HTTP transport, including failures carrying a net/url.Error.
			client := &http.Client{Transport: pool.Transport()}
			response, err := client.Post("http://pool.invalid", "application/json", strings.NewReader(`{"jsonrpc":"2.0","method":"eth_blockNumber","id":17,"params":[]}`))
			if err != nil {
				t.Fatal(err)
			}
			wire, err := io.ReadAll(response.Body)
			_ = response.Body.Close()
			if err != nil {
				t.Fatal(err)
			}
			sourceFixturePrivate(t, string(wire))
			sourceFixtureContains(t, string(wire), `"id":17`, "eth_blockNumber", "transport")
			for _, refusal := range []struct {
				mode   int32
				target error
			}{{4, ErrResponseSize}, {5, decode.ErrStatePruned}} {
				mode.Store(refusal.mode)
				before := ProbeFailures(pool, 0)
				_, err := pool.Head(context.Background())
				if !errors.Is(err, refusal.target) {
					t.Fatalf("refusal identity lost: %v", err)
				}
				sourceFixturePrivate(t, err.Error())
				if got := ProbeFailures(pool, 0); got != before {
					t.Fatal("request refusal penalized endpoint health")
				}
			}
			mode.Store(6)
			_, err = pool.Call(context.Background(), PerpsModule, []byte{0})
			var revert *decode.RevertError
			if !errors.As(err, &revert) || !bytes.Equal(revert.Data, []byte{0x12, 0x34}) {
				t.Fatalf("revert classification/data lost: %v", err)
			}
			sourceFixturePrivate(t, err.Error())
			mode.Store(0)
			if _, err := pool.Head(context.Background()); err != nil {
				t.Fatal(err)
			}
			if ProbeFailures(pool, 0) != 0 {
				t.Fatal("successful request did not restore health")
			}
			if requests.Load() < 10 {
				t.Fatalf("producer/transport path received only %d requests", requests.Load())
			}
			logged := capture.String()
			sourceFixturePrivate(t, logged)
			sourceFixtureContains(t, logged, "node request failed", "endpoint", "eth_blockNumber", "failure_class", "http_503", "rpc_-32601", "transport")
		})
	}
}

func TestSourceStartupAndHealthTransitions(t *testing.T) {
	var capture sourceFixtureCapture
	var healthy atomic.Bool
	var high atomic.Bool
	node := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !healthy.Load() {
			http.Error(w, strings.Join(sourceFixtureSecrets, "/"), http.StatusServiceUnavailable)
			return
		}
		head := "0x1"
		if high.Load() {
			head = "0x100"
		}
		_ = json.NewEncoder(w).Encode(map[string]any{"jsonrpc": "2.0", "id": 1, "result": head})
	}))
	defer node.Close()
	peer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.WriteString(w, `{"jsonrpc":"2.0","id":1,"result":"0x100"}`)
	}))
	defer peer.Close()
	pool, err := NewRPC(context.Background(), RPCOptions{URLs: []string{sourceFixtureURL(t, node.URL), sourceFixtureURL(t, peer.URL)}, Logger: slog.New(slog.NewJSONHandler(&capture, nil)), HealthInterval: time.Hour})
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	sourceFixtureContains(t, capture.String(), "node health check failed", "http_503", `"endpoint":0`, `"method":"eth_blockNumber"`)
	healthy.Store(true)
	ProbeHealthCheck(pool, context.Background())
	sourceFixtureContains(t, capture.String(), "node quarantined as stale")
	high.Store(true)
	ProbeHealthCheck(pool, context.Background())
	sourceFixtureContains(t, capture.String(), "node recovered")
	sourceFixturePrivate(t, capture.String())
	if got := ProbeRankedIndices(pool); len(got) != 2 {
		t.Fatalf("recovered pool has %d healthy endpoints", len(got))
	}
}

func TestSourceCometURLCredentials(t *testing.T) {
	var capture sourceFixtureCapture
	logger := slog.New(slog.NewTextHandler(&capture, nil))
	bad := "http://" + sourceFixtureSecrets[0] + ":" + sourceFixtureSecrets[1] + "@bad%host/" + sourceFixtureSecrets[2] + "?key=" + sourceFixtureSecrets[3]
	if client, err := NewComet([]string{bad}, time.Second); err == nil || client != nil {
		t.Fatal("malformed comet endpoint admitted")
	} else {
		logger.Error("startup failed", slog.Any("err", err))
		sourceFixturePrivate(t, err.Error())
		sourceFixtureContains(t, err.Error(), "endpoint 0", "client_init")
	}
	node := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		conn, _, err := w.(http.Hijacker).Hijack()
		if err != nil {
			t.Error(err)
			return
		}
		_ = conn.Close()
	}))
	defer node.Close()
	comet, err := NewComet([]string{sourceFixtureURL(t, node.URL)}, time.Second)
	if err != nil {
		t.Fatal(err)
	}
	for _, call := range []struct {
		method string
		run    func() error
	}{
		{"header", func() error { _, err := comet.Header(context.Background(), 1); return err }},
		{"block_results", func() error { _, err := comet.BlockResults(context.Background(), 1); return err }},
	} {
		err := call.run()
		if err == nil {
			t.Fatal("broken comet connection returned success")
		}
		logger.Error("consensus request failed", slog.Any("err", fmt.Errorf("consumer: %w", err)))
		sourceFixturePrivate(t, err.Error())
		sourceFixtureContains(t, err.Error(), "endpoint 0", call.method, "transport")
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := comet.Header(ctx, 1); !errors.Is(err, context.Canceled) {
		t.Fatalf("comet cancellation identity lost: %v", err)
	}
	sourceFixturePrivate(t, capture.String())
}

func TestSourceRPCStartupFailure(t *testing.T) {
	var capture sourceFixtureCapture
	bad := "http://" + sourceFixtureSecrets[0] + ":" + sourceFixtureSecrets[1] + "@bad%host/" + sourceFixtureSecrets[2] + "?key=" + sourceFixtureSecrets[3]
	pool, err := NewRPC(context.Background(), RPCOptions{URLs: []string{bad}, Logger: slog.New(slog.NewJSONHandler(&capture, nil)), HealthInterval: time.Hour})
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	if _, err := pool.Head(context.Background()); err == nil {
		t.Fatal("malformed RPC endpoint returned success")
	} else {
		sourceFixturePrivate(t, err.Error())
	}
	sourceFixtureContains(t, capture.String(), "node health check failed", `"endpoint":0`, "eth_blockNumber", "failure_class", "invalid_url")
	sourceFixturePrivate(t, capture.String())
}

func TestSourceFollowerRecovery(t *testing.T) {
	sourceFixtureFollowerRecovery(t)
}

func TestSourceHeadDecodeCredentials(t *testing.T) {
	var capture sourceFixtureCapture
	var malformed atomic.Bool
	var requests atomic.Int32
	node := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var request sourceFixtureRequest
		if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
			t.Error(err)
			return
		}
		requests.Add(1)
		if request.Method != "eth_blockNumber" {
			t.Errorf("state read reached node without a proven head: %s", request.Method)
		}
		result := "0x1"
		if malformed.Load() {
			result = "0x" + strings.Join(sourceFixtureSecrets, "/")
		}
		_ = json.NewEncoder(w).Encode(map[string]any{"jsonrpc": "2.0", "id": request.ID, "result": result})
	}))
	defer node.Close()
	pool, err := NewRPC(context.Background(), RPCOptions{URLs: []string{sourceFixtureURL(t, node.URL)}, Logger: slog.New(slog.NewJSONHandler(&capture, nil)), HealthInterval: time.Hour})
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	malformed.Store(true)
	for _, call := range []func() error{
		func() error { _, err := pool.Head(context.Background()); return err },
		func() error { _, err := pool.CallAt(context.Background(), PerpsModule, []byte{0}, 2); return err },
	} {
		err := call()
		if err == nil {
			t.Fatal("malformed upstream head returned success")
		}
		sourceFixturePrivate(t, err.Error())
		sourceFixtureContains(t, err.Error(), "endpoint 0", "eth_blockNumber", "request")
	}
	ProbeHealthCheck(pool, context.Background())
	if requests.Load() != 4 {
		t.Fatalf("head producer received %d requests, want 4", requests.Load())
	}
	sourceFixturePrivate(t, capture.String())
	sourceFixtureContains(t, capture.String(), "node request failed", "node health check failed", `"endpoint":0`, `"method":"eth_blockNumber"`, `"failure_class":"request"`)
}

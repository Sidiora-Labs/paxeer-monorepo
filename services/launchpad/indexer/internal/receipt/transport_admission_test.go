package receipt

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

type timingRecorder struct {
	requests int
	retries  int
	method   string
}

func (r *timingRecorder) RecordReadPart(string, time.Duration) {}
func (r *timingRecorder) RecordNodeRequest(method string, _ time.Duration) {
	r.requests++
	r.method = method
}
func (r *timingRecorder) RecordRetry()                       { r.retries++ }
func (r *timingRecorder) RecordClientSlotWait(time.Duration) {}

func TestBoundedTransportRecordsRequestMethodAndRetry(t *testing.T) {
	var calls int
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls++
		if calls == 1 {
			w.Header().Set("Retry-After", "0")
			w.WriteHeader(http.StatusTooManyRequests)
			return
		}
		_, _ = io.WriteString(w, `{"jsonrpc":"2.0","id":1,"result":"0x7d"}`)
	}))
	defer server.Close()
	ctx := context.Background()
	recorder := new(timingRecorder)
	ctx = WithReadTiming(ctx, recorder)
	transport := &boundedRPCTransport{lifetime: ctx, calls: make(chan struct{}, 1), upstream: http.DefaultTransport.(*http.Transport).Clone(), primaryLimit: newAdaptiveLimit(1), throttleBudget: time.Second}
	defer transport.upstream.CloseIdleConnections()
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, server.URL, strings.NewReader(`{"method":"eth_chainId","params":[]}`))
	if err != nil {
		t.Fatal(err)
	}
	if _, err = transport.RoundTrip(request); err != nil {
		t.Fatal(err)
	}
	if recorder.requests != 2 || recorder.retries != 1 || recorder.method != "eth_chainId" {
		t.Fatalf("timing requests=%d retries=%d method=%q", recorder.requests, recorder.retries, recorder.method)
	}
}

func TestThrottledAnswerClassifiesOnlyRateLimitErrors(t *testing.T) {
	response := func(status int) *http.Response { return &http.Response{StatusCode: status} }
	payload := func(code int, message string) []byte {
		encoded, err := json.Marshal(map[string]any{"jsonrpc": "2.0", "error": map[string]any{"code": code, "message": message}})
		if err != nil {
			t.Fatal(err)
		}
		return encoded
	}
	for _, tc := range []struct {
		name     string
		response *http.Response
		encoded  []byte
		want     bool
	}{
		{name: "json rpc server busy", response: response(http.StatusOK), encoded: payload(-32000, "eth_call rejected due to rate limit: server busy"), want: true},
		{name: "execution reverted", response: response(http.StatusOK), encoded: payload(-32000, "execution reverted"), want: false},
		{name: "reverted with these words", response: response(http.StatusOK), encoded: payload(-32000, "execution reverted: rejected due to rate limit: server busy"), want: false},
		{name: "block not found by hash", response: response(http.StatusOK), encoded: payload(-32000, "block not found by hash"), want: false},
		{name: "range too large", response: response(http.StatusOK), encoded: payload(-32005, "range too large"), want: false},
		{name: "json rpc rate limit", response: response(http.StatusOK), encoded: payload(-32005, "rate limit exceeded"), want: true},
		{name: "http 429", response: response(http.StatusTooManyRequests), encoded: []byte(`not json`), want: true},
		{name: "bare server busy", response: response(http.StatusOK), encoded: payload(-32000, "server busy"), want: false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if got := throttledAnswer(tc.response, tc.encoded); got != tc.want {
				t.Fatalf("throttledAnswer=%v, want %v", got, tc.want)
			}
		})
	}
}

func TestBusyJSONRPCRateLimitRetriesWithinScalarWindow(t *testing.T) {
	var inFlight, peak, requests atomic.Int64
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		current := inFlight.Add(1)
		defer inFlight.Add(-1)
		requests.Add(1)
		for {
			previous := peak.Load()
			if current <= previous || peak.CompareAndSwap(previous, current) {
				break
			}
		}
		time.Sleep(250 * time.Millisecond)
		w.Header().Set("Content-Type", "application/json")
		if current > 8 {
			_, _ = io.WriteString(w, `{"jsonrpc":"2.0","id":1,"error":{"code":-32000,"message":"rejected due to rate limit: server busy"}}`)
			return
		}
		_, _ = io.WriteString(w, `{"jsonrpc":"2.0","id":1,"result":"0x"}`)
	}))
	defer server.Close()
	upstream := http.DefaultTransport.(*http.Transport).Clone()
	defer upstream.CloseIdleConnections()
	ctx := context.Background()
	transport := &boundedRPCTransport{
		lifetime:       ctx,
		calls:          make(chan struct{}, 16),
		upstream:       upstream,
		primaryLimit:   newAdaptiveLimit(16),
		throttleBudget: 2 * time.Second,
	}
	const reads = 16
	var wg sync.WaitGroup
	errs := make(chan error, reads)
	started := time.Now()
	for range reads {
		wg.Go(func() {
			request, err := http.NewRequestWithContext(ctx, http.MethodPost, server.URL, bytes.NewBufferString(`{"jsonrpc":"2.0","id":1,"method":"eth_call","params":[]}`))
			if err != nil {
				errs <- err
				return
			}
			response, err := transport.RoundTrip(request)
			if err == nil {
				defer response.Body.Close()
				var body struct {
					Result string `json:"result"`
				}
				err = json.NewDecoder(response.Body).Decode(&body)
				if err == nil && body.Result != "0x" {
					err = errors.New("missing successful eth_call result")
				}
			}
			errs <- err
		})
	}
	wg.Wait()
	close(errs)
	for err := range errs {
		if err != nil {
			t.Fatal(err)
		}
	}
	if elapsed := time.Since(started); elapsed >= scalarReadWindow {
		t.Fatalf("busy node reads took %s, want under %s", elapsed, scalarReadWindow)
	}
	if peak.Load() <= 8 || requests.Load() <= reads {
		t.Fatalf("test did not exercise throttling: peak=%d requests=%d", peak.Load(), requests.Load())
	}
}

func TestBoundedTransportRejectsInterruptedAndStreamingResponses(t *testing.T) {
	for _, mode := range []string{"stream exceeds bound", "interrupted body", "connection unavailable"} {
		t.Run(mode, func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if mode == "interrupted body" {
					w.Header().Set("Content-Length", "100")
					_, _ = io.WriteString(w, "{")
					return
				}
				w.WriteHeader(http.StatusOK)
				w.(http.Flusher).Flush()
				_, _ = io.WriteString(w, strings.Repeat("x", rpcScalarResponseBytes+1))
			}))
			defer server.Close()
			if mode == "connection unavailable" {
				server.Close()
			}
			client, closeClient, err := NewBoundedRPCClient(context.Background(), server.URL, "")
			if err != nil {
				t.Fatal(err)
			}
			defer closeClient()
			if _, err = client.ChainID(context.Background()); err == nil {
				t.Fatal("incomplete or unbounded response admitted")
			}
		})
	}
}

func TestArchiveTransportPreservesCancellationAndRequestErrors(t *testing.T) {
	ctx := context.Background()
	upstream := http.DefaultTransport.(*http.Transport).Clone()
	defer upstream.CloseIdleConnections()
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusServiceUnavailable) }))
	defer server.Close()
	archiveURL, err := url.Parse(server.URL)
	if err != nil {
		t.Fatal(err)
	}
	transport := &boundedRPCTransport{lifetime: ctx, calls: make(chan struct{}, 1), upstream: upstream, historical: archiveURL}
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, server.URL, strings.NewReader(`{"method":"eth_chainId","params":[]}`))
	if err != nil {
		t.Fatal(err)
	}
	canceled, cancel := context.WithCancel(ctx)
	cancel()
	if _, _, err = transport.archiveExchange(canceled, request, 1024); !errors.Is(err, context.Canceled) {
		t.Fatalf("cancelled archive: %v", err)
	}
	sentinel := errors.New("request body unavailable")
	broken := request.Clone(ctx)
	broken.GetBody = func() (io.ReadCloser, error) { return nil, sentinel }
	if _, _, err = transport.archiveExchange(ctx, broken, 1024); !errors.Is(err, sentinel) {
		t.Fatalf("archive body error: %v", err)
	}
	if _, err = transport.RoundTrip(broken); !errors.Is(err, sentinel) {
		t.Fatalf("primary body error: %v", err)
	}
	window, stop := context.WithTimeout(ctx, 50*time.Millisecond)
	defer stop()
	response, _, err := transport.archiveExchange(window, request, 1024)
	if err != nil || response == nil || response.StatusCode != http.StatusServiceUnavailable {
		t.Fatalf("bounded overload response %+v: %v", response, err)
	}
	if len(transport.calls) != 0 {
		t.Fatal("archive call permit retained")
	}
	transport.lifetime = canceled
	if _, err = transport.RoundTrip(request); !errors.Is(err, context.Canceled) {
		t.Fatalf("closed lifetime: %v", err)
	}
	transport.lifetime = ctx
	transport.calls <- struct{}{}
	if _, err = transport.RoundTrip(request.Clone(canceled)); !errors.Is(err, context.Canceled) {
		t.Fatalf("cancelled primary: %v", err)
	}
	<-transport.calls
	plain, err := http.NewRequestWithContext(ctx, http.MethodGet, server.URL, nil)
	if err != nil {
		t.Fatal(err)
	}
	if _, _, err = transport.exchangeVia(canceled, nil, plain, 1024); !errors.Is(err, context.Canceled) {
		t.Fatalf("cancelled response observation: %v", err)
	}
}

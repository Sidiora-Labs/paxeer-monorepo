package app

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/core/indexer/internal/source"
	"github.com/jackc/pgx/v5/pgxpool"
)

type runtimeHeadMarkMode string

const (
	runtimeHeadMarkBehind        runtimeHeadMarkMode = "behind"
	runtimeHeadMarkRPC           runtimeHeadMarkMode = "rpc"
	runtimeHeadMarkTimeout       runtimeHeadMarkMode = "timeout"
	runtimeHeadMarkContradiction runtimeHeadMarkMode = "contradiction"
)

type runtimeHeadMarkProxy struct {
	mode            runtimeHeadMarkMode
	active          atomic.Bool
	latestHead      atomic.Uint64
	emptyCheckpoint atomic.Bool
	checkpoints     atomic.Int64
	latestReads     atomic.Int64
}

func newRuntimeHeadMarkCase(t *testing.T, mode runtimeHeadMarkMode) (*canonicalSourceReadiness, *canonicalRuntimeHead, *runtimeHeadMarkProxy, uint64) {
	t.Helper()
	r, _ := canonicalSourceReadinessCase(t)
	var endpoint string
	for _, value := range r.doc.Committed.Endpoints {
		endpoint = value
		break
	}
	target, err := url.Parse(endpoint)
	if err != nil {
		t.Fatal(err)
	}
	proxyState := &runtimeHeadMarkProxy{mode: mode}
	proxy := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		body, err := io.ReadAll(req.Body)
		if err != nil {
			t.Error(err)
			return
		}
		var call struct {
			ID     json.RawMessage   `json:"id"`
			Method string            `json:"method"`
			Params []json.RawMessage `json:"params"`
		}
		if err := json.Unmarshal(body, &call); err != nil {
			t.Error(err)
			return
		}
		latest := call.Method == "eth_getBlockByNumber" && len(call.Params) == 2 && string(call.Params[0]) == `"latest"` && string(call.Params[1]) == "true"
		if proxyState.active.Load() && call.Method == "eth_getBlockByNumber" && len(call.Params) == 2 && string(call.Params[0]) == fmt.Sprintf(`"0x%x"`, r.doc.InitialCheckpointHeight) {
			proxyState.checkpoints.Add(1)
			if proxyState.emptyCheckpoint.Load() {
				_ = json.NewEncoder(w).Encode(map[string]any{"jsonrpc": "2.0", "id": call.ID, "result": nil})
				return
			}
		}
		if latest && proxyState.active.Load() {
			proxyState.latestReads.Add(1)
			switch proxyState.mode {
			case runtimeHeadMarkRPC:
				http.Error(w, "rpc unavailable", http.StatusBadGateway)
				return
			case runtimeHeadMarkTimeout:
				<-req.Context().Done()
				return
			case runtimeHeadMarkBehind:
				height := proxyState.latestHead.Load()
				call.Params[0] = json.RawMessage(fmt.Sprintf(`"0x%x"`, height))
				body, err = json.Marshal(call)
				if err != nil {
					t.Error(err)
					return
				}
			}
		}
		forward, err := http.NewRequestWithContext(req.Context(), req.Method, target.String(), bytes.NewReader(body))
		if err != nil {
			t.Error(err)
			return
		}
		for key, values := range req.Header {
			for _, value := range values {
				forward.Header.Add(key, value)
			}
		}
		response, err := http.DefaultClient.Do(forward)
		if err != nil {
			return
		}
		defer response.Body.Close()
		responseBody, err := io.ReadAll(response.Body)
		if err != nil {
			t.Error(err)
			return
		}
		if latest && proxyState.active.Load() && proxyState.mode == runtimeHeadMarkContradiction {
			var envelope map[string]json.RawMessage
			var block map[string]any
			if json.Unmarshal(responseBody, &envelope) == nil && json.Unmarshal(envelope["result"], &block) == nil {
				block["hash"] = "0x" + strings.Repeat("c", 64)
				if result, marshalErr := json.Marshal(block); marshalErr == nil {
					envelope["result"] = result
					if changed, marshalErr := json.Marshal(envelope); marshalErr == nil {
						responseBody = changed
					}
				}
			}
		}
		for key, values := range response.Header {
			if key == "Content-Length" {
				continue
			}
			for _, value := range values {
				w.Header().Add(key, value)
			}
		}
		w.WriteHeader(response.StatusCode)
		_, _ = w.Write(responseBody)
	}))
	t.Cleanup(proxy.Close)

	options := r.doc.Committed
	if mode == runtimeHeadMarkTimeout {
		options.LiveDeadline = 750 * time.Millisecond
	}
	options.Endpoints = make(map[string]string, len(r.doc.Committed.Endpoints))
	for id := range r.doc.Committed.Endpoints {
		options.Endpoints[id] = proxy.URL
	}
	provider, err := source.NewCommittedSource(context.Background(), options)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = provider.Close() })
	r.provider = provider
	ctx := context.Background()
	durable := uint64(r.doc.InitialCheckpointHeight)
	proxyState.latestHead.Store(durable)
	if err := verifyCanonicalRuntimeCheckpoint(ctx, r.pool, provider, r.stream, r.doc.InitialCheckpointHeight, r.doc); err != nil {
		t.Fatal(err)
	}
	head := &canonicalRuntimeHead{source: provider, store: r.store, stream: r.stream, height: new(atomic.Uint64)}
	if _, err := head.Head(ctx); err != nil {
		t.Fatal(err)
	}
	proxyState.active.Store(true)
	return r, head, proxyState, durable
}

func runtimeHeadMarkIntegrity(t *testing.T, pool *pgxpool.Pool, stream string) string {
	t.Helper()
	var integrity string
	if err := pool.QueryRow(context.Background(), `SELECT integrity FROM indexer.indexer_committed_heads WHERE stream_id=$1 ORDER BY height DESC LIMIT 1`, stream).Scan(&integrity); err != nil {
		t.Fatal(err)
	}
	return integrity
}

func TestCanonicalRuntimeHeadDoesNotQuarantineLateOrUnavailableSource(t *testing.T) {
	for _, mode := range []runtimeHeadMarkMode{runtimeHeadMarkBehind, runtimeHeadMarkRPC, runtimeHeadMarkTimeout} {
		t.Run(string(mode), func(t *testing.T) {
			r, head, proxy, durable := newRuntimeHeadMarkCase(t, mode)
			if mode == runtimeHeadMarkBehind {
				proxy.latestHead.Store(durable - 1)
			}
			_, err := head.Head(context.Background())
			if err == nil {
				t.Fatal("unavailable source admitted")
			}
			if mode == runtimeHeadMarkBehind {
				var failure *source.SourceError
				if !errors.As(err, &failure) || failure.Kind != source.BehindError || !strings.Contains(err.Error(), fmt.Sprintf("%d", durable-1)) || !strings.Contains(err.Error(), fmt.Sprintf("%d", durable)) {
					t.Fatalf("behind error: %v", err)
				}
			}
			if got := runtimeHeadMarkIntegrity(t, r.pool, r.stream); got != "healthy" {
				t.Fatalf("head integrity after %s: %s", mode, got)
			}
		})
	}
}

func TestCanonicalRuntimeHeadQuarantinesContradictorySource(t *testing.T) {
	r, head, _, _ := newRuntimeHeadMarkCase(t, runtimeHeadMarkContradiction)
	_, err := head.Head(context.Background())
	if err == nil {
		t.Fatal("contradictory source admitted")
	}
	if got := runtimeHeadMarkIntegrity(t, r.pool, r.stream); got != "quarantined" {
		t.Fatalf("head integrity after contradiction: %s (%v)", got, err)
	}
}

func TestStartupCatchUpLimitPreservesHealthyHead(t *testing.T) {
	r, head, proxy, durable := newRuntimeHeadMarkCase(t, runtimeHeadMarkBehind)
	proxy.latestHead.Store(durable - 1)
	for _, tc := range []struct {
		name  string
		empty bool
		want  source.ErrorKind
	}{
		{"empty checkpoint", true, source.IncompleteError},
		{"late latest after valid checkpoint", false, source.BehindError},
	} {
		t.Run(tc.name, func(t *testing.T) {
			proxy.emptyCheckpoint.Store(tc.empty)
			proxy.latestReads.Store(0)
			const limit = 1200 * time.Millisecond
			start := time.Now()
			err := startCanonicalHead(context.Background(), r.pool, head, r.doc.InitialCheckpointHeight, r.doc, 20*time.Millisecond, limit)
			elapsed := time.Since(start)
			var failure *source.SourceError
			if !errors.As(err, &failure) || failure.Kind != tc.want || elapsed < limit || proxy.latestReads.Load() < 2 {
				t.Fatalf("elapsed=%s latest=%d err=%v", elapsed, proxy.latestReads.Load(), err)
			}
			got := runtimeHeadMarkIntegrity(t, r.pool, r.stream)
			t.Logf("elapsed=%dms latest=%d integrity=%s err=%v", elapsed.Milliseconds(), proxy.latestReads.Load(), got, err)
			if got != "healthy" {
				t.Fatal("late node marked head")
			}
		})
	}
}

func TestStartupRejectsMissingCurrentBlockAndWrongHashImmediately(t *testing.T) {
	r, head, proxy, _ := newRuntimeHeadMarkCase(t, runtimeHeadMarkBehind)
	check := func() error {
		proxy.checkpoints.Store(0)
		proxy.latestReads.Store(0)
		return startCanonicalHead(context.Background(), r.pool, head, r.doc.InitialCheckpointHeight, r.doc, time.Millisecond, time.Second)
	}
	proxy.emptyCheckpoint.Store(true)
	var failure *source.SourceError
	if err := check(); !errors.As(err, &failure) || failure.Kind != source.IncompleteError || proxy.checkpoints.Load() != 1 || proxy.latestReads.Load() != 1 {
		t.Fatalf("empty block at current height: checkpoints=%d latest=%d err=%v", proxy.checkpoints.Load(), proxy.latestReads.Load(), err)
	}
	proxy.emptyCheckpoint.Store(false)
	r.doc.InitialCheckpointHash = "0x" + strings.Repeat("c", 64)
	if err := check(); !errors.Is(err, errCanonicalCheckpointMismatch) || proxy.checkpoints.Load() != 1 || proxy.latestReads.Load() != 0 {
		t.Fatalf("wrong hash: checkpoints=%d latest=%d err=%v", proxy.checkpoints.Load(), proxy.latestReads.Load(), err)
	}
}

func TestCanonicalRuntimeHeadMarksIdentityFailure(t *testing.T) {
	r, head, _, _ := newRuntimeHeadMarkCase(t, runtimeHeadMarkContradiction)
	// A conflict excludes the sole endpoint. The next observation sees an
	// empty admitted pool, which is an identity failure.
	if _, err := head.source.ObserveHead(context.Background(), head.height.Load()); !source.IsHeadContradiction(err) {
		t.Fatalf("expected conflict: %v", err)
	}
	_, err := head.Head(context.Background())
	var failure *source.SourceError
	if !errors.As(err, &failure) || failure.Kind != source.IdentityError || runtimeHeadMarkIntegrity(t, r.pool, r.stream) != "quarantined" {
		t.Fatalf("identity failure did not quarantine: %v", err)
	}
}

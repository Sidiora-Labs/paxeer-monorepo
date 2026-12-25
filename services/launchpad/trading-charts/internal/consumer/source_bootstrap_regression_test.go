package consumer

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/http/httputil"
	"net/url"
	"sync/atomic"
	"testing"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/shared/accounting"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/delivery"
	"github.com/ethereum/go-ethereum/ethclient"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

func TestNodeChainChecksRetriesTransientChainIDFailure(t *testing.T) {
	var calls atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var request struct {
			ID     int    `json:"id"`
			Method string `json:"method"`
		}
		if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		if request.Method != "eth_chainId" {
			http.Error(w, "unexpected method", http.StatusBadRequest)
			return
		}
		if calls.Add(1) == 1 {
			http.Error(w, "temporary node failure", http.StatusServiceUnavailable)
			return
		}
		_ = json.NewEncoder(w).Encode(map[string]any{"jsonrpc": "2.0", "id": request.ID, "result": "0x7d"})
	}))
	defer server.Close()

	rpc, err := ethclient.Dial(server.URL)
	if err != nil {
		t.Fatal(err)
	}
	defer rpc.Close()
	checks := &nodeChainChecks{}
	if err := checks.check(context.Background(), 0, rpc); err == nil {
		t.Fatal("first transport failure unexpectedly succeeded")
	}
	if err := checks.check(context.Background(), 0, rpc); err != nil {
		t.Fatalf("second chain check: %v", err)
	}
	if got := calls.Load(); got != 2 {
		t.Fatalf("chain ID calls = %d, want 2", got)
	}
	if err := checks.check(context.Background(), 0, rpc); err != nil {
		t.Fatalf("cached successful chain check: %v", err)
	}
	if got := calls.Load(); got != 2 {
		t.Fatalf("cached chain ID calls = %d, want 2", got)
	}
}

func delayedTimingRPC(t *testing.T, chain localChartChain, delay time.Duration, delayMethod string, healthy *atomic.Bool) (*ethclient.Client, func()) {
	t.Helper()
	target, err := url.Parse(chain.url)
	if err != nil {
		t.Fatal(err)
	}
	proxy := httputil.NewSingleHostReverseProxy(target)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, err := io.ReadAll(r.Body)
		if err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		r.Body = io.NopCloser(bytes.NewReader(body))
		var request struct {
			Method string `json:"method"`
		}
		_ = json.Unmarshal(body, &request)
		if (delayMethod == "" || request.Method == delayMethod) && (healthy == nil || !healthy.Load()) {
			timer := time.NewTimer(delay)
			select {
			case <-timer.C:
			case <-r.Context().Done():
				timer.Stop()
				return
			}
		}
		proxy.ServeHTTP(w, r)
	}))
	rpc, err := ethclient.Dial(server.URL)
	if err != nil {
		server.Close()
		t.Fatal(err)
	}
	return rpc, func() { rpc.Close(); server.Close() }
}

func insertWarmupPool(t *testing.T, ctx context.Context, pool *pgxpool.Pool, fill accounting.FillV1, chain localChartChain, schema string) {
	t.Helper()
	height := chain.swaps[0].BlockNumber.Int64()
	q := pgx.Identifier{schema}.Sanitize()
	if _, err := pool.Exec(ctx, fmt.Sprintf(`INSERT INTO %s.chart_series_clock(chain_id,pool,revision,watermark_height,watermark_timestamp,has_gaps) VALUES('125',$1,1,$2,$3,false)`, q), fill.PoolAddress, height, chain.headers[height].Time); err != nil {
		t.Fatal(err)
	}
}

func TestSourceWarmupCancellationReturnsPromptly(t *testing.T) {
	ctx, pool, chain, fills, config := newTimingFixture(t)
	defer pool.Close()
	insertWarmupPool(t, ctx, pool, fills[0], chain, config.Exact.Schema)
	rpc, closeRPC := delayedTimingRPC(t, chain, 2500*time.Millisecond, "", nil)
	defer closeRPC()
	config.RPC = rpc
	c, err := NewSourceVerifiedAccountingConsumer(config)
	if err != nil {
		t.Fatal(err)
	}
	warmCtx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() {
		c.warmup.run(warmCtx)
		close(done)
	}()
	time.Sleep(300 * time.Millisecond)
	cancel()
	select {
	case <-done:
	case <-time.After(time.Second):
		t.Fatal("warmup did not stop within one second of cancellation")
	}
}

func TestSourceWarmupCancellationLeaseTakesOverProof(t *testing.T) {
	ctx, pool, chain, fills, config := newTimingFixture(t)
	defer pool.Close()
	insertWarmupPool(t, ctx, pool, fills[0], chain, config.Exact.Schema)
	rpc, closeRPC := delayedTimingRPC(t, chain, 200*time.Millisecond, "", nil)
	defer closeRPC()
	config.RPC = rpc
	c, err := NewSourceVerifiedAccountingConsumer(config)
	if err != nil {
		t.Fatal(err)
	}
	warmCtx, cancel := context.WithCancel(context.Background())
	warmDone := make(chan struct{})
	go func() {
		c.warmup.run(warmCtx)
		close(warmDone)
	}()
	time.Sleep(50 * time.Millisecond)
	leaseDone := make(chan error, 1)
	go func() {
		leaseCtx, stop := context.WithTimeout(context.Background(), 8*time.Second)
		defer stop()
		_, leaseErr := c.config.Lease(leaseCtx, fills[0])
		leaseDone <- leaseErr
	}()
	time.Sleep(300 * time.Millisecond)
	cancel()
	select {
	case err = <-leaseDone:
		if err != nil {
			t.Fatalf("lease after canceled warmup: %v", err)
		}
	case <-time.After(8 * time.Second):
		t.Fatal("lease did not take over proof")
	}
	<-warmDone
}

func TestSourceProofDeadlineIsUnavailableAndRetrySucceeds(t *testing.T) {
	ctx, pool, chain, fills, config := newTimingFixture(t)
	defer pool.Close()
	healthy := &atomic.Bool{}
	rpc, closeRPC := delayedTimingRPC(t, chain, 4*time.Second, "eth_getBlockByNumber", healthy)
	defer closeRPC()
	config.RPC = rpc
	config.ProofTimeout = 3 * time.Second
	c, err := NewSourceVerifiedAccountingConsumer(config)
	if err != nil {
		t.Fatal(err)
	}
	leaseCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	if _, err = c.config.Lease(leaseCtx, fills[0]); !errors.Is(err, ErrAccountingSourceUnavailable) || !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("unavailable lease error = %v", err)
	}
	healthy.Store(true)
	if _, err = c.config.Lease(ctx, fills[0]); err != nil {
		t.Fatalf("healthy retry: %v", err)
	}
}

func TestSourceLeaseHeldByOtherOwnerPreservesLeaseError(t *testing.T) {
	ctx, pool, chain, fills, config := newTimingFixture(t)
	defer pool.Close()
	config.RPC = chain.rpc
	if _, err := pool.Exec(ctx, `INSERT INTO candles.delivery_partition_leases(consumer_id,projection_generation,partition_kind,partition_key,owner,epoch,expires_at) VALUES('charts','local','market',$1,'other-owner',1,clock_timestamp()+interval '1 hour')`, "125:"+fills[0].PoolAddress); err != nil {
		t.Fatal(err)
	}
	c, err := NewSourceVerifiedAccountingConsumer(config)
	if err != nil {
		t.Fatal(err)
	}
	_, err = c.config.Lease(ctx, fills[0])
	if !errors.Is(err, delivery.ErrLease) {
		t.Fatalf("held lease error = %v", err)
	}
	if errors.Is(err, ErrAccountingSourceUnavailable) {
		t.Fatalf("held lease was relabeled unavailable: %v", err)
	}
}

func TestNodeChainChecksCachesWrongChainAuthority(t *testing.T) {
	var calls atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var request struct {
			ID int `json:"id"`
		}
		_ = json.NewDecoder(r.Body).Decode(&request)
		calls.Add(1)
		_ = json.NewEncoder(w).Encode(map[string]any{"jsonrpc": "2.0", "id": request.ID, "result": "0x1"})
	}))
	defer server.Close()
	rpc, err := ethclient.Dial(server.URL)
	if err != nil {
		t.Fatal(err)
	}
	defer rpc.Close()
	checks := &nodeChainChecks{}
	first := checks.check(context.Background(), 0, rpc)
	if !errors.Is(first, ErrAccountingAuthority) {
		t.Fatalf("wrong-chain error = %v", first)
	}
	second := checks.check(context.Background(), 0, rpc)
	if !errors.Is(second, ErrAccountingAuthority) {
		t.Fatalf("cached wrong-chain error = %v", second)
	}
	if got := calls.Load(); got != 1 {
		t.Fatalf("wrong-chain calls = %d, want 1", got)
	}
}

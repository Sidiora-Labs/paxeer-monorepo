package l16

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/shared/delivery"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type coverageTraceMeta struct {
	start, watermark int64
}

type coverageTraceCall struct {
	sql  string
	args []any
	meta coverageTraceMeta
	at   time.Time
	err  error
}

type coverageLoadTracer struct {
	mu    sync.Mutex
	calls []*coverageTraceCall
}

type coverageTraceKey struct{}

func (t *coverageLoadTracer) TraceQueryStart(ctx context.Context, _ *pgx.Conn, data pgx.TraceQueryStartData) context.Context {
	call := &coverageTraceCall{sql: data.SQL, args: append([]any(nil), data.Args...), at: time.Now()}
	if meta, ok := ctx.Value(coverageTraceKey{}).(coverageTraceMeta); ok {
		call.meta = meta
	}
	t.mu.Lock()
	t.calls = append(t.calls, call)
	t.mu.Unlock()
	return context.WithValue(ctx, callContextKey{}, call)
}

type callContextKey struct{}

func (t *coverageLoadTracer) TraceQueryEnd(ctx context.Context, _ *pgx.Conn, data pgx.TraceQueryEndData) {
	call, ok := ctx.Value(callContextKey{}).(*coverageTraceCall)
	if !ok {
		return
	}
	t.mu.Lock()
	call.err = data.Err
	t.mu.Unlock()
}

func (t *coverageLoadTracer) snapshot() []*coverageTraceCall {
	t.mu.Lock()
	defer t.mu.Unlock()
	result := make([]*coverageTraceCall, len(t.calls))
	copy(result, t.calls)
	return result
}

func (t *coverageLoadTracer) reset() {
	t.mu.Lock()
	t.calls = nil
	t.mu.Unlock()
}

func isCoverageCount(sql string) bool {
	return strings.Contains(strings.ToLower(sql), "select count(*) from indexer.indexer_block_completeness_v1")
}

func isSelect(sql string) bool {
	return strings.HasPrefix(strings.ToLower(strings.TrimSpace(sql)), "select")
}

func tracedPool(t *testing.T, source *pgxpool.Pool, tracer *coverageLoadTracer, maxConns int32) *pgxpool.Pool {
	t.Helper()
	cfg := source.Config()
	cfg.ConnConfig.Tracer = tracer
	cfg.MaxConns = maxConns
	p, err := pgxpool.NewWithConfig(context.Background(), cfg)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(p.Close)
	return p
}

func completeCoverageWindowLoad(t *testing.T, f *coverageFixture) {
	t.Helper()
	f.a.coverageWindow.step = 2000
	if err := f.a.coverageWindowStep(f.ctx); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 20 && !f.a.coverageWindow.complete(); i++ {
		if err := f.a.coverageWindowStepDown(f.ctx); err != nil {
			t.Fatal(err)
		}
	}
	if !f.a.coverageWindow.complete() {
		t.Fatalf("coverage window did not become complete: %+v", f.a.coverageWindow)
	}
}

func addCoverageBlock(ctx context.Context, admin *pgxpool.Pool, height int64, fence int64) error {
	tx, err := admin.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	if _, err = tx.Exec(ctx, `SET LOCAL session_replication_role=replica`); err != nil {
		return err
	}
	rawCount := int64(0)
	if height%10 == 0 {
		rawCount = 1
	}
	if _, err = tx.Exec(ctx, `INSERT INTO indexer.indexer_block_completeness(chain_id,stream_id,height,block_hash,raw_count,fetch_complete,required_decode_complete) VALUES(125,'canonical',$1,'0x'||lpad(to_hex($1::bigint),64,'0'),$2,true,true) ON CONFLICT DO NOTHING`, height, rawCount); err != nil {
		return err
	}
	if rawCount == 1 {
		if _, err = tx.Exec(ctx, `INSERT INTO indexer.indexer_raw_logs(chain_id,transaction_hash,log_index,height,transaction_index,block_hash,emitter,topics,data) VALUES(125,'0x'||lpad(to_hex($1::bigint),64,'0'),0,$1,0,'0x'||lpad(to_hex($1::bigint),64,'0'),'0x'||repeat('6',40),'[]','\\x'::bytea) ON CONFLICT DO NOTHING`, height); err != nil {
			return err
		}
	}
	if _, err = tx.Exec(ctx, `UPDATE indexer.indexer_ingest_watermarks SET raw_complete_height=$1,typed_complete_height=$1 WHERE chain_id=125 AND stream_id='canonical'`, height); err != nil {
		return err
	}
	if fence > 1 {
		if _, err = tx.Exec(ctx, `UPDATE indexer.indexer_ingest_leases SET fence_token=$1 WHERE chain_id=125 AND stream_id='canonical'`, fence); err != nil {
			return err
		}
	}
	return tx.Commit(ctx)
}

func TestCoverageWindowConcurrent(t *testing.T) {
	parallelDatabaseTest(t)
	f := newCoverageFixture(t, 20_000)
	completeCoverageWindowLoad(t, &f)

	tracer := new(coverageLoadTracer)
	callers := tracedPool(t, f.runtime, tracer, 50)
	tracedAuthority := *f.a
	// Keep the background worker off the 50-connection caller pool so lease
	// replacement is observed promptly under load.
	tracedAuthority.pool = f.runtime

	windowCtx, cancelWindow := context.WithCancel(f.ctx)
	windowDone := make(chan struct{})
	go func() {
		defer close(windowDone)
		tracedAuthority.RunCoverageWindow(windowCtx, slog.Default())
	}()

	loadCtx, cancelLoad := context.WithCancel(f.ctx)
	defer cancelLoad()
	stopWorkers := make(chan struct{})
	var firstComplete atomic.Int64
	var tokenChanged atomic.Int64
	var workers sync.WaitGroup
	for worker := 0; worker < 50; worker++ {
		workers.Add(1)
		go func(worker int) {
			defer workers.Done()
			for iteration := int64(0); ; iteration++ {
				select {
				case <-stopWorkers:
					return
				default:
				}
				tx, err := callers.BeginTx(loadCtx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead})
				if err != nil {
					if loadCtx.Err() != nil {
						return
					}
					t.Errorf("caller %d begin: %v", worker, err)
					return
				}
				var watermark int64
				if err = tx.QueryRow(loadCtx, `SELECT LEAST(raw_complete_height,typed_complete_height) FROM indexer.indexer_ingest_watermarks_v1 WHERE chain_id=125 AND stream_id='canonical'`).Scan(&watermark); err != nil {
					_ = tx.Rollback(loadCtx)
					if loadCtx.Err() != nil {
						return
					}
					t.Errorf("caller %d watermark: %v", worker, err)
					return
				}
				start := int64(1000) + ((int64(worker)*353 + iteration*97) % 18_000)
				if start > watermark-7 {
					start = watermark - 7
				}
				if firstComplete.Load() == 0 && tracedAuthority.coverageWindow.complete() {
					firstComplete.CompareAndSwap(0, time.Now().UnixNano())
				}
				metaCtx := context.WithValue(loadCtx, coverageTraceKey{}, coverageTraceMeta{start: start, watermark: watermark})
				_, err = tracedAuthority.coverage(metaCtx, tx, start, watermark, watermark-7)
				if rollbackErr := tx.Rollback(loadCtx); err == nil {
					err = rollbackErr
				}
				if err != nil && loadCtx.Err() == nil {
					t.Errorf("caller %d coverage: %v", worker, err)
					return
				}
			}
		}(worker)
	}

	writerCtx, cancelWriter := context.WithCancel(f.ctx)
	defer cancelWriter()
	writerStarted := time.Now()
	writerDone := make(chan struct{})
	go func() {
		defer close(writerDone)
		ticker := time.NewTicker(400 * time.Millisecond)
		defer ticker.Stop()
		height := int64(20_000)
		for {
			select {
			case <-writerCtx.Done():
				return
			case <-ticker.C:
				height++
				fence := int64(1)
				if time.Since(writerStarted) >= 10*time.Second {
					fence = 2
					if tokenChanged.CompareAndSwap(0, time.Now().UnixNano()) {
						fence = 2
					}
				}
				if err := addCoverageBlock(writerCtx, f.admin, height, fence); err != nil && writerCtx.Err() == nil {
					t.Errorf("writer: %v", err)
					return
				}
			}
		}
	}()

	time.Sleep(20 * time.Second)
	close(stopWorkers)
	workers.Wait()
	cancelLoad()
	cancelWriter()
	<-writerDone
	cancelAt := time.Now()
	cancelWindow()
	<-windowDone
	if elapsed := time.Since(cancelAt); elapsed > time.Second {
		t.Fatalf("RunCoverageWindow ended after %s", elapsed)
	}

	calls := tracer.snapshot()
	countCalls, fullCalls, bad := 0, 0, 0
	fullSamples := 0
	first := time.Unix(0, firstComplete.Load())
	changed := time.Unix(0, tokenChanged.Load())
	for _, call := range calls {
		if !isCoverageCount(call.sql) {
			continue
		}
		if call.meta.watermark == 0 {
			continue
		}
		countCalls++
		if call.err != nil && !errors.Is(call.err, context.Canceled) {
			t.Errorf("count query failed: %v", call.err)
		}
		if len(call.args) < 3 {
			t.Errorf("count query has %d args", len(call.args))
			continue
		}
		lower, ok := call.args[1].(int64)
		if !ok {
			t.Errorf("count lower bound has type %T", call.args[1])
			continue
		}
		if lower > call.meta.watermark+1 {
			t.Logf("lower bound violation lower=%d watermark=%d start=%d sql=%s", lower, call.meta.watermark, call.meta.start, call.sql)
			bad++
		}
		if call.meta.start < call.meta.watermark-100 && lower == call.meta.start {
			// Lease replacement invalidates the old window. Measure the stable
			// window phase and leave the five-second replacement/rebuild phase out.
			if call.at.After(first) && (changed.IsZero() || call.at.Before(changed)) {
				fullCalls++
				if fullSamples < 3 {
					t.Logf("full sample start=%d watermark=%d lower=%d at=%s first=%s changed=%s", call.meta.start, call.meta.watermark, lower, call.at.Format(time.RFC3339Nano), first.Format(time.RFC3339Nano), changed.Format(time.RFC3339Nano))
					fullSamples++
				}
			}
		}
	}
	if countCalls == 0 {
		t.Fatal("no coverage count calls were traced")
	}
	if bad != 0 {
		t.Fatalf("%d count calls used a lower bound above their transaction watermark", bad)
	}
	if fullCalls*100 > countCalls {
		t.Fatalf("full count rate %d/%d exceeds 1%%", fullCalls, countCalls)
	}
	fmt.Printf("coverage concurrent count_calls=%d full_calls=%d lower_bound_violations=%d first_complete=%s token_changed=%s\n", countCalls, fullCalls, bad, first.Format(time.RFC3339Nano), changed.Format(time.RFC3339Nano))
}

func TestCoverageWindowStatementCount(t *testing.T) {
	parallelDatabaseTest(t)
	for _, tc := range []struct {
		name string
		bad  bool
	}{
		{name: "complete", bad: false},
		{name: "downward_gap", bad: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := newCoverageFixture(t, 20_000)
			tracer := new(coverageLoadTracer)
			pool := tracedPool(t, f.runtime, tracer, 4)
			a := *f.a
			a.pool = pool
			a.coverageWindow.step = 2000
			if tc.bad {
				if err := a.coverageWindowStep(f.ctx); err != nil {
					t.Fatal(err)
				}
				low, high, owner, epoch := a.coverageWindow.snapshot()
				tx, err := f.admin.Begin(f.ctx)
				if err != nil {
					t.Fatal(err)
				}
				if _, err = tx.Exec(f.ctx, `SET LOCAL session_replication_role=replica`); err != nil {
					_ = tx.Rollback(f.ctx)
					t.Fatal(err)
				}
				if _, err = tx.Exec(f.ctx, `UPDATE indexer.indexer_block_completeness SET raw_count=99 WHERE chain_id=125 AND stream_id='canonical' AND height=$1`, low-1); err != nil {
					_ = tx.Rollback(f.ctx)
					t.Fatal(err)
				}
				if err = tx.Commit(f.ctx); err != nil {
					t.Fatal(err)
				}
				a.coverageWindow.set(low, high, owner, epoch)
				a.coverageWindow.setLowest(high)
				if err := a.coverageWindowStepDown(f.ctx); !errors.Is(err, delivery.ErrGap) {
					t.Fatalf("downward step error = %v, want %v", err, delivery.ErrGap)
				}
			} else {
				completeCoverageWindowLoad(t, &coverageFixture{ctx: f.ctx, admin: f.admin, runtime: pool, a: &a, tip: f.tip})
			}
			tracer.reset()
			ctx, cancel := context.WithTimeout(f.ctx, 5*time.Second)
			defer cancel()
			done := make(chan struct{})
			go func() {
				a.RunCoverageWindow(ctx, nil)
				close(done)
			}()
			<-ctx.Done()
			<-done
			selects := 0
			for _, call := range tracer.snapshot() {
				if isSelect(call.sql) {
					selects++
				}
			}
			fmt.Printf("coverage statements case=%s selects=%d\n", tc.name, selects)
			if selects >= 10 {
				t.Fatalf("SELECT statements = %d, want under 10", selects)
			}
		})
	}
}

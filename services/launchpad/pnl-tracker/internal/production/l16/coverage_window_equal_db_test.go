package l16

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"log/slog"
	"reflect"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/shared/delivery"
	"github.com/jackc/pgx/v5"
)

func TestRunCoverageWindowReachesOldestCreation(t *testing.T) {
	parallelDatabaseTest(t)
	f := newCoverageFixture(t, 1000)
	f.a.coverageWindow.step = 100
	f.a.coverageWindow.downSuccess = 10 * time.Millisecond
	f.a.coverageWindow.downRetry = 10 * time.Millisecond
	var logs synchronizedBuffer
	logger := slog.New(slog.NewTextHandler(&logs, nil))
	ctx, cancel := context.WithTimeout(f.ctx, 15*time.Second)
	defer cancel()
	done := make(chan struct{})
	started := time.Now()
	go func() {
		f.a.RunCoverageWindow(ctx, logger)
		close(done)
	}()
	deadline := time.NewTimer(30 * time.Second)
	defer deadline.Stop()
	for !f.a.coverageWindow.complete() {
		select {
		case <-done:
			t.Fatal("coverage window stopped before completion")
		case <-deadline.C:
			t.Fatal("coverage window did not complete within 30 seconds")
		case <-time.After(20 * time.Millisecond):
		}
	}
	logDeadline := time.NewTimer(2 * time.Second)
	for strings.Count(logs.String(), "msg=\"coverage window complete\"") == 0 {
		select {
		case <-done:
			t.Fatal("coverage window stopped before logging completion")
		case <-logDeadline.C:
			t.Fatal("coverage window completion was not logged")
		case <-time.After(20 * time.Millisecond):
		}
	}
	logDeadline.Stop()
	cancel()
	<-done
	if got := strings.Count(logs.String(), "msg=\"coverage window complete\""); got != 1 {
		t.Fatalf("complete log count = %d, logs = %s", got, logs.String())
	}
	fmt.Printf("coverage_window_complete_ms=%d\n", time.Since(started).Milliseconds())
	low, high, _, _ := f.a.coverageWindow.snapshot()
	if low != 100 || high != 1000 {
		t.Fatalf("coverage window = [%d,%d], want [100,1000]", low, high)
	}
}

type coverageCase struct {
	name   string
	mutate string
	start  int64
	end    int64
	recent int64
}

type synchronizedBuffer struct {
	mu sync.Mutex
	b  bytes.Buffer
}

func (b *synchronizedBuffer) Write(p []byte) (int, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.b.Write(p)
}

func (b *synchronizedBuffer) String() string {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.b.String()
}

func completeCoverageWindow(t *testing.T, f *coverageFixture) {
	t.Helper()
	f.a.coverageWindow.step = 100
	if err := f.a.coverageWindowStep(f.ctx); err != nil {
		t.Fatal(err)
	}
	for steps := 0; !f.a.coverageWindow.complete(); steps++ {
		if steps > 20 {
			t.Fatal("coverage window did not reach the oldest creation")
		}
		if err := f.a.coverageWindowStepDown(f.ctx); err != nil {
			t.Fatal(err)
		}
	}
}

func mutateCoverageFixture(t *testing.T, f coverageFixture, statement string, args ...any) {
	t.Helper()
	tx, err := f.admin.Begin(f.ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(f.ctx)
	if _, err = tx.Exec(f.ctx, `SET LOCAL session_replication_role=replica`); err != nil {
		t.Fatal(err)
	}
	if _, err = tx.Exec(f.ctx, statement, args...); err != nil {
		t.Fatal(err)
	}
	if err = tx.Commit(f.ctx); err != nil {
		t.Fatal(err)
	}
}

func coverageResult(t *testing.T, a *BaselineAuthority, f coverageFixture, start, end, recent int64) (map[int64]string, error) {
	t.Helper()
	tx, err := f.runtime.Begin(f.ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(f.ctx)
	return a.coverage(f.ctx, tx, start, end, recent)
}

func sameCoverageResult(a, c map[int64]string, ae, ce error) bool {
	if ae == nil || ce == nil {
		return ae == nil && ce == nil && reflect.DeepEqual(a, c)
	}
	for _, target := range []error{delivery.ErrGap, delivery.ErrLease, pgx.ErrNoRows, ErrBaselineUnavailable} {
		if errors.Is(ae, target) || errors.Is(ce, target) {
			return errors.Is(ae, target) && errors.Is(ce, target)
		}
	}
	return ae.Error() == ce.Error()
}

func TestCoverageWindowSameAnswers(t *testing.T) {
	parallelDatabaseTest(t)
	cases := []coverageCase{
		{name: "all there", start: 500, end: 700, recent: 600},
		{name: "missing completeness row", mutate: `DELETE FROM indexer.indexer_block_completeness WHERE chain_id=125 AND stream_id='canonical' AND height=550`, start: 500, end: 700, recent: 600},
		{name: "fewer raw rows", mutate: `DELETE FROM indexer.indexer_raw_logs WHERE chain_id=125 AND height=550`, start: 500, end: 700, recent: 600},
		{name: "fetch incomplete", mutate: `UPDATE indexer.indexer_block_completeness SET fetch_complete=false WHERE chain_id=125 AND stream_id='canonical' AND height=550`, start: 500, end: 700, recent: 600},
		{name: "decode incomplete", mutate: `UPDATE indexer.indexer_block_completeness SET required_decode_complete=false WHERE chain_id=125 AND stream_id='canonical' AND height=550`, start: 500, end: 700, recent: 600},
		{name: "watermark below end", mutate: `UPDATE indexer.indexer_ingest_watermarks SET raw_complete_height=999,typed_complete_height=999 WHERE chain_id=125 AND stream_id='canonical'`, start: 500, end: 1000, recent: 600},
		{name: "start below window", start: 50, end: 200, recent: 100},
		{name: "start inside window", start: 500, end: 700, recent: 600},
		{name: "start above window", start: 600, end: 700, recent: 650},
		{name: "new lease owner", start: 500, end: 700, recent: 600},
		{name: "new fence token", start: 500, end: 700, recent: 600},
		{name: "expired lease", start: 500, end: 700, recent: 600},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			f := newCoverageFixture(t, 1000)
			a := &BaselineAuthority{pool: f.runtime, schema: `"pnl"`, sourceStream: "canonical"}
			c := f.a
			if tc.name == "start above window" {
				completeCoverageWindow(t, &f)
				c.coverageWindow.set(100, 500, "coverage-test", 1)
			} else if tc.name == "new lease owner" || tc.name == "new fence token" || tc.name == "expired lease" {
				completeCoverageWindow(t, &f)
				switch tc.name {
				case "new lease owner":
					mutateCoverageFixture(t, f, `UPDATE indexer.indexer_ingest_leases SET owner_instance='replacement' WHERE chain_id=125 AND stream_id='canonical'`)
				case "new fence token":
					mutateCoverageFixture(t, f, `UPDATE indexer.indexer_ingest_leases SET fence_token=2 WHERE chain_id=125 AND stream_id='canonical'`)
				case "expired lease":
					mutateCoverageFixture(t, f, `UPDATE indexer.indexer_ingest_leases SET expires_at=clock_timestamp()-interval '1 minute' WHERE chain_id=125 AND stream_id='canonical'`)
				}
			} else {
				if tc.mutate != "" {
					mutateCoverageFixture(t, f, tc.mutate)
				}
				if err := c.coverageWindowStep(f.ctx); err != nil && !errors.Is(err, delivery.ErrGap) {
					t.Fatal(err)
				}
				for i := 0; i < 20 && !c.coverageWindow.complete(); i++ {
					if err := c.coverageWindowStepDown(f.ctx); err != nil {
						break
					}
				}
			}
			if tc.name == "start above window" {
				// The narrowed window exercises the uncovered-start path.
				c.coverageWindow.set(100, 500, "coverage-test", 1)
			}
			starts := []int64{tc.start}
			if tc.name == "missing completeness row" || tc.name == "fewer raw rows" || tc.name == "fetch incomplete" || tc.name == "decode incomplete" {
				starts = append(starts, 600)
			}
			for _, start := range starts {
				am, ae := coverageResult(t, a, f, start, tc.end, tc.recent)
				cm, ce := coverageResult(t, c, f, start, tc.end, tc.recent)
				if !sameCoverageResult(am, cm, ae, ce) {
					t.Fatalf("start=%d A=(%v,%v) C=(%v,%v)", start, am, ae, cm, ce)
				}
				fmt.Printf("coverage_equal case=%q start=%d A=%v C=%v equal=true recount_steps=0\n", tc.name, start, ae, ce)
			}
		})
	}
}

func TestCoverageWindowSameAnswersAfterRecount(t *testing.T) {
	parallelDatabaseTest(t)
	mutations := []struct {
		name, sql string
	}{
		{"missing completeness row", `DELETE FROM indexer.indexer_block_completeness WHERE chain_id=125 AND stream_id='canonical' AND height=550`},
		{"fewer raw rows", `DELETE FROM indexer.indexer_raw_logs WHERE chain_id=125 AND height=550`},
		{"fetch incomplete", `UPDATE indexer.indexer_block_completeness SET fetch_complete=false WHERE chain_id=125 AND stream_id='canonical' AND height=550`},
		{"decode incomplete", `UPDATE indexer.indexer_block_completeness SET required_decode_complete=false WHERE chain_id=125 AND stream_id='canonical' AND height=550`},
	}
	for _, tc := range mutations {
		t.Run(tc.name, func(t *testing.T) {
			f := newCoverageFixture(t, 1000)
			completeCoverageWindow(t, &f)
			mutateCoverageFixture(t, f, tc.sql)
			am, ae := coverageResult(t, &BaselineAuthority{pool: f.runtime, schema: `"pnl"`, sourceStream: "canonical"}, f, 500, 700, 600)
			cm, ce := coverageResult(t, f.a, f, 500, 700, 600)
			if ce != nil {
				t.Fatalf("window refused before recount: %v", ce)
			}
			if ae == nil || !errors.Is(ae, delivery.ErrGap) || am != nil || cm == nil {
				t.Fatalf("before recount A=(%v,%v) C=(%v,%v)", am, ae, cm, ce)
			}
			steps := 0
			for {
				steps++
				err := f.a.coverageRecountStep(f.ctx)
				if errors.Is(err, delivery.ErrGap) {
					break
				}
				if err != nil {
					t.Fatal(err)
				}
				if steps > 20 {
					t.Fatal("recount did not reach changed block")
				}
			}
			low, high, _, _ := f.a.coverageWindow.snapshot()
			if low != 0 || high != 0 {
				t.Fatalf("window after recount gap = [%d,%d]", low, high)
			}
			cm, ce = coverageResult(t, f.a, f, 500, 700, 600)
			if !sameCoverageResult(am, cm, ae, ce) {
				t.Fatalf("after recount A=(%v,%v) C=(%v,%v)", am, ae, cm, ce)
			}
			fmt.Printf("coverage_equal case=%q A=%v C=%v equal=true recount_steps=%d\n", tc.name, ae, ce, steps)
		})
	}
}

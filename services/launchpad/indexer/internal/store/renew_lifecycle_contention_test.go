package store

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"testing"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/core/indexer/internal/store/canonicaltest"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// INDEXER_RENEW_CONTENTION=1 runs the five-run probe against a private trigger
// that delays synchronous renewal after its row update, holding the row lock
// like a slow flush while the canonical commit waits on the same row.
func TestLifecycleRenewalDoesNotDelayCanonicalCommit(t *testing.T) {
	if os.Getenv("INDEXER_RENEW_CONTENTION") != "1" {
		t.Skip("contention probe")
	}
	dsn, pool := canonicaltest.New(t)
	ctx := t.Context()
	st, err := newLifecycleProbeStore(pool)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = pool.Exec(ctx, `INSERT INTO indexer.indexer_ingest_watermarks VALUES(125,'live',0,0)`); err != nil {
		t.Fatal(err)
	}
	if _, err = pool.Exec(ctx, `CREATE FUNCTION indexer.renew_flush_probe() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF current_setting('synchronous_commit') <> 'off' THEN PERFORM pg_sleep(2); END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER renew_flush_probe AFTER UPDATE OF expires_at ON indexer.indexer_ingest_leases
FOR EACH ROW EXECUTE FUNCTION indexer.renew_flush_probe()`); err != nil {
		t.Fatal(err)
	}
	fence, err := st.AcquireLease(ctx, 125, "live", "writer", 30*time.Second)
	if err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 5; i++ {
		conn, err := pool.Acquire(ctx)
		if err != nil {
			t.Fatal(err)
		}
		if _, err = conn.Exec(ctx, `SET synchronous_commit='remote_apply'`); err != nil {
			conn.Release()
			t.Fatal(err)
		}
		renewer := NewFromDBTX(conn.Conn())
		renewer.lifecycle = os.Getenv("INDEXER_RENEW_BASELINE") != "1"
		renewCtx, cancelRenew := context.WithTimeout(ctx, 3*time.Second)
		started := make(chan struct{})
		renewDone := make(chan error, 1)
		go func() {
			close(started)
			renewDone <- renewer.RenewLease(renewCtx, 125, "live", "writer", fence, 30*time.Second)
		}()
		<-started
		time.Sleep(100 * time.Millisecond)
		commitConn, err := pool.Acquire(ctx)
		if err != nil {
			conn.Release()
			t.Fatal(err)
		}
		if _, err = commitConn.Exec(ctx, `SET lock_timeout='1s'`); err != nil {
			commitConn.Release()
			conn.Release()
			t.Fatal(err)
		}
		commitStore := NewFromDBTX(commitConn.Conn())
		batch := CanonicalBatch{ChainID: 125, StreamID: "live", Owner: "writer", BatchID: fmt.Sprintf("probe-%d", i), Fence: fence, PreviousHeight: int64(i), Blocks: []BlockCompleteness{{Height: int64(i + 1), Hash: "0x" + strings.Repeat("1", 64), RawCount: 0, FetchComplete: true, RequiredDecodeComplete: true}}}
		commitCtx, cancelCommit := context.WithTimeout(ctx, 1200*time.Millisecond)
		start := time.Now()
		commitErr := commitStore.CommitCanonical(commitCtx, batch, nil)
		elapsed := time.Since(start)
		cancelCommit()
		commitConn.Release()
		if os.Getenv("INDEXER_RENEW_BASELINE") == "1" {
			if !IsLockTimeout(commitErr) {
				t.Fatalf("baseline run %d commit=%v elapsed=%v", i+1, commitErr, elapsed)
			}
			t.Logf("run=%d commit_wait_ms=%d lock_timeout=true", i+1, elapsed.Milliseconds())
		} else {
			if commitErr != nil {
				t.Fatalf("run %d commit=%v elapsed=%v", i+1, commitErr, elapsed)
			}
			if elapsed >= 50*time.Millisecond {
				t.Fatalf("run %d commit waited %v", i+1, elapsed)
			}
			t.Logf("run=%d commit_wait_ms=%d lock_timeout=false", i+1, elapsed.Milliseconds())
		}
		cancelRenew()
		<-renewDone
		conn.Release()
	}
	_ = dsn
}

func newLifecycleProbeStore(pool *pgxpool.Pool) (*Store, error) {
	return NewLifecycleStore(pool, func(context.Context, pgx.Tx) error { return nil })
}

// Keep the race test small and deterministic. At expiry, either the renewal
// keeps the old fence or takeover advances it, never both.
func TestLifecycleRenewalTakeoverRace(t *testing.T) {
	if os.Getenv("INDEXER_RENEW_RACE") != "1" {
		t.Skip("takeover race probe")
	}
	_, pool := canonicaltest.New(t)
	ctx := t.Context()
	st, err := newLifecycleProbeStore(pool)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = pool.Exec(ctx, `INSERT INTO indexer.indexer_ingest_watermarks VALUES(125,'race',0,0)`); err != nil {
		t.Fatal(err)
	}
	fence, err := st.AcquireLease(ctx, 125, "race", "first", 20*time.Millisecond)
	if err != nil {
		t.Fatal(err)
	}
	for round := 0; round < 200; round++ {
		if _, err = pool.Exec(ctx, `UPDATE indexer.indexer_ingest_leases SET expires_at=clock_timestamp()-interval '1 millisecond' WHERE chain_id=125 AND stream_id='race'`); err != nil {
			t.Fatal(err)
		}
		var wg sync.WaitGroup
		wg.Add(2)
		var renewErr, takeErr error
		var next int64
		go func() {
			defer wg.Done()
			renewErr = st.RenewLease(ctx, 125, "race", "first", fence, 20*time.Millisecond)
		}()
		go func() {
			defer wg.Done()
			next, takeErr = st.AcquireLease(ctx, 125, "race", "second", 20*time.Millisecond)
		}()
		wg.Wait()
		renewed := renewErr == nil
		taken := takeErr == nil
		if renewed == taken {
			t.Fatalf("round %d renewed=%v takeover=%v renew_err=%v take_err=%v", round, renewed, taken, renewErr, takeErr)
		}
		if taken {
			if next <= fence || !errors.Is(renewErr, ErrFenced) {
				t.Fatalf("round %d fence transition old=%d new=%d renew=%v", round, fence, next, renewErr)
			}
			fence = next
		}
	}
}

func TestLifecycleRenewalCrashRecovery(t *testing.T) {
	if os.Getenv("INDEXER_RENEW_CRASH") != "1" {
		t.Skip("postmaster crash probe")
	}
	dsn, pool := canonicaltest.New(t)
	ctx := t.Context()
	st, err := newLifecycleProbeStore(pool)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = pool.Exec(ctx, `INSERT INTO indexer.indexer_ingest_watermarks VALUES(125,'crash',0,0)`); err != nil {
		t.Fatal(err)
	}
	fence, err := st.AcquireLease(ctx, 125, "crash", "first", 30*time.Second)
	if err != nil {
		t.Fatal(err)
	}
	if err = st.RenewLease(ctx, 125, "crash", "first", fence, 30*time.Second); err != nil {
		t.Fatal(err)
	}
	var backend int
	if err = pool.QueryRow(ctx, `SELECT pg_backend_pid()`).Scan(&backend); err != nil {
		t.Fatal(err)
	}
	postmasterOutput, err := exec.Command("ps", "-o", "ppid=", "-p", strconv.Itoa(backend)).Output()
	if err != nil {
		t.Fatal(err)
	}
	postmaster, err := strconv.Atoi(strings.TrimSpace(string(postmasterOutput)))
	if err != nil {
		t.Fatal(err)
	}
	if err = syscall.Kill(postmaster, syscall.SIGKILL); err != nil {
		t.Fatal(err)
	}
	pool.Close()
	data := os.Getenv("INDEXER_RIG_DATA")
	if data == "" {
		t.Fatal("INDEXER_RIG_DATA is required for the crash probe")
	}
	if output, restartErr := exec.Command("/usr/lib/postgresql/18/bin/pg_ctl", "-D", data, "-l", filepath.Join(data, "../pg.log"), "-w", "start").CombinedOutput(); restartErr != nil {
		t.Fatalf("restart postgres: %v: %s", restartErr, output)
	}
	restarted, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer restarted.Close()
	var owner string
	var durableFence int64
	if err = restarted.QueryRow(ctx, `SELECT owner_instance,fence_token FROM indexer.indexer_ingest_leases WHERE chain_id=125 AND stream_id='crash'`).Scan(&owner, &durableFence); err != nil {
		t.Fatal(err)
	}
	if owner != "first" || durableFence != fence {
		t.Fatalf("renewal durability owner=%s fence=%d want first/%d", owner, durableFence, fence)
	}
	if _, err = restarted.Exec(ctx, `UPDATE indexer.indexer_ingest_leases SET expires_at=clock_timestamp()-interval '1 millisecond' WHERE chain_id=125 AND stream_id='crash'`); err != nil {
		t.Fatal(err)
	}
	restartedStore := New(restarted)
	next, err := restartedStore.AcquireLease(ctx, 125, "crash", "second", 30*time.Second)
	if err != nil || next <= fence {
		t.Fatalf("takeover fence=%d err=%v", next, err)
	}
	batch := CanonicalBatch{ChainID: 125, StreamID: "crash", Owner: "first", BatchID: "stale", Fence: fence, Blocks: []BlockCompleteness{{Height: 1, Hash: "0x" + strings.Repeat("1", 64), RawCount: 0, FetchComplete: true, RequiredDecodeComplete: true}}}
	if err = restartedStore.CommitCanonical(ctx, batch, nil); !errors.Is(err, ErrFenced) {
		t.Fatalf("stale commit after crash takeover=%v", err)
	}
}

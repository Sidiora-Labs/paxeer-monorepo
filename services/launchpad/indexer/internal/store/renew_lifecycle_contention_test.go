package store

import (
	"context"
	"errors"
	"fmt"
	"math/rand"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/core/indexer/internal/migrate"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/delivery"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/queue"
	"github.com/jackc/pgx/v5/pgxpool"
)

// INDEXER_RENEW_BASELINE=1 retains the deliberately slow synchronous renewal
// comparison. The normal test always exercises the lifecycle path.
func TestLifecycleRenewalDoesNotDelayCanonicalCommit(t *testing.T) {
	ctx := t.Context()
	st, pool := lifecycleStore(t)
	var err error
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
		batch := leaseBatch("live", "writer", fence, int64(i), fmt.Sprintf("probe-%d", i), "1")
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
				cancelRenew()
				<-renewDone
				t.Fatalf("run %d commit=%v elapsed=%v", i+1, commitErr, elapsed)
			}
			if elapsed >= 250*time.Millisecond {
				cancelRenew()
				<-renewDone
				t.Fatalf("run %d commit waited %v", i+1, elapsed)
			}
			t.Logf("run=%d commit_wait_ms=%d lock_timeout=false", i+1, elapsed.Milliseconds())
		}
		cancelRenew()
		<-renewDone
		conn.Release()
	}
}

// TestLifecycleRenewalTakeoverRace starts a renewal and takeover around a live
// lease's actual expiry. Each winner then proves that its canonical write is
// accepted while the other fence is rejected without durable rows.
func TestLifecycleRenewalTakeoverRace(t *testing.T) {
	ctx := t.Context()
	st, pool := lifecycleStore(t)
	var err error
	seed := time.Now().UnixNano()
	t.Logf("race seed=%d rounds=200", seed)
	rng := rand.New(rand.NewSource(seed))
	commitStore := New(pool)
	renewalWins, takeoverWins, takeoverRetries := 0, 0, 0
	for round := 0; round < 200; round++ {
		stream := fmt.Sprintf("race-%03d", round)
		if _, err = pool.Exec(ctx, `INSERT INTO indexer.indexer_ingest_watermarks VALUES(125,$1,0,0)`, stream); err != nil {
			t.Fatal(err)
		}
		fence, err := st.AcquireLease(ctx, 125, stream, "first", 60*time.Millisecond)
		if err != nil {
			t.Fatal(err)
		}
		var expires time.Time
		if err = pool.QueryRow(ctx, `SELECT expires_at FROM indexer.indexer_ingest_leases WHERE chain_id=125 AND stream_id=$1`, stream).Scan(&expires); err != nil {
			t.Fatal(err)
		}
		offset := time.Duration(-15-rng.Intn(11)) * time.Millisecond
		if round >= 100 {
			offset = time.Duration(2+rng.Intn(7)) * time.Millisecond
		}
		target := expires.Add(offset)
		if delay := time.Until(target); delay > 0 {
			time.Sleep(delay)
		}
		start := make(chan struct{})
		renewDone := make(chan error, 1)
		takeDone := make(chan struct {
			fence int64
			err   error
		}, 1)
		go func() {
			<-start
			renewDone <- st.RenewLease(ctx, 125, stream, "first", fence, 30*time.Second)
		}()
		go func() {
			<-start
			next, takeErr := st.AcquireLease(ctx, 125, stream, "second", 30*time.Second)
			takeDone <- struct {
				fence int64
				err   error
			}{next, takeErr}
		}()
		close(start)
		renewErr := <-renewDone
		take := <-takeDone

		var owner string
		var currentFence int64
		var active bool
		if err = pool.QueryRow(ctx, `SELECT owner_instance,fence_token,expires_at>clock_timestamp() FROM indexer.indexer_ingest_leases WHERE chain_id=125 AND stream_id=$1`, stream).Scan(&owner, &currentFence, &active); err != nil {
			t.Fatal(err)
		}
		if owner == "first" && active && renewErr != nil {
			// A takeover can briefly hold the row lock and make the heartbeat
			// report busy even though it did not acquire the lease. Renew once
			// more before deciding which owner won the round.
			time.Sleep(time.Millisecond)
			renewErr = st.RenewLease(ctx, 125, stream, "first", fence, 250*time.Millisecond)
			if err = pool.QueryRow(ctx, `SELECT owner_instance,fence_token,expires_at>clock_timestamp() FROM indexer.indexer_ingest_leases WHERE chain_id=125 AND stream_id=$1`, stream).Scan(&owner, &currentFence, &active); err != nil {
				t.Fatal(err)
			}
		}
		if !active {
			// A late renewal and an early takeover can both lose the first
			// attempt. Let takeover retry after the expiry as required.
			takeoverRetries++
			time.Sleep(4 * time.Millisecond)
			take.fence, take.err = st.AcquireLease(ctx, 125, stream, "second", 30*time.Second)
			if err = pool.QueryRow(ctx, `SELECT owner_instance,fence_token,expires_at>clock_timestamp() FROM indexer.indexer_ingest_leases WHERE chain_id=125 AND stream_id=$1`, stream).Scan(&owner, &currentFence, &active); err != nil {
				t.Fatal(err)
			}
		}
		if !active || (owner != "first" && owner != "second") {
			t.Fatalf("round %d has no live owner owner=%q fence=%d renew=%v take=%v", round, owner, currentFence, renewErr, take.err)
		}
		var winner, loser string
		var winnerFence, loserFence int64
		if owner == "first" {
			renewalWins++
			winner, winnerFence = "first", fence
			loser, loserFence = "second", take.fence
			if loserFence == 0 {
				loserFence = fence + 1
			}
			if renewErr != nil {
				t.Fatalf("round %d renewal owner but renewal failed: %v", round, renewErr)
			}
		} else {
			takeoverWins++
			winner, winnerFence = "second", currentFence
			loser, loserFence = "first", fence
			if take.err != nil {
				t.Fatalf("round %d takeover owner but acquire failed: %v", round, take.err)
			}
		}

		loserBatch := leaseBatch(stream, loser, loserFence, 0, fmt.Sprintf("loser-%03d", round), "2")
		if err = commitStore.CommitCanonical(ctx, loserBatch, nil); !errors.Is(err, ErrFenced) {
			t.Fatalf("round %d loser=%s commit=%v", round, loser, err)
		}
		watermark, blocks, commits := canonicalCounts(t, pool, ctx, stream)
		if watermark != 0 || blocks != 0 || commits != 0 {
			t.Fatalf("round %d fenced loser wrote rows watermark=%d blocks=%d commits=%d", round, watermark, blocks, commits)
		}
		winnerBatch := leaseBatch(stream, winner, winnerFence, 0, fmt.Sprintf("winner-%03d", round), "1")
		if err = commitStore.CommitCanonical(ctx, winnerBatch, nil); err != nil {
			t.Fatalf("round %d winner=%s commit: %v", round, winner, err)
		}
		watermarkAfter, blocksAfter, commitsAfter := canonicalCounts(t, pool, ctx, stream)
		if watermarkAfter != 1 || blocksAfter != 1 || commitsAfter != 1 {
			t.Fatalf("round %d winner rows watermark=%d blocks=%d commits=%d", round, watermarkAfter, blocksAfter, commitsAfter)
		}
	}
	t.Logf("outcomes renewal won=%d takeover won=%d takeover retries=%d", renewalWins, takeoverWins, takeoverRetries)
	if renewalWins < 20 || takeoverWins < 20 {
		t.Fatalf("unbalanced race outcomes renewal=%d takeover=%d", renewalWins, takeoverWins)
	}
}

func TestLifecycleExpiredOwnerCannotCommit(t *testing.T) {
	ctx := t.Context()
	st, pool := lifecycleStore(t)
	var err error
	stream := "expired-owner"
	if _, err = pool.Exec(ctx, `INSERT INTO indexer.indexer_ingest_watermarks VALUES(125,$1,0,0)`, stream); err != nil {
		t.Fatal(err)
	}
	fence, err := st.AcquireLease(ctx, 125, stream, "owner", 20*time.Millisecond)
	if err != nil {
		t.Fatal(err)
	}
	time.Sleep(45 * time.Millisecond)
	if err = New(pool).CommitCanonical(ctx, leaseBatch(stream, "owner", fence, 0, "expired", "1"), nil); !errors.Is(err, ErrFenced) {
		t.Fatalf("expired owner commit=%v", err)
	}
	watermark, blocks, commits := canonicalCounts(t, pool, ctx, stream)
	if watermark != 0 || blocks != 0 || commits != 0 {
		t.Fatalf("expired owner wrote rows watermark=%d blocks=%d commits=%d", watermark, blocks, commits)
	}
}

func TestCanonicalCommitRechecksFenceAndExpiry(t *testing.T) {
	ctx := t.Context()
	_, pool := lifecycleStore(t)
	for _, tc := range []struct {
		name   string
		mutate string
	}{
		{name: "fence", mutate: `UPDATE indexer.indexer_ingest_leases SET fence_token=fence_token+1 WHERE chain_id=125 AND stream_id=$1`},
		{name: "expiry", mutate: `UPDATE indexer.indexer_ingest_leases SET expires_at=clock_timestamp()-interval '1 second' WHERE chain_id=125 AND stream_id=$1`},
	} {
		t.Run(tc.name, func(t *testing.T) {
			st := New(pool)
			var err error
			stream := "recheck-" + tc.name
			if _, err = pool.Exec(ctx, `INSERT INTO indexer.indexer_ingest_watermarks VALUES(125,$1,0,0)`, stream); err != nil {
				t.Fatal(err)
			}
			fence, err := st.AcquireLease(ctx, 125, stream, "owner", 30*time.Second)
			if err != nil {
				t.Fatal(err)
			}
			batch := leaseBatch(stream, "owner", fence, 0, "recheck-"+tc.name, "1")
			err = st.CommitCanonical(ctx, batch, func(ctx context.Context, txStore *Store) error {
				_, mutateErr := txStore.db.Exec(ctx, tc.mutate, stream)
				return mutateErr
			})
			if !errors.Is(err, ErrFenced) {
				t.Fatalf("%s mutation commit=%v", tc.name, err)
			}
			watermark, blocks, commits := canonicalCounts(t, pool, ctx, stream)
			if watermark != 0 || blocks != 0 || commits != 0 {
				t.Fatalf("%s mutation wrote rows watermark=%d blocks=%d commits=%d", tc.name, watermark, blocks, commits)
			}
		})
	}
}

// TestLifecycleRenewalCrashRecovery is intentionally gated only by the private
// rig data directory. It kills and restarts that rig, never a default database.
func TestLifecycleRenewalCrashRecovery(t *testing.T) {
	data, bindir := startCrashPostgres(t)
	dsn := "postgres://postgres@127.0.0.1:" + data.port + "/postgres?sslmode=disable"
	if err := migrate.Up(t.Context(), dsn); err != nil {
		t.Fatal(err)
	}
	base, err := pgxpool.New(t.Context(), dsn)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(base.Close)
	ddl, err := os.ReadFile(filepath.Join("../../../../../migrations", "60000.sql"))
	if err != nil {
		t.Fatal(err)
	}
	if _, err = base.Exec(t.Context(), string(ddl)); err != nil {
		t.Fatal(err)
	}
	pool := crashLifecyclePool(t, base)
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), `ALTER SYSTEM RESET wal_writer_delay`)
		_, _ = pool.Exec(context.Background(), `SELECT pg_reload_conf()`)
	})
	ctx := t.Context()
	if _, err := pool.Exec(ctx, `ALTER SYSTEM SET wal_writer_delay='10s'`); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `SELECT pg_reload_conf()`); err != nil {
		t.Fatal(err)
	}

	var lostStream string
	var oldExpiry time.Time
	var restarted *pgxpool.Pool
	for attempt := 0; attempt < 8; attempt++ {
		st := NewFromDBTX(pool)
		st.lifecycle = true
		var err error
		stream := fmt.Sprintf("crash-%d", attempt)
		if _, err = pool.Exec(ctx, `INSERT INTO indexer.indexer_ingest_watermarks VALUES(125,$1,0,0)`, stream); err != nil {
			t.Fatal(err)
		}
		fence, err := st.AcquireLease(ctx, 125, stream, "first", 5*time.Second)
		if err != nil {
			t.Fatal(err)
		}
		if err = pool.QueryRow(ctx, `SELECT expires_at FROM indexer.indexer_ingest_leases WHERE chain_id=125 AND stream_id=$1`, stream).Scan(&oldExpiry); err != nil {
			t.Fatal(err)
		}
		if err = st.RenewLease(ctx, 125, stream, "first", fence, 30*time.Second); err != nil {
			t.Fatal(err)
		}
		postmaster := postmasterPID(t, pool, ctx)
		if err = syscall.Kill(postmaster, syscall.SIGKILL); err != nil {
			t.Fatal(err)
		}
		pool.Close()
		for wait := 0; wait < 100; wait++ {
			if err := syscall.Kill(postmaster, 0); err != nil {
				break
			}
			time.Sleep(20 * time.Millisecond)
		}
		for wait := 0; wait < 100; wait++ {
			if err := exec.Command(filepath.Join(bindir, "pg_ctl"), "-D", data.dir, "status").Run(); err != nil {
				break
			}
			time.Sleep(20 * time.Millisecond)
		}
		if output, restartErr := exec.Command(filepath.Join(bindir, "pg_ctl"), "-D", data.dir, "-l", filepath.Join(data.dir, "pg.log"), "-w", "start").CombinedOutput(); restartErr != nil {
			log, _ := os.ReadFile(filepath.Join(data.dir, "pg.log"))
			t.Fatalf("restart postgres: %v: %s\n%s", restartErr, output, log)
		}
		restarted, err = pgxpool.New(ctx, dsn)
		if err != nil {
			t.Fatal(err)
		}
		var gotExpiry time.Time
		if err = restarted.QueryRow(ctx, `SELECT expires_at FROM indexer.indexer_ingest_leases WHERE chain_id=125 AND stream_id=$1`, stream).Scan(&gotExpiry); err != nil {
			restarted.Close()
			t.Fatal(err)
		}
		t.Logf("crash attempt=%d old_expiry=%s restart_expiry=%s lost=%v", attempt+1, oldExpiry.Format(time.RFC3339Nano), gotExpiry.Format(time.RFC3339Nano), gotExpiry.Equal(oldExpiry))
		pool = restarted
		if gotExpiry.Equal(oldExpiry) {
			lostStream = stream
			break
		}
	}
	if lostStream == "" {
		t.Fatal("renewal remained durable after 8 hard-kill attempts")
	}
	if err = New(pool).CommitCanonical(ctx, leaseBatch(lostStream, "first", 1, 0, "crash-before-expiry", "1"), nil); err != nil {
		t.Fatalf("owner commit before old expiry: %v", err)
	}
	if delay := time.Until(oldExpiry) + 10*time.Millisecond; delay > 0 {
		time.Sleep(delay)
	}
	st := NewFromDBTX(pool)
	st.lifecycle = true
	next, err := st.AcquireLease(ctx, 125, lostStream, "second", 30*time.Second)
	if err != nil {
		t.Fatal(err)
	}
	if next <= 1 {
		t.Fatalf("takeover fence=%d", next)
	}
	if err = New(pool).CommitCanonical(ctx, leaseBatch(lostStream, "first", 1, 1, "crash-after-takeover", "2"), nil); !errors.Is(err, ErrFenced) {
		t.Fatalf("stale owner commit after takeover=%v", err)
	}
	watermark, blocks, commits := canonicalCounts(t, pool, ctx, lostStream)
	if watermark != 1 || blocks != 1 || commits != 1 {
		t.Fatalf("stale owner wrote rows watermark=%d blocks=%d commits=%d", watermark, blocks, commits)
	}
}

func crashLifecyclePool(t *testing.T, pool *pgxpool.Pool) *pgxpool.Pool {
	t.Helper()
	ctx := context.Background()
	partitionDDL, err := delivery.PartitionSchemaDDL("indexer")
	if err != nil {
		t.Fatal(err)
	}
	if _, err = pool.Exec(ctx, partitionDDL); err != nil {
		t.Fatal(err)
	}
	if _, err = pool.Exec(ctx, `CREATE SCHEMA recovery`); err != nil {
		t.Fatal(err)
	}
	for _, id := range []string{"60001", "190001", "440000"} {
		body, err := os.ReadFile(filepath.Join("../../../../../migrations", id+".sql"))
		if err != nil {
			t.Fatal(err)
		}
		if _, err = pool.Exec(ctx, string(body)); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := pool.Exec(ctx, `INSERT INTO recovery.recovery_control VALUES(true,1,'primary',1,repeat('0',64))`); err != nil {
		t.Fatal(err)
	}
	guard, err := queue.NewEpochGuard("recovery", 1, "primary")
	if err != nil {
		t.Fatal(err)
	}
	st, err := NewLifecycleStore(pool, guard.Assert)
	if err != nil {
		t.Fatal(err)
	}
	if !st.LifecycleEnabled() || !st.CanonicalEpochGuarded() {
		t.Fatal("crash lifecycle store lacks epoch fencing")
	}
	return pool
}

type crashPostgres struct{ dir, port string }

func startCrashPostgres(t *testing.T) (crashPostgres, string) {
	t.Helper()
	bindir := ""
	if output, err := exec.Command("pg_config", "--bindir").Output(); err == nil {
		bindir = strings.TrimSpace(string(output))
	}
	if bindir == "" {
		matches, _ := filepath.Glob("/usr/lib/postgresql/*/bin")
		if len(matches) > 0 {
			bindir = matches[len(matches)-1]
		}
	}
	if bindir == "" {
		t.Fatal("PostgreSQL binaries not found: install pg_config or PostgreSQL server binaries")
	}
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	port := listener.Addr().(*net.TCPAddr).Port
	_ = listener.Close()
	dir := filepath.Join(t.TempDir(), "pg")
	if output, err := exec.Command(filepath.Join(bindir, "initdb"), "-D", dir, "-U", "postgres", "-A", "trust", "-E", "UTF8", "--locale=C").CombinedOutput(); err != nil {
		t.Fatalf("initdb: %v: %s", err, output)
	}
	conf := filepath.Join(dir, "postgresql.auto.conf")
	if err := os.WriteFile(conf, []byte(fmt.Sprintf("listen_addresses='127.0.0.1'\nport=%d\nunix_socket_directories='%s'\nmax_connections=100\n", port, filepath.Dir(dir))), 0600); err != nil {
		t.Fatal(err)
	}
	if output, err := exec.Command(filepath.Join(bindir, "pg_ctl"), "-D", dir, "-l", filepath.Join(dir, "pg.log"), "-w", "start").CombinedOutput(); err != nil {
		t.Fatalf("start postgres: %v: %s", err, output)
	}
	t.Cleanup(func() {
		_ = exec.Command(filepath.Join(bindir, "pg_ctl"), "-D", dir, "-m", "immediate", "-w", "stop").Run()
	})
	return crashPostgres{dir: dir, port: fmt.Sprint(port)}, bindir
}

func leaseBatch(stream, owner string, fence, previous int64, batchID, suffix string) CanonicalBatch {
	hash := "0x" + strings.Repeat(suffix, 64)
	return CanonicalBatch{
		ChainID: 125, StreamID: stream, Owner: owner, BatchID: batchID, Fence: fence, PreviousHeight: previous,
		Blocks: []BlockCompleteness{{Height: previous + 1, Hash: hash, RawCount: 0, FetchComplete: true, RequiredDecodeComplete: true}},
	}
}

func canonicalCounts(t *testing.T, pool *pgxpool.Pool, ctx context.Context, stream string) (int64, int64, int64) {
	t.Helper()
	var watermark, blocks, commits int64
	if err := pool.QueryRow(ctx, `SELECT raw_complete_height FROM indexer.indexer_ingest_watermarks WHERE chain_id=125 AND stream_id=$1`, stream).Scan(&watermark); err != nil {
		t.Fatal(err)
	}
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM indexer.indexer_block_completeness WHERE chain_id=125 AND stream_id=$1`, stream).Scan(&blocks); err != nil {
		t.Fatal(err)
	}
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM indexer.indexer_ingest_commits WHERE chain_id=125 AND stream_id=$1`, stream).Scan(&commits); err != nil {
		t.Fatal(err)
	}
	return watermark, blocks, commits
}

func postmasterPID(t *testing.T, pool *pgxpool.Pool, ctx context.Context) int {
	t.Helper()
	var pid int
	if err := pool.QueryRow(ctx, `SELECT pg_backend_pid()`).Scan(&pid); err != nil {
		t.Fatal(err)
	}
	var parent int
	if output, err := exec.Command("ps", "-o", "ppid=", "-p", fmt.Sprint(pid)).Output(); err != nil {
		t.Fatal(err)
	} else if _, err = fmt.Sscan(strings.TrimSpace(string(output)), &parent); err != nil {
		t.Fatal(err)
	}
	return parent
}

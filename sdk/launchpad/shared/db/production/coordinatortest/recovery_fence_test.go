package coordinatortest

import (
	"context"
	"errors"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/Sidiora-Technologies/KindleLaunch/shared/queue"
)

// fenceStandby is the region a fixture cutover moves the authority to.
const fenceStandby = "fixture-standby"

// fenceDatabase is a private coordinator database with the registered recovery
// migrations, a guard runtime (recovery_fencer) and the recovery operator.
type fenceDatabase struct {
	admin    *pgxpool.Pool
	guard    *pgxpool.Pool
	operator *pgxpool.Pool
	actor    string
}

func newFenceDatabase(t *testing.T) fenceDatabase {
	t.Helper()
	database := Bootstrap(t, os.Getenv(PostgresDSNEnv), "recovery_fencer", "recovery_operator")
	ctx := context.Background()
	open := func(dsn string) *pgxpool.Pool {
		t.Helper()
		cfg, err := pgxpool.ParseConfig(dsn)
		if err != nil {
			t.Fatal(err)
		}
		// The pool's statement timeout bounds a guard that waits for a cutover.
		cfg.ConnConfig.RuntimeParams["statement_timeout"] = "5000"
		pool, err := pgxpool.NewWithConfig(ctx, cfg)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(pool.Close)
		return pool
	}
	return fenceDatabase{
		admin:    open(database.AdminDSN),
		guard:    open(database.Runtimes["recovery_fencer"].DSN),
		operator: open(database.Runtimes["recovery_operator"].DSN),
		actor:    database.Runtimes["recovery_operator"].Role,
	}
}

// propose records a validated proposal and its verified broker fence for the
// next cutover away from the current authority.
func (f fenceDatabase) propose(t *testing.T, id string, revision int64) {
	t.Helper()
	digest := strings.Repeat("b", 64)
	if _, err := f.admin.Exec(context.Background(), `INSERT INTO recovery.recovery_proposals(proposal_id,expected_epoch,next_region,revision,checkpoint_sha256,fence_proof_sha256,state,actor)
SELECT $1,c.epoch,CASE WHEN c.region=$2 THEN $3 ELSE $2 END,$4,repeat('c',64),$5,'validated',$6 FROM recovery.recovery_control c WHERE c.singleton`, id, Region, fenceStandby, revision, digest, f.actor); err != nil {
		t.Fatal(err)
	}
	if _, err := f.admin.Exec(context.Background(), `INSERT INTO recovery.recovery_broker_fences(proposal_id,expected_epoch,region,revision,actor,configuration_sha256,state,proof_sha256,evidence,verified_at)
SELECT $1,c.epoch,c.region,$2,$3,repeat('d',64),'verified',$4,'{}'::jsonb,clock_timestamp() FROM recovery.recovery_control c WHERE c.singleton`, id, revision, f.actor, digest); err != nil {
		t.Fatal(err)
	}
}

func (f fenceDatabase) authority(t *testing.T) (int64, string) {
	t.Helper()
	var epoch int64
	var region string
	if err := f.admin.QueryRow(context.Background(), `SELECT epoch,region FROM recovery.recovery_control WHERE singleton`).Scan(&epoch, &region); err != nil {
		t.Fatal(err)
	}
	return epoch, region
}

// session is one dedicated connection with its backend pid.
type session struct {
	conn *pgxpool.Conn
	pid  uint32
}

func dedicated(t *testing.T, pool *pgxpool.Pool) session {
	t.Helper()
	conn, err := pool.Acquire(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(conn.Release)
	return session{conn: conn, pid: conn.Conn().PgConn().PID()}
}

// guarded opens a transaction on its own connection and runs the epoch guard.
func guarded(t *testing.T, pool *pgxpool.Pool, epoch int64, region string) (pgx.Tx, uint32) {
	t.Helper()
	s := dedicated(t, pool)
	tx, err := s.conn.Begin(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = tx.Rollback(context.Background()) })
	guard, err := queue.NewEpochGuard("recovery", epoch, region)
	if err != nil {
		t.Fatal(err)
	}
	if err = guard.Assert(context.Background(), tx); err != nil {
		t.Fatalf("guard at the current authority: %v", err)
	}
	return tx, s.pid
}

// waitForLock waits until pid waits for mode on recovery_control behind blocker.
func waitForLock(t *testing.T, admin *pgxpool.Pool, pid uint32, mode string, blocker uint32) {
	t.Helper()
	ctx := context.Background()
	for deadline := time.Now().Add(10 * time.Second); time.Now().Before(deadline); time.Sleep(10 * time.Millisecond) {
		var waiting bool
		if err := admin.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM pg_locks WHERE pid=$1 AND locktype='relation' AND relation='recovery.recovery_control'::regclass AND mode=$2 AND NOT granted) AND $3::int = ANY(pg_blocking_pids($1))`, int64(pid), mode, int64(blocker)).Scan(&waiting); err != nil {
			t.Fatal(err)
		}
		if waiting {
			return
		}
	}
	t.Fatalf("backend %d never waited for %s on the recovery control table behind %d", pid, mode, blocker)
}

type activationResult struct {
	epoch int64
	err   error
}

// activate starts a cutover on its own connection and returns its pid and result.
func activate(t *testing.T, pool *pgxpool.Pool, sql string, args ...any) (uint32, <-chan activationResult) {
	t.Helper()
	s := dedicated(t, pool)
	done := make(chan activationResult, 1)
	go func() {
		var r activationResult
		r.err = s.conn.QueryRow(context.Background(), sql, args...).Scan(&r.epoch)
		done <- r
	}()
	return s.pid, done
}

func wait(t *testing.T, done <-chan activationResult) activationResult {
	t.Helper()
	select {
	case r := <-done:
		return r
	case <-time.After(10 * time.Second):
		t.Fatal("cutover did not finish")
		return activationResult{}
	}
}

func refusedWith(err error, code string) bool {
	var pgError *pgconn.PgError
	return errors.As(err, &pgError) && pgError.Code == code
}

// A cutover through every registered activation function waits on the control
// table for a guarded transaction in flight and runs once it has ended.
func TestActivateWaitsForOpenGuardedTransaction(t *testing.T) {
	f := newFenceDatabase(t)
	ctx := context.Background()
	for i, c := range []struct {
		name string
		pool *pgxpool.Pool
		sql  string
	}{
		{"activate_fenced_v2", f.operator, `SELECT recovery.activate_fenced_v2($1,$2)`},
		{"activate", f.admin, `SELECT recovery.activate($1,$2)`},
	} {
		t.Run(c.name, func(t *testing.T) {
			epoch, region := f.authority(t)
			proposal := "proposal-" + strings.ReplaceAll(c.name, "_", "-")
			f.propose(t, proposal, int64(i)+2)
			tx, guardPID := guarded(t, f.guard, epoch, region)
			activationPID, done := activate(t, c.pool, c.sql, proposal, f.actor)
			waitForLock(t, f.admin, activationPID, "AccessExclusiveLock", guardPID)
			select {
			case r := <-done:
				t.Fatalf("cutover passed a guarded transaction in flight: %d %v", r.epoch, r.err)
			case <-time.After(200 * time.Millisecond):
			}
			if err := tx.Commit(ctx); err != nil {
				t.Fatal(err)
			}
			r := wait(t, done)
			if r.err != nil || r.epoch != epoch+1 {
				t.Fatalf("cutover after the guarded transaction: %d %v", r.epoch, r.err)
			}
			if current, moved := f.authority(t); current != epoch+1 || moved == region {
				t.Fatalf("authority after cutover: %d %s", current, moved)
			}
		})
	}
}

// A guard at a superseded epoch is refused with 55000: after a cutover, while
// it waited behind one for longer than the former client cap, and when its
// snapshot predates the cutover.
func TestStaleEpochIsRefused(t *testing.T) {
	f := newFenceDatabase(t)
	ctx := context.Background()
	epoch, region := f.authority(t)

	t.Run("guard waiting behind a cutover", func(t *testing.T) {
		f.propose(t, "proposal-waiting", 2)
		open, openPID := guarded(t, f.guard, epoch, region)
		activationPID, done := activate(t, f.operator, `SELECT recovery.activate_fenced_v2($1,$2)`, "proposal-waiting", f.actor)
		waitForLock(t, f.admin, activationPID, "AccessExclusiveLock", openPID)
		late := dedicated(t, f.guard)
		guard, err := queue.NewEpochGuard("recovery", epoch, region)
		if err != nil {
			t.Fatal(err)
		}
		refused := make(chan error, 1)
		started := time.Now()
		go func() {
			tx, err := late.conn.Begin(ctx)
			if err != nil {
				refused <- err
				return
			}
			defer func() { _ = tx.Rollback(context.Background()) }()
			refused <- guard.Assert(ctx, tx)
		}()
		waitForLock(t, f.admin, late.pid, "AccessShareLock", activationPID)
		time.Sleep(300*time.Millisecond - time.Since(started))
		if err = open.Commit(ctx); err != nil {
			t.Fatal(err)
		}
		if r := wait(t, done); r.err != nil || r.epoch != epoch+1 {
			t.Fatalf("cutover: %d %v", r.epoch, r.err)
		}
		select {
		case err = <-refused:
		case <-time.After(10 * time.Second):
			t.Fatal("guard waiting behind the cutover never returned")
		}
		if !refusedWith(err, "55000") {
			t.Fatalf("guard waiting behind a cutover must be refused with 55000 after %s: %v", time.Since(started), err)
		}
	})

	t.Run("guard after a cutover", func(t *testing.T) {
		current, currentRegion := f.authority(t)
		if current != epoch+1 {
			t.Fatalf("authority %d", current)
		}
		for _, stale := range []struct {
			epoch  int64
			region string
		}{{epoch, region}, {epoch, currentRegion}, {current, region}} {
			guard, err := queue.NewEpochGuard("recovery", stale.epoch, stale.region)
			if err != nil {
				t.Fatal(err)
			}
			tx, err := f.guard.Begin(ctx)
			if err != nil {
				t.Fatal(err)
			}
			err = guard.Assert(ctx, tx)
			_ = tx.Rollback(ctx)
			if !refusedWith(err, "55000") {
				t.Fatalf("stale authority %d/%s: %v", stale.epoch, stale.region, err)
			}
		}
	})

	t.Run("snapshot older than a cutover", func(t *testing.T) {
		current, currentRegion := f.authority(t)
		f.propose(t, "proposal-snapshot", 3)
		tx, err := f.guard.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead})
		if err != nil {
			t.Fatal(err)
		}
		defer func() { _ = tx.Rollback(context.Background()) }()
		if _, err = tx.Exec(ctx, `SELECT 1`); err != nil {
			t.Fatal(err)
		}
		if r := wait(t, func() <-chan activationResult {
			_, done := activate(t, f.operator, `SELECT recovery.activate_fenced_v2($1,$2)`, "proposal-snapshot", f.actor)
			return done
		}()); r.err != nil || r.epoch != current+1 {
			t.Fatalf("cutover: %d %v", r.epoch, r.err)
		}
		guard, err := queue.NewEpochGuard("recovery", current, currentRegion)
		if err != nil {
			t.Fatal(err)
		}
		if err = guard.Assert(ctx, tx); !refusedWith(err, "55000") {
			t.Fatalf("guard whose snapshot predates the cutover: %v", err)
		}
	})
}

// The guard reads the control row without locking it: the guarded transaction
// holds ACCESS SHARE on the table, takes no transaction id, leaves no locker
// on the row and does not block a row lock taken by another session.
func TestGuardTakesNoRowLock(t *testing.T) {
	f := newFenceDatabase(t)
	ctx := context.Background()
	epoch, region := f.authority(t)
	var before string
	if err := f.admin.QueryRow(ctx, `SELECT xmax::text FROM recovery.recovery_control WHERE singleton`).Scan(&before); err != nil {
		t.Fatal(err)
	}
	tx, pid := guarded(t, f.guard, epoch, region)
	var unassigned bool
	if err := tx.QueryRow(ctx, `SELECT pg_current_xact_id_if_assigned() IS NULL`).Scan(&unassigned); err != nil || !unassigned {
		t.Fatalf("guarded transaction took a transaction id for the guard: %v", err)
	}
	var shared bool
	if err := f.admin.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM pg_locks WHERE pid=$1 AND locktype='relation' AND relation='recovery.recovery_control'::regclass AND mode='AccessShareLock' AND granted)`, int64(pid)).Scan(&shared); err != nil || !shared {
		t.Fatalf("guarded transaction must hold ACCESS SHARE on the control table: %v", err)
	}
	var after string
	if err := f.admin.QueryRow(ctx, `SELECT xmax::text FROM recovery.recovery_control WHERE singleton`).Scan(&after); err != nil || after != before {
		t.Fatalf("guard left a locker on the control row: xmax %s -> %s: %v", before, after, err)
	}
	other, err := f.admin.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = other.Rollback(context.Background()) }()
	if _, err = other.Exec(ctx, `SELECT 1 FROM recovery.recovery_control WHERE singleton FOR UPDATE NOWAIT`); err != nil {
		t.Fatalf("control row is locked by a guarded transaction: %v", err)
	}
	if err = other.Rollback(ctx); err != nil {
		t.Fatal(err)
	}
	if err = tx.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	readOnly, err := f.guard.BeginTx(ctx, pgx.TxOptions{AccessMode: pgx.ReadOnly})
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = readOnly.Rollback(context.Background()) }()
	guard, err := queue.NewEpochGuard("recovery", epoch, region)
	if err != nil {
		t.Fatal(err)
	}
	if err = guard.Assert(ctx, readOnly); err != nil {
		t.Fatalf("guard in a read-only transaction: %v", err)
	}
}

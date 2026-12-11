package queue

import (
	"context"
	"errors"
	"fmt"
	"math"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/shared/internal/testpostgres"
	"github.com/hibiken/asynq"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	goredis "github.com/redis/go-redis/v9"
)

// sharedTestRedisURL returns the already running Redis logical database named
// by SHARED_TEST_REDIS_URL, flushed before and after the test; the test fails
// immediately when it is unset or names no database (containers are never
// started).
func sharedTestRedisURL(t *testing.T) string {
	t.Helper()
	uri := os.Getenv("SHARED_TEST_REDIS_URL")
	if uri == "" {
		t.Fatal("SHARED_TEST_REDIS_URL is not set: point it at a running Redis logical database reserved for these tests (redis://:password@host:port/N); tests never start containers")
	}
	u, err := url.Parse(uri)
	if err != nil {
		t.Fatalf("parse SHARED_TEST_REDIS_URL: %v", err)
	}
	if db, convErr := strconv.Atoi(strings.Trim(u.Path, "/")); convErr != nil || db < 0 || db > 15 {
		t.Fatal("SHARED_TEST_REDIS_URL must name a logical database 0..15 reserved for these tests (redis://:password@host:port/N)")
	}
	opt, err := goredis.ParseURL(uri)
	if err != nil {
		t.Fatalf("parse SHARED_TEST_REDIS_URL: %v", err)
	}
	flush := func() {
		client := goredis.NewClient(opt)
		defer client.Close()
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		if err := client.FlushDB(ctx).Err(); err != nil {
			t.Errorf("flush SHARED_TEST_REDIS_URL: %v", err)
		}
	}
	flush()
	t.Cleanup(flush)
	return uri
}

func TestParseRedisConn(t *testing.T) {
	t.Parallel()
	opt, err := ParseRedisConn("redis://localhost:6379/3")
	if err != nil {
		t.Fatalf("ParseRedisConn: %v", err)
	}
	rc, ok := opt.(asynq.RedisClientOpt)
	if !ok {
		t.Fatalf("opt type = %T, want RedisClientOpt", opt)
	}
	if rc.Addr != "localhost:6379" {
		t.Errorf("Addr = %q, want localhost:6379", rc.Addr)
	}
	if rc.DB != 3 {
		t.Errorf("DB = %d, want 3", rc.DB)
	}
}

func TestParseRedisConnBad(t *testing.T) {
	t.Parallel()
	if _, err := ParseRedisConn("http://not-redis"); err == nil {
		t.Fatal("want error for non-redis uri")
	}
}

func TestServerDefaults(t *testing.T) {
	t.Parallel()
	// NewServer with a parseable URL must succeed and not panic; concurrency
	// defaulting is covered by construction (no enqueue needed).
	if _, err := NewServer("redis://localhost:6379/0", ServerOptions{}); err != nil {
		t.Fatalf("NewServer: %v", err)
	}
}

func TestServerWithQueuesAndConcurrency(t *testing.T) {
	t.Parallel()
	srv, err := NewServer("redis://localhost:6379/0", ServerOptions{
		Concurrency: 3,
		Queues:      map[string]int{"holder-enrichment": 6, "ranking-compute": 3},
	})
	if err != nil || srv == nil {
		t.Fatalf("NewServer: %v", err)
	}
}

func TestConstructorsBadURL(t *testing.T) {
	t.Parallel()
	if _, err := NewClient("http://bad"); err == nil {
		t.Error("NewClient bad url should error")
	}
	if _, err := NewInspector("http://bad"); err == nil {
		t.Error("NewInspector bad url should error")
	}
	if _, err := NewServer("http://bad", ServerOptions{}); err == nil {
		t.Error("NewServer bad url should error")
	}
}

func TestEnqueueIntegration(t *testing.T) {
	url := sharedTestRedisURL(t)

	client, err := NewClient(url)
	if err != nil {
		t.Fatalf("NewClient: %v", err)
	}
	defer client.Close()

	const qname = "holder-enrichment"
	task := asynq.NewTask("holder:enrich", []byte(`{"pool":"0xabc"}`))
	if _, err := client.Enqueue(task, asynq.Queue(qname)); err != nil {
		t.Fatalf("Enqueue: %v", err)
	}

	insp, err := NewInspector(url)
	if err != nil {
		t.Fatalf("NewInspector: %v", err)
	}
	defer insp.Close()

	qi, err := insp.GetQueueInfo(qname)
	if err != nil {
		t.Fatalf("GetQueueInfo: %v", err)
	}
	if qi.Pending < 1 {
		t.Fatalf("pending = %d, want >= 1", qi.Pending)
	}
}

func TestRecoveryEpochGuardChecksCommittedDatabaseState(t *testing.T) {
	dsn := os.Getenv("DELIVERY_TEST_DSN")
	parsed, err := testpostgres.ParseConfig(dsn)
	if err != nil {
		t.Fatal("private PostgreSQL fixture is required")
	}
	ctx := context.Background()
	pool, err := pgxpool.NewWithConfig(ctx, parsed)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	schema := fmt.Sprintf("kd_queue_epoch_%x", time.Now().UnixNano())
	quoted := pgx.Identifier{schema}.Sanitize()
	if _, err := pool.Exec(ctx, "CREATE SCHEMA "+quoted); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if _, err := pool.Exec(context.Background(), "DROP SCHEMA "+quoted+" CASCADE"); err != nil {
			t.Error(err)
		}
	})
	content, err := os.ReadFile(filepath.Join("..", "..", "..", "..", "deploy", "launchpad", "production", "recovery", "epoch.sql"))
	if err != nil {
		t.Fatal(err)
	}
	ddl, err := RenderEpochSQL(schema, string(content))
	if err != nil || strings.Contains(ddl, "__SCHEMA__") || !strings.Contains(ddl, quoted+".assert_epoch") {
		t.Fatalf("rendered recovery schema: %v", err)
	}
	if _, err := pool.Exec(ctx, ddl); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, "INSERT INTO "+quoted+".recovery_control(singleton,epoch,region,revision,checkpoint_sha256) VALUES(true,3,'region-primary',1,$1)", strings.Repeat("a", 64)); err != nil {
		t.Fatal(err)
	}
	guard, err := NewEpochGuard(schema, 3, "region-primary")
	if err != nil {
		t.Fatal(err)
	}
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if err := guard.Assert(ctx, tx); err != nil {
		t.Fatalf("matching recovery epoch: %v", err)
	}
	if err := tx.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	stale, err := NewEpochGuard(schema, 2, "region-primary")
	if err != nil {
		t.Fatal(err)
	}
	tx, err = pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = tx.Rollback(context.Background()) }()
	if err := stale.Assert(ctx, tx); err == nil {
		t.Fatal("stale recovery epoch admitted")
	} else {
		var pgError *pgconn.PgError
		if !errors.As(err, &pgError) || pgError.Code != "55000" {
			t.Fatalf("stale recovery epoch: %v", err)
		}
	}
	if err := (*EpochGuard)(nil).Assert(ctx, tx); err == nil {
		t.Fatal("missing recovery authority admitted")
	}
	if _, err := NewEpochGuard(schema, 0, "region-primary"); err == nil {
		t.Fatal("zero recovery epoch admitted")
	}
	if _, err := RenderEpochSQL(schema, "SELECT 1"); err == nil {
		t.Fatal("unbound recovery schema accepted")
	}
}

// fenceSchema renders epoch.sql into a private schema seeded at epoch 3 in
// region-primary and returns an administrative pool whose statement timeout
// bounds a guard that waits for a cutover.
func fenceSchema(t *testing.T) (*pgxpool.Pool, string) {
	t.Helper()
	parsed, err := testpostgres.ParseConfig(os.Getenv("DELIVERY_TEST_DSN"))
	if err != nil {
		t.Fatal("private PostgreSQL fixture is required")
	}
	parsed.ConnConfig.RuntimeParams["statement_timeout"] = "5000"
	ctx := context.Background()
	pool, err := pgxpool.NewWithConfig(ctx, parsed)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	schema := fmt.Sprintf("kd_queue_fence_%x", time.Now().UnixNano())
	quoted := pgx.Identifier{schema}.Sanitize()
	content, err := os.ReadFile(filepath.Join("..", "..", "..", "..", "deploy", "launchpad", "production", "recovery", "epoch.sql"))
	if err != nil {
		t.Fatal(err)
	}
	ddl, err := RenderEpochSQL(schema, string(content))
	if err != nil {
		t.Fatal(err)
	}
	if _, err = pool.Exec(ctx, "CREATE SCHEMA "+quoted); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if _, err := pool.Exec(context.Background(), "DROP SCHEMA "+quoted+" CASCADE"); err != nil {
			t.Error(err)
		}
	})
	if _, err = pool.Exec(ctx, ddl); err != nil {
		t.Fatal(err)
	}
	if _, err = pool.Exec(ctx, "INSERT INTO "+quoted+".recovery_control(singleton,epoch,region,revision,checkpoint_sha256) VALUES(true,3,'region-primary',1,$1)", strings.Repeat("a", 64)); err != nil {
		t.Fatal(err)
	}
	return pool, schema
}

// fencePropose records a validated proposal with its verified broker fence and
// fresh v3 validation for the next cutover, acting as the session principal.
func fencePropose(t *testing.T, pool *pgxpool.Pool, schema, id string, revision int64) {
	t.Helper()
	s := pgx.Identifier{schema}.Sanitize()
	if _, err := pool.Exec(context.Background(), `INSERT INTO `+s+`.recovery_proposals(proposal_id,expected_epoch,next_region,revision,checkpoint_sha256,fence_proof_sha256,state,actor)
SELECT $1,c.epoch,CASE WHEN c.region='region-primary' THEN 'region-standby' ELSE 'region-primary' END,$2,repeat('c',64),repeat('b',64),'validated',session_user FROM `+s+`.recovery_control c WHERE c.singleton`, id, revision); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(context.Background(), `INSERT INTO `+s+`.recovery_broker_fences(proposal_id,expected_epoch,region,revision,actor,configuration_sha256,state,proof_sha256,evidence,verified_at)
SELECT $1,c.epoch,c.region,$2,session_user,repeat('d',64),'verified',repeat('b',64),'{}'::jsonb,clock_timestamp()-interval '1 second' FROM `+s+`.recovery_control c WHERE c.singleton`, id, revision); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(context.Background(), `INSERT INTO `+s+`.recovery_validations_v3(proposal_id,observation_sha256,scenarios_sha256,actor,valid_until) VALUES($1,repeat('e',64),repeat('f',64),session_user,clock_timestamp()+interval '2 minutes')`, id); err != nil {
		t.Fatal(err)
	}
}

func fenceAuthority(t *testing.T, pool *pgxpool.Pool, schema string) (int64, string) {
	t.Helper()
	var epoch int64
	var region string
	if err := pool.QueryRow(context.Background(), "SELECT epoch,region FROM "+pgx.Identifier{schema}.Sanitize()+".recovery_control WHERE singleton").Scan(&epoch, &region); err != nil {
		t.Fatal(err)
	}
	return epoch, region
}

func fenceConn(t *testing.T, pool *pgxpool.Pool) (*pgxpool.Conn, uint32) {
	t.Helper()
	conn, err := pool.Acquire(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(conn.Release)
	return conn, conn.Conn().PgConn().PID()
}

// fenceGuarded opens a transaction on its own connection and runs the guard.
func fenceGuarded(t *testing.T, pool *pgxpool.Pool, schema string, epoch int64, region string) (pgx.Tx, uint32) {
	t.Helper()
	conn, pid := fenceConn(t, pool)
	tx, err := conn.Begin(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = tx.Rollback(context.Background()) })
	guard, err := NewEpochGuard(schema, epoch, region)
	if err != nil {
		t.Fatal(err)
	}
	if err = guard.Assert(context.Background(), tx); err != nil {
		t.Fatalf("guard at the current authority: %v", err)
	}
	return tx, pid
}

// fenceWaitForLock waits until pid waits for mode on the control table behind blocker.
func fenceWaitForLock(t *testing.T, pool *pgxpool.Pool, schema string, pid uint32, mode string, blocker uint32) {
	t.Helper()
	table := pgx.Identifier{schema, "recovery_control"}.Sanitize()
	for deadline := time.Now().Add(10 * time.Second); time.Now().Before(deadline); time.Sleep(10 * time.Millisecond) {
		var waiting bool
		if err := pool.QueryRow(context.Background(), `SELECT EXISTS(SELECT 1 FROM pg_locks WHERE pid=$1 AND locktype='relation' AND relation=$2::regclass AND mode=$3 AND NOT granted) AND $4::int = ANY(pg_blocking_pids($1))`, int64(pid), table, mode, int64(blocker)).Scan(&waiting); err != nil {
			t.Fatal(err)
		}
		if waiting {
			return
		}
	}
	t.Fatalf("backend %d never waited for %s on the control table behind %d", pid, mode, blocker)
}

type fenceActivation struct {
	epoch int64
	err   error
}

func fenceActivate(t *testing.T, pool *pgxpool.Pool, sql string, args ...any) (uint32, <-chan fenceActivation) {
	t.Helper()
	conn, pid := fenceConn(t, pool)
	done := make(chan fenceActivation, 1)
	go func() {
		var r fenceActivation
		r.err = conn.QueryRow(context.Background(), sql, args...).Scan(&r.epoch)
		done <- r
	}()
	return pid, done
}

func fenceWait(t *testing.T, done <-chan fenceActivation) fenceActivation {
	t.Helper()
	select {
	case r := <-done:
		return r
	case <-time.After(10 * time.Second):
		t.Fatal("cutover did not finish")
		return fenceActivation{}
	}
}

func fenceRefused(err error) bool {
	var pgError *pgconn.PgError
	return errors.As(err, &pgError) && pgError.Code == "55000"
}

// Every activation function waits on the control table for a guarded
// transaction in flight and runs once it has ended.
func TestActivateWaitsForOpenGuardedTransaction(t *testing.T) {
	pool, schema := fenceSchema(t)
	s := pgx.Identifier{schema}.Sanitize()
	ctx := context.Background()
	for i, c := range []struct{ name, sql string }{
		{"activate_fenced_v3", "SELECT " + s + ".activate_fenced_v3($1,repeat('e',64),repeat('f',64))"},
		{"activate_fenced_v2", "SELECT " + s + ".activate_fenced_v2($1,session_user::text)"},
		{"activate", "SELECT " + s + ".activate($1,session_user::text)"},
	} {
		t.Run(c.name, func(t *testing.T) {
			epoch, region := fenceAuthority(t, pool, schema)
			proposal := "proposal-" + strings.ReplaceAll(c.name, "_", "-")
			fencePropose(t, pool, schema, proposal, int64(i)+2)
			tx, guardPID := fenceGuarded(t, pool, schema, epoch, region)
			started := time.Now()
			activationPID, done := fenceActivate(t, pool, c.sql, proposal)
			fenceWaitForLock(t, pool, schema, activationPID, "AccessExclusiveLock", guardPID)
			select {
			case r := <-done:
				t.Fatalf("cutover passed a guarded transaction in flight: %d %v", r.epoch, r.err)
			case <-time.After(200 * time.Millisecond):
			}
			// The hold stays well below the activation's one-second lock bound.
			if waited := time.Since(started); waited >= 900*time.Millisecond {
				t.Fatalf("guarded transaction held %s, near the activation's one-second lock bound", waited)
			}
			if err := tx.Commit(ctx); err != nil {
				t.Fatal(err)
			}
			if r := fenceWait(t, done); r.err != nil || r.epoch != epoch+1 {
				t.Fatalf("cutover after the guarded transaction: %d %v", r.epoch, r.err)
			}
			if current, moved := fenceAuthority(t, pool, schema); current != epoch+1 || moved == region {
				t.Fatalf("authority after cutover: %d %s", current, moved)
			}
		})
	}
}

// A guard at a superseded epoch is refused with 55000: while it waited behind
// a cutover for longer than the former 150 ms client cap, after the cutover,
// and when its transaction snapshot predates the cutover.
func TestStaleEpochIsRefused(t *testing.T) {
	pool, schema := fenceSchema(t)
	s := pgx.Identifier{schema}.Sanitize()
	ctx := context.Background()
	epoch, region := fenceAuthority(t, pool, schema)

	t.Run("guard waiting behind a cutover", func(t *testing.T) {
		fencePropose(t, pool, schema, "proposal-waiting", 2)
		open, openPID := fenceGuarded(t, pool, schema, epoch, region)
		activationPID, done := fenceActivate(t, pool, "SELECT "+s+".activate_fenced_v3($1,repeat('e',64),repeat('f',64))", "proposal-waiting")
		fenceWaitForLock(t, pool, schema, activationPID, "AccessExclusiveLock", openPID)
		late, latePID := fenceConn(t, pool)
		guard, err := NewEpochGuard(schema, epoch, region)
		if err != nil {
			t.Fatal(err)
		}
		refused := make(chan error, 1)
		started := time.Now()
		go func() {
			tx, err := late.Begin(ctx)
			if err != nil {
				refused <- err
				return
			}
			defer func() { _ = tx.Rollback(context.Background()) }()
			refused <- guard.Assert(ctx, tx)
		}()
		fenceWaitForLock(t, pool, schema, latePID, "AccessShareLock", activationPID)
		time.Sleep(300*time.Millisecond - time.Since(started))
		if err = open.Commit(ctx); err != nil {
			t.Fatal(err)
		}
		if r := fenceWait(t, done); r.err != nil || r.epoch != epoch+1 {
			t.Fatalf("cutover: %d %v", r.epoch, r.err)
		}
		select {
		case err = <-refused:
		case <-time.After(10 * time.Second):
			t.Fatal("guard waiting behind the cutover never returned")
		}
		if !fenceRefused(err) {
			t.Fatalf("guard waiting behind a cutover must be refused with 55000 after %s: %v", time.Since(started), err)
		}
	})

	t.Run("guard after a cutover", func(t *testing.T) {
		current, currentRegion := fenceAuthority(t, pool, schema)
		if current != epoch+1 {
			t.Fatalf("authority %d", current)
		}
		for _, stale := range []struct {
			epoch  int64
			region string
		}{{epoch, region}, {epoch, currentRegion}, {current, region}} {
			guard, err := NewEpochGuard(schema, stale.epoch, stale.region)
			if err != nil {
				t.Fatal(err)
			}
			tx, err := pool.Begin(ctx)
			if err != nil {
				t.Fatal(err)
			}
			err = guard.Assert(ctx, tx)
			_ = tx.Rollback(ctx)
			if !fenceRefused(err) {
				t.Fatalf("stale authority %d/%s: %v", stale.epoch, stale.region, err)
			}
		}
	})

	t.Run("snapshot older than a cutover", func(t *testing.T) {
		current, currentRegion := fenceAuthority(t, pool, schema)
		fencePropose(t, pool, schema, "proposal-snapshot", 3)
		tx, err := pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead})
		if err != nil {
			t.Fatal(err)
		}
		defer func() { _ = tx.Rollback(context.Background()) }()
		if _, err = tx.Exec(ctx, "SELECT 1"); err != nil {
			t.Fatal(err)
		}
		_, done := fenceActivate(t, pool, "SELECT "+s+".activate_fenced_v3($1,repeat('e',64),repeat('f',64))", "proposal-snapshot")
		if r := fenceWait(t, done); r.err != nil || r.epoch != current+1 {
			t.Fatalf("cutover: %d %v", r.epoch, r.err)
		}
		guard, err := NewEpochGuard(schema, current, currentRegion)
		if err != nil {
			t.Fatal(err)
		}
		if err = guard.Assert(ctx, tx); !fenceRefused(err) {
			t.Fatalf("guard whose snapshot predates the cutover: %v", err)
		}
	})
}

// The guard reads the control row without locking it: the guarded transaction
// holds ACCESS SHARE on the table, takes no transaction id, leaves no locker on
// the row and does not block a row lock taken by another session.
func TestGuardTakesNoRowLock(t *testing.T) {
	pool, schema := fenceSchema(t)
	table := pgx.Identifier{schema, "recovery_control"}.Sanitize()
	ctx := context.Background()
	epoch, region := fenceAuthority(t, pool, schema)
	var before string
	if err := pool.QueryRow(ctx, "SELECT xmax::text FROM "+table+" WHERE singleton").Scan(&before); err != nil {
		t.Fatal(err)
	}
	tx, pid := fenceGuarded(t, pool, schema, epoch, region)
	var unassigned bool
	if err := tx.QueryRow(ctx, "SELECT pg_current_xact_id_if_assigned() IS NULL").Scan(&unassigned); err != nil || !unassigned {
		t.Fatalf("guarded transaction took a transaction id for the guard: %v", err)
	}
	var shared bool
	if err := pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM pg_locks WHERE pid=$1 AND locktype='relation' AND relation=$2::regclass AND mode='AccessShareLock' AND granted)`, int64(pid), table).Scan(&shared); err != nil || !shared {
		t.Fatalf("guarded transaction must hold ACCESS SHARE on the control table: %v", err)
	}
	var after string
	if err := pool.QueryRow(ctx, "SELECT xmax::text FROM "+table+" WHERE singleton").Scan(&after); err != nil || after != before {
		t.Fatalf("guard left a locker on the control row: xmax %s -> %s: %v", before, after, err)
	}
	other, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = other.Rollback(context.Background()) }()
	if _, err = other.Exec(ctx, "SELECT 1 FROM "+table+" WHERE singleton FOR UPDATE NOWAIT"); err != nil {
		t.Fatalf("control row is locked by a guarded transaction: %v", err)
	}
	if err = other.Rollback(ctx); err != nil {
		t.Fatal(err)
	}
	if err = tx.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	readOnly, err := pool.BeginTx(ctx, pgx.TxOptions{AccessMode: pgx.ReadOnly})
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = readOnly.Rollback(context.Background()) }()
	guard, err := NewEpochGuard(schema, epoch, region)
	if err != nil {
		t.Fatal(err)
	}
	if err = guard.Assert(ctx, readOnly); err != nil {
		t.Fatalf("guard in a read-only transaction: %v", err)
	}
}

func TestParseStatementTimeout(t *testing.T) {
	t.Parallel()
	for value, want := range map[string]time.Duration{
		"350": 350 * time.Millisecond, "5000": 5 * time.Second, "5s": 5 * time.Second, "2min": 2 * time.Minute,
		"250ms": 250 * time.Millisecond, "1h": time.Hour, "0": 0, "": 0, "-5": 0, "5 parsecs": 0, "999999999999999d": time.Duration(math.MaxInt32) * time.Millisecond,
		// Fractional values, exponents, spacing and integer bases as PostgreSQL
		// accepts them; the result is rounded to whole milliseconds.
		"1.5s": 1500 * time.Millisecond, "0.5min": 30 * time.Second, "2000": 2 * time.Second, ".5s": 500 * time.Millisecond,
		"1.5": 2 * time.Millisecond, "2.5": 2 * time.Millisecond, "1e3": time.Second, "1.5e1s": 15 * time.Second, " 5 s ": 5 * time.Second,
		"+7ms": 7 * time.Millisecond, "1500us": 2 * time.Millisecond, "0x10": 16 * time.Millisecond, "010": 8 * time.Millisecond,
		"0.1min": 6 * time.Second, "1.25h": 75 * time.Minute, "0.5d": 12 * time.Hour,
		// Unreadable, disabled or rejected values carry no bound.
		"250us": 0, "1.5S": 0, "1.5 s s": 0, "s": 0, "1.": time.Millisecond, "1e": 0, "08": 0, "0x": 0, "nan": 0, "inf": 0, "1e400": 0, "-1.5s": 0, "1,5s": 0,
		"08.5": 0, "+.5s": 0, "0x1.8s": 1500 * time.Millisecond, "010.5": 10 * time.Millisecond, "0x1.8p1": 3 * time.Millisecond, "99999999999999999999": time.Duration(math.MaxInt32) * time.Millisecond,
	} {
		if got := parseStatementTimeout(value); got != want {
			t.Errorf("parseStatementTimeout(%q) = %s, want %s", value, got, want)
		}
	}
}

// fenceCode reports whether err carries a PostgreSQL error with code.
func fenceCode(err error, code string) bool {
	var pgError *pgconn.PgError
	return errors.As(err, &pgError) && pgError.Code == code
}

// fenceDedicated opens a connection with the pool's settings outside the
// pool, so a test that needs more sessions than the pool holds never waits on
// the pool.
func fenceDedicated(t *testing.T, pool *pgxpool.Pool) (*pgx.Conn, uint32) {
	t.Helper()
	conn, err := pgx.ConnectConfig(context.Background(), pool.Config().ConnConfig.Copy())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = conn.Close(context.Background()) })
	return conn, conn.PgConn().PID()
}

// fenceWaitForQueue waits until every pid waits for ACCESS SHARE on the
// control table behind blocker.
func fenceWaitForQueue(t *testing.T, pool *pgxpool.Pool, schema string, pids []uint32, blocker uint32) {
	t.Helper()
	table := pgx.Identifier{schema, "recovery_control"}.Sanitize()
	ids := make([]int64, 0, len(pids))
	for _, pid := range pids {
		ids = append(ids, int64(pid))
	}
	for deadline := time.Now().Add(10 * time.Second); time.Now().Before(deadline); time.Sleep(5 * time.Millisecond) {
		var waiting int
		if err := pool.QueryRow(context.Background(), `SELECT count(*) FROM pg_locks WHERE pid=ANY($1::int4[]) AND locktype='relation' AND relation=$2::regclass AND mode='AccessShareLock' AND NOT granted AND $3::int = ANY(pg_blocking_pids(pid))`, ids, table, int64(blocker)).Scan(&waiting); err != nil {
			t.Fatal(err)
		}
		if waiting == len(pids) {
			return
		}
	}
	t.Fatalf("guards %v never all waited for ACCESS SHARE on the control table behind %d", pids, blocker)
}

// An activation that cannot take the control table lock within its one-second
// bound fails with 55P03 and changes nothing, while the guarded transaction it
// waited for stays open three seconds; guards that queued behind it are
// admitted once it gives up, and the retried activation then succeeds.
func TestActivationLockWaitIsBounded(t *testing.T) {
	pool, schema := fenceSchema(t)
	s := pgx.Identifier{schema}.Sanitize()
	ctx := context.Background()
	for i, c := range []struct{ name, sql string }{
		{"activate_fenced_v3", "SELECT " + s + ".activate_fenced_v3($1,repeat('e',64),repeat('f',64))"},
		{"activate_fenced_v2", "SELECT " + s + ".activate_fenced_v2($1,session_user::text)"},
		{"activate", "SELECT " + s + ".activate($1,session_user::text)"},
	} {
		t.Run(c.name, func(t *testing.T) {
			epoch, region := fenceAuthority(t, pool, schema)
			proposal := "bounded-" + strings.ReplaceAll(c.name, "_", "-")
			fencePropose(t, pool, schema, proposal, int64(i)+2)
			guards := make([]*pgx.Conn, 10)
			pids := make([]uint32, len(guards))
			for j := range guards {
				guards[j], pids[j] = fenceDedicated(t, pool)
			}
			guard, err := NewEpochGuard(schema, epoch, region)
			if err != nil {
				t.Fatal(err)
			}
			tx, holderPID := fenceGuarded(t, pool, schema, epoch, region)
			held := time.Now()
			// Sessions in use are closed only after the release and every guard returned.
			var background sync.WaitGroup
			t.Cleanup(background.Wait)
			released := make(chan error, 1)
			background.Add(1)
			time.AfterFunc(3*time.Second, func() {
				defer background.Done()
				released <- tx.Commit(context.Background())
			})

			started := time.Now()
			activationPID, done := fenceActivate(t, pool, c.sql, proposal)
			fenceWaitForLock(t, pool, schema, activationPID, "AccessExclusiveLock", holderPID)
			type admission struct {
				wait time.Duration
				err  error
			}
			admitted := make(chan admission, len(guards))
			for _, conn := range guards {
				background.Add(1)
				go func(conn *pgx.Conn) {
					defer background.Done()
					began := time.Now()
					err := func() error {
						gtx, err := conn.Begin(ctx)
						if err != nil {
							return err
						}
						defer func() { _ = gtx.Rollback(context.Background()) }()
						return guard.Assert(ctx, gtx)
					}()
					admitted <- admission{time.Since(began), err}
				}(conn)
			}
			fenceWaitForQueue(t, pool, schema, pids, activationPID)
			r := fenceWait(t, done)
			if elapsed := time.Since(started); !fenceCode(r.err, "55P03") || elapsed >= 2*time.Second {
				t.Fatalf("activation behind a guarded transaction held 3s must fail with 55P03 within 2s; after %s: epoch %d, %v", elapsed, r.epoch, r.err)
			}
			for range guards {
				select {
				case a := <-admitted:
					if a.err != nil || a.wait >= 1500*time.Millisecond {
						t.Errorf("guard queued behind the activation: waited %s: %v", a.wait, a.err)
					}
				case <-time.After(10 * time.Second):
					t.Fatal("guard queued behind the activation never returned")
				}
			}
			if time.Since(held) >= 3*time.Second {
				t.Fatal("the guarded transaction ended before the activation and guards were checked")
			}
			unchanged := func() {
				t.Helper()
				var state string
				var audited int
				if err := pool.QueryRow(ctx, "SELECT p.state,(SELECT count(*) FROM "+s+".recovery_audit a WHERE a.proposal_id=p.proposal_id) FROM "+s+".recovery_proposals p WHERE p.proposal_id=$1", proposal).Scan(&state, &audited); err != nil || state != "validated" || audited != 0 {
					t.Fatalf("activation that timed out changed its proposal: %s, %d audit rows: %v", state, audited, err)
				}
				if current, currentRegion := fenceAuthority(t, pool, schema); current != epoch || currentRegion != region {
					t.Fatalf("activation that timed out moved the authority: %d %s", current, currentRegion)
				}
			}
			unchanged()
			select {
			case err = <-released:
				if err != nil {
					t.Fatal(err)
				}
			case <-time.After(10 * time.Second):
				t.Fatal("guarded transaction was not released")
			}
			unchanged()
			_, done = fenceActivate(t, pool, c.sql, proposal)
			if r := fenceWait(t, done); r.err != nil || r.epoch != epoch+1 {
				t.Fatalf("retried activation: %d %v", r.epoch, r.err)
			}
		})
	}
}

// A guard that runs out of time behind a held control table lock reports
// ErrGuardBusy and not ErrEpochRefused, whichever bound ended its wait, and
// keeps its cause; a stale epoch reports ErrEpochRefused and not ErrGuardBusy,
// with the database answer and the present refusal text.
func TestGuardBusyIsNotARefusal(t *testing.T) {
	pool, schema := fenceSchema(t)
	table := pgx.Identifier{schema, "recovery_control"}.Sanitize()
	ctx := context.Background()
	epoch, region := fenceAuthority(t, pool, schema)
	guard, err := NewEpochGuard(schema, epoch, region)
	if err != nil {
		t.Fatal(err)
	}
	holder, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = holder.Rollback(context.Background()) }()
	if _, err = holder.Exec(ctx, "LOCK TABLE "+table+" IN ACCESS EXCLUSIVE MODE"); err != nil {
		t.Fatal(err)
	}
	fractional := pool.Config().ConnConfig.Copy()
	fractional.RuntimeParams["statement_timeout"] = "0.3s"
	for _, c := range []struct {
		name   string
		config *pgx.ConnConfig
		setup  string
		limit  time.Duration
		cause  func(error) bool
	}{
		{"lock timeout", nil, "SET LOCAL lock_timeout = '200ms'", 0, func(err error) bool { return fenceCode(err, "55P03") }},
		{"statement timeout", nil, "SET LOCAL statement_timeout = '200ms'", 0, func(err error) bool { return fenceCode(err, "57014") }},
		{"context deadline", nil, "", 200 * time.Millisecond, func(err error) bool {
			return errors.Is(err, context.DeadlineExceeded) || fenceCode(err, "57014")
		}},
		{"fractional connection statement timeout", fractional, "", 0, func(err error) bool {
			return errors.Is(err, context.DeadlineExceeded) || fenceCode(err, "57014")
		}},
	} {
		t.Run(c.name, func(t *testing.T) {
			config := c.config
			if config == nil {
				config = pool.Config().ConnConfig.Copy()
			}
			conn, err := pgx.ConnectConfig(ctx, config)
			if err != nil {
				t.Fatal(err)
			}
			defer func() { _ = conn.Close(context.Background()) }()
			tx, err := conn.Begin(ctx)
			if err != nil {
				t.Fatal(err)
			}
			defer func() { _ = tx.Rollback(context.Background()) }()
			if c.setup != "" {
				if _, err = tx.Exec(ctx, c.setup); err != nil {
					t.Fatal(err)
				}
			}
			bounded, cancel := ctx, context.CancelFunc(func() {})
			if c.limit > 0 {
				bounded, cancel = context.WithTimeout(ctx, c.limit)
			}
			defer cancel()
			began := time.Now()
			err = guard.Assert(bounded, tx)
			if err == nil || !errors.Is(err, ErrGuardBusy) || errors.Is(err, ErrEpochRefused) || fenceRefused(err) || !c.cause(err) {
				t.Fatalf("guard that ran out of time behind a held table lock after %s: %v", time.Since(began), err)
			}
			if waited := time.Since(began); waited >= 2*time.Second {
				t.Fatalf("guard waited %s behind the held table lock", waited)
			}
		})
	}
	if err = holder.Rollback(ctx); err != nil {
		t.Fatal(err)
	}
	for _, stale := range []struct {
		epoch  int64
		region string
	}{{epoch - 1, region}, {epoch, "region-standby"}} {
		guard, err := NewEpochGuard(schema, stale.epoch, stale.region)
		if err != nil {
			t.Fatal(err)
		}
		tx, err := pool.Begin(ctx)
		if err != nil {
			t.Fatal(err)
		}
		err = guard.Assert(ctx, tx)
		_ = tx.Rollback(ctx)
		if err == nil || !errors.Is(err, ErrEpochRefused) || errors.Is(err, ErrGuardBusy) || !fenceRefused(err) ||
			!strings.HasPrefix(err.Error(), "queue: restoration epoch fence rejected: ") {
			t.Fatalf("stale authority %d/%s: %v", stale.epoch, stale.region, err)
		}
	}
}

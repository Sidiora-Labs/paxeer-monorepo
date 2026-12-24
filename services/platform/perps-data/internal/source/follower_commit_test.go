package source

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"fmt"
	"io"
	"net"
	"os"
	"os/exec"
	"os/user"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"testing"
	"time"

	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-data/internal/delivery"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-data/internal/store"
	"github.com/ethereum/go-ethereum/common"
)

// commitProbe is a tiny PostgreSQL-shaped driver used to verify the one
// transaction setting without requiring a service database.
type commitProbe struct {
	mu         sync.Mutex
	statements []string
	syncCommit string
}

func (p *commitProbe) Open(string) (driver.Conn, error) { return &commitProbeConn{p: p}, nil }

type commitProbeConn struct{ p *commitProbe }

func (c *commitProbeConn) Close() error { return nil }
func (c *commitProbeConn) Begin() (driver.Tx, error) {
	return c.BeginTx(context.Background(), driver.TxOptions{})
}
func (c *commitProbeConn) BeginTx(context.Context, driver.TxOptions) (driver.Tx, error) {
	return &commitProbeTx{conn: c}, nil
}
func (c *commitProbeConn) Prepare(string) (driver.Stmt, error) { return nil, driver.ErrSkip }
func (c *commitProbeConn) ExecContext(_ context.Context, query string, _ []driver.NamedValue) (driver.Result, error) {
	c.p.mu.Lock()
	defer c.p.mu.Unlock()
	c.p.statements = append(c.p.statements, query)
	if strings.HasPrefix(strings.ToUpper(strings.TrimSpace(query)), "SET LOCAL SYNCHRONOUS_COMMIT") {
		c.p.syncCommit = "off"
	}
	return driver.RowsAffected(1), nil
}
func (c *commitProbeConn) QueryContext(_ context.Context, query string, _ []driver.NamedValue) (driver.Rows, error) {
	if strings.EqualFold(strings.TrimSpace(query), "SHOW synchronous_commit") {
		c.p.mu.Lock()
		value := c.p.syncCommit
		c.p.mu.Unlock()
		return &commitProbeRows{value: value}, nil
	}
	return &emptyProbeRows{}, nil
}

type commitProbeTx struct{ conn *commitProbeConn }

func (t *commitProbeTx) Commit() error {
	t.conn.p.mu.Lock()
	t.conn.p.syncCommit = "on"
	t.conn.p.mu.Unlock()
	return nil
}
func (t *commitProbeTx) Rollback() error { return nil }

type commitProbeRows struct {
	done  bool
	value string
}

type emptyProbeRows struct{}

func (*emptyProbeRows) Columns() []string         { return []string{"empty"} }
func (*emptyProbeRows) Close() error              { return nil }
func (*emptyProbeRows) Next([]driver.Value) error { return io.EOF }

func (r *commitProbeRows) Columns() []string { return []string{"synchronous_commit"} }
func (r *commitProbeRows) Close() error      { return nil }
func (r *commitProbeRows) Next(dest []driver.Value) error {
	if r.done {
		return io.EOF
	}
	r.done = true
	dest[0] = r.value
	return nil
}

func TestCommitUsesLocalAsyncCommitAndRestoresConnection(t *testing.T) {
	probe := &commitProbe{syncCommit: "on"}
	driverName := "follower-commit-probe"
	sql.Register(driverName, probe)
	db, err := sql.Open(driverName, "")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	db.SetMaxOpenConns(1)

	f := &Follower{opts: FollowerOptions{
		DB:      db,
		Write:   func(context.Context, *sql.Tx, *Block) error { return nil },
		Rebuild: func(context.Context, *sql.Tx, Affected) error { return nil },
	}}
	block := &Block{Number: 7, Hash: common.HexToHash("0x07"), ParentHash: common.HexToHash("0x06"), Time: time.Unix(7, 0).UTC(), Proposer: "probe", TxCount: 1}
	if err := f.commit(context.Background(), block); err != nil {
		t.Fatal(err)
	}
	var setting string
	if err := db.QueryRow("SHOW synchronous_commit").Scan(&setting); err != nil {
		t.Fatal(err)
	}
	if setting != "on" {
		t.Fatalf("next transaction synchronous_commit=%q, want on", setting)
	}
	probe.mu.Lock()
	defer probe.mu.Unlock()
	if len(probe.statements) == 0 || !strings.EqualFold(strings.TrimSpace(probe.statements[0]), "SET LOCAL synchronous_commit = off") {
		t.Fatalf("first block statement=%q, want local synchronous_commit off", probe.statements)
	}
}

func TestClaimDoesNotChangeSynchronousCommit(t *testing.T) {
	probe := &commitProbe{syncCommit: "on"}
	driverName := "follower-claim-probe"
	sql.Register(driverName, probe)
	db, err := sql.Open(driverName, "")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	outbox, err := delivery.NewStore(db, "perps", delivery.Policy{Subjects: map[string]bool{"perps.125.7.fill": true}, EventTypes: map[string]bool{"fill": true}})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := outbox.Claim(context.Background(), "claim-probe", 1, time.Second); err != nil {
		t.Fatal(err)
	}
	probe.mu.Lock()
	defer probe.mu.Unlock()
	for _, statement := range probe.statements {
		if strings.Contains(strings.ToLower(statement), "synchronous_commit") {
			t.Fatalf("claim changed synchronous_commit with statement %q", statement)
		}
	}
}

type privatePostgres struct {
	data, log, dsn, bin string
	runAs               *syscall.Credential
	port                int
	started             bool
}

func newPrivatePostgres(t *testing.T) *privatePostgres {
	t.Helper()
	bins, err := filepath.Glob("/usr/lib/postgresql/*/bin/initdb")
	if err != nil || len(bins) == 0 {
		t.Skipf("private PostgreSQL binaries absent: %v", err)
	}
	dir := t.TempDir()
	p := &privatePostgres{data: filepath.Join(dir, "data"), log: filepath.Join(dir, "postgres.log"), bin: filepath.Dir(bins[len(bins)-1])}
	if os.Geteuid() == 0 {
		account, err := user.Lookup("postgres")
		if err != nil {
			t.Skipf("postgres service account absent: %v", err)
		}
		uid, _ := strconv.ParseUint(account.Uid, 10, 32)
		gid, _ := strconv.ParseUint(account.Gid, 10, 32)
		p.runAs = &syscall.Credential{Uid: uint32(uid), Gid: uint32(gid)}
		if err := os.Chown(dir, int(uid), int(gid)); err != nil {
			t.Fatal(err)
		}
	}
	if err := p.command("initdb", "-D", p.data, "-A", "trust", "-U", "postgres", "--no-locale"); err != nil {
		t.Fatal(err)
	}
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	port := listener.Addr().(*net.TCPAddr).Port
	_ = listener.Close()
	p.port = port
	p.dsn = fmt.Sprintf("postgres://postgres@127.0.0.1:%d/postgres?sslmode=disable", port)
	p.start(t, port)
	t.Cleanup(func() { p.stop() })
	return p
}

func (p *privatePostgres) command(name string, args ...string) error {
	cmd := exec.Command(filepath.Join(p.bin, name), args...)
	cmd.Env = []string{"PATH=/usr/bin:/bin", "LANG=C", "HOME=" + filepath.Dir(p.data)}
	if p.runAs != nil {
		cmd.SysProcAttr = &syscall.SysProcAttr{Credential: p.runAs}
	}
	out, err := cmd.CombinedOutput()
	if err != nil {
		return fmt.Errorf("%s: %w: %s", name, err, out)
	}
	return nil
}

func (p *privatePostgres) start(t *testing.T, port int) {
	t.Helper()
	options := fmt.Sprintf("-h 127.0.0.1 -p %d -k %s -F -c max_connections=20 -c wal_writer_delay=10s", port, filepath.Dir(p.data))
	if err := p.command("pg_ctl", "-D", p.data, "-l", p.log, "-o", options, "-w", "-t", "15", "start"); err != nil {
		t.Fatal(err)
	}
	p.started = true
}

func (p *privatePostgres) stop() {
	if p.started {
		_ = p.command("pg_ctl", "-D", p.data, "-m", "immediate", "-w", "-t", "15", "stop")
		p.started = false
	}
}

func (p *privatePostgres) restart(t *testing.T) {
	t.Helper()
	p.stop()
	p.start(t, p.port)
}

func TestFollowerCrashKeepsBlockAndCursorAtomic(t *testing.T) {
	p := newPrivatePostgres(t)
	db, err := store.Open(p.dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if _, err := db.Exec(`CREATE TABLE blocks(height bigint PRIMARY KEY, payload text NOT NULL); CREATE TABLE cursors(height bigint NOT NULL);`); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec("INSERT INTO blocks VALUES(1,'block-1'); INSERT INTO cursors VALUES(1)"); err != nil {
		t.Fatal(err)
	}
	tx, err := db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	if _, err := tx.Exec("SET LOCAL synchronous_commit = off"); err != nil {
		t.Fatal(err)
	}
	if _, err := tx.Exec("INSERT INTO blocks VALUES(2,'block-2'); INSERT INTO cursors VALUES(2)"); err != nil {
		t.Fatal(err)
	}
	if err := tx.Commit(); err != nil {
		t.Fatal(err)
	}
	db.Close()
	if err := p.command("pg_ctl", "-D", p.data, "-m", "immediate", "-w", "-t", "15", "stop"); err != nil {
		t.Fatal(err)
	}
	p.started = false
	p.restart(t)
	db, err = store.Open(p.dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	var cursor int64
	if err := db.QueryRow("SELECT height FROM cursors").Scan(&cursor); err != nil {
		t.Fatal(err)
	}
	var blocks int
	if err := db.QueryRow("SELECT count(*) FROM blocks WHERE height <= $1", cursor).Scan(&blocks); err != nil {
		t.Fatal(err)
	}
	if (cursor != 1 && cursor != 2) || int(cursor) != blocks {
		t.Fatalf("cursor=%d, complete blocks=%d after crash", cursor, blocks)
	}
}

func TestFollowerCrashAfterClaimKeepsBlockAndOutbox(t *testing.T) {
	p := newPrivatePostgres(t)
	db, err := store.Open(p.dsn)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`CREATE TABLE blocks(height bigint PRIMARY KEY); CREATE TABLE outbox(event_id text PRIMARY KEY, block_height bigint NOT NULL, state text NOT NULL);`); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec("INSERT INTO blocks VALUES (1); INSERT INTO outbox VALUES ('event-1',1,'pending')"); err != nil {
		t.Fatal(err)
	}
	tx, err := db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	if _, err := tx.Exec("UPDATE outbox SET state='claimed' WHERE event_id='event-1'"); err != nil {
		t.Fatal(err)
	}
	if err := tx.Commit(); err != nil {
		t.Fatal(err)
	}
	db.Close()
	if err := p.command("pg_ctl", "-D", p.data, "-m", "immediate", "-w", "-t", "15", "stop"); err != nil {
		t.Fatal(err)
	}
	p.started = false
	p.restart(t)
	db, err = store.Open(p.dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	var count int
	if err := db.QueryRow("SELECT count(*) FROM outbox o JOIN blocks b ON b.height=o.block_height WHERE o.event_id='event-1'").Scan(&count); err != nil {
		t.Fatal(err)
	}
	var state string
	if err := db.QueryRow("SELECT state FROM outbox WHERE event_id='event-1'").Scan(&state); err != nil {
		t.Fatal(err)
	}
	if count != 1 || state != "claimed" {
		t.Fatalf("claimed event/block count=%d state=%q after crash, want 1/claimed", count, state)
	}
}

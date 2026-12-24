package source

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"errors"
	"io"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-data/internal/delivery"
	"github.com/ethereum/go-ethereum/common"
)

// commitProbe is a tiny PostgreSQL-shaped driver used to verify the one
// transaction setting without requiring a service database.
type commitProbe struct {
	mu           sync.Mutex
	statements   []string
	syncCommit   string
	rowsAffected int64
	forceRows    bool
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
	if strings.Contains(strings.ToLower(query), "insert into perps.cursors") && c.p.forceRows {
		return driver.RowsAffected(c.p.rowsAffected), nil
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
		DB:          db,
		StartHeight: 7,
		Write:       func(context.Context, *sql.Tx, *Block) error { return nil },
		Rebuild:     func(context.Context, *sql.Tx, Affected) error { return nil },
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

func TestCommitStopsWhenCursorIsNoLongerDirectlyBelowBlock(t *testing.T) {
	probe := &commitProbe{syncCommit: "on", rowsAffected: 0, forceRows: true}
	driverName := "follower-cursor-moved-probe"
	sql.Register(driverName, probe)
	db, err := sql.Open(driverName, "")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	f := &Follower{opts: FollowerOptions{
		DB:          db,
		StartHeight: 8,
		Write:       func(context.Context, *sql.Tx, *Block) error { return nil },
		Rebuild:     func(context.Context, *sql.Tx, Affected) error { return nil },
	}}
	err = f.commit(context.Background(), &Block{Number: 8, Hash: common.HexToHash("0x08"), ParentHash: common.HexToHash("0x07"), Time: time.Unix(8, 0).UTC(), Proposer: "probe", TxCount: 1})
	if !errors.Is(err, ErrCursorMoved) {
		t.Fatalf("commit error = %v, want ErrCursorMoved", err)
	}
}

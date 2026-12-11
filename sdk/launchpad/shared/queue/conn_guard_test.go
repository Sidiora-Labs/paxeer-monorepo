package queue

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
)

// panicConnTx is a transaction whose Conn panics, as a transaction that is not
// backed by a connection may; every statement runs in the real transaction.
type panicConnTx struct{ pgx.Tx }

func (panicConnTx) Conn() *pgx.Conn { panic("connection access unsupported") }

// nilConnTx is a transaction whose Conn returns nil.
type nilConnTx struct{ pgx.Tx }

func (nilConnTx) Conn() *pgx.Conn { return nil }

// zeroConnTx is a transaction whose Conn returns a connection that was never
// opened and carries no configuration.
type zeroConnTx struct{ pgx.Tx }

func (zeroConnTx) Conn() *pgx.Conn { return &pgx.Conn{} }

// assertNoPanic runs the guard and reports a panic as an error.
func assertNoPanic(ctx context.Context, guard *EpochGuard, tx pgx.Tx) (panicked any, err error) {
	defer func() { panicked = recover() }()
	return nil, guard.Assert(ctx, tx)
}

// A transaction that exposes no usable connection gets the guard's ordinary
// answer: admitted at the current authority, refused at a stale one, and busy
// behind a held control table lock within the fixed bound the guard used
// before it read the connection's statement timeout, not after the
// connection's own five-second statement timeout.
func TestEpochGuardAssertOnTxWithoutConnection(t *testing.T) {
	pool, schema := fenceSchema(t)
	table := pgx.Identifier{schema, "recovery_control"}.Sanitize()
	ctx := context.Background()
	epoch, region := fenceAuthority(t, pool, schema)
	current, err := NewEpochGuard(schema, epoch, region)
	if err != nil {
		t.Fatal(err)
	}
	stale, err := NewEpochGuard(schema, epoch-1, region)
	if err != nil {
		t.Fatal(err)
	}
	wrappers := []struct {
		name string
		wrap func(pgx.Tx) pgx.Tx
	}{
		{"conn panics", func(tx pgx.Tx) pgx.Tx { return panicConnTx{tx} }},
		{"conn is nil", func(tx pgx.Tx) pgx.Tx { return nilConnTx{tx} }},
		{"conn has no configuration", func(tx pgx.Tx) pgx.Tx { return zeroConnTx{tx} }},
	}
	run := func(t *testing.T, wrap func(pgx.Tx) pgx.Tx, guard *EpochGuard, setup func(*testing.T)) (time.Duration, error) {
		t.Helper()
		conn, _ := fenceDedicated(t, pool)
		tx, err := conn.Begin(ctx)
		if err != nil {
			t.Fatal(err)
		}
		defer func() { _ = tx.Rollback(context.Background()) }()
		if setup != nil {
			setup(t)
		}
		began := time.Now()
		panicked, err := assertNoPanic(ctx, guard, wrap(tx))
		waited := time.Since(began)
		if panicked != nil {
			t.Fatalf("guard panicked on a transaction without a usable connection: %v", panicked)
		}
		return waited, err
	}
	for _, w := range wrappers {
		t.Run(w.name, func(t *testing.T) {
			t.Run("current authority", func(t *testing.T) {
				if _, err := run(t, w.wrap, current, nil); err != nil {
					t.Fatalf("guard at the current authority: %v", err)
				}
			})
			t.Run("stale authority", func(t *testing.T) {
				_, err := run(t, w.wrap, stale, nil)
				if err == nil || !errors.Is(err, ErrEpochRefused) || errors.Is(err, ErrGuardBusy) || !fenceRefused(err) {
					t.Fatalf("stale authority: %v", err)
				}
			})
			t.Run("held control table", func(t *testing.T) {
				waited, err := run(t, w.wrap, current, func(t *testing.T) {
					holder, err := pool.Begin(ctx)
					if err != nil {
						t.Fatal(err)
					}
					t.Cleanup(func() { _ = holder.Rollback(context.Background()) })
					if _, err = holder.Exec(ctx, "LOCK TABLE "+table+" IN ACCESS EXCLUSIVE MODE"); err != nil {
						t.Fatal(err)
					}
				})
				if err == nil || !errors.Is(err, ErrGuardBusy) || errors.Is(err, ErrEpochRefused) || fenceRefused(err) {
					t.Fatalf("guard behind a held table lock after %s: %v", waited, err)
				}
				if !errors.Is(err, context.DeadlineExceeded) && !fenceCode(err, "57014") {
					t.Fatalf("guard behind a held table lock lost its cause: %v", err)
				}
				if waited < unreadableGuardBoundForTest/2 || waited >= time.Second {
					t.Fatalf("guard behind a held table lock waited %s, want about %s", waited, unreadableGuardBoundForTest)
				}
			})
		})
	}
	if panicked, err := assertNoPanic(ctx, current, nil); panicked != nil || err == nil {
		t.Fatalf("missing transaction: %v %v", err, panicked)
	}
}

// unreadableGuardBoundForTest is the fixed bound the guard used before it read
// the connection's statement timeout.
const unreadableGuardBoundForTest = 150 * time.Millisecond

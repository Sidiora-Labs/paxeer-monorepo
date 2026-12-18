package l18

import (
	"context"
	"os"
	"testing"

	"github.com/Sidiora-Technologies/KindleLaunch/shared/db/production/coordinatortest"
	"github.com/jackc/pgx/v5/pgxpool"
)

func TestRewardCursorIdleAndWrap(t *testing.T) {
	ctx := context.Background()
	db := coordinatortest.Bootstrap(t, os.Getenv("PNL_TEST_POSTGRES_DSN"), "pnl_runtime")
	pool, err := pgxpool.New(ctx, db.Runtimes["pnl_runtime"].DSN)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	l := &Ledger{pool: pool, schema: "pnl"}
	p := Program{ID: "cursor-test", Version: "v1"}
	pass := func() string {
		t.Helper()
		if installed, ready, err := l.ReconcileRewards(ctx, p); err != nil || !installed || !ready {
			t.Fatal(installed, ready, err)
		}
		var version string
		if err := pool.QueryRow(ctx, `SELECT xmin::text FROM pnl.l18_reward_cursor WHERE program=$1 AND version=$2 AND ready AND last_source='' AND last_deferred=''`, p.ID, p.Version).Scan(&version); err != nil {
			t.Fatal(err)
		}
		return version
	}
	first := pass()
	if first != pass() {
		t.Fatal("idle pass rewrote cursor")
	}
	if _, err := pool.Exec(ctx, `UPDATE pnl.l18_reward_cursor SET last_source='z',last_deferred='z' WHERE program=$1 AND version=$2`, p.ID, p.Version); err != nil {
		t.Fatal(err)
	}
	if first == pass() {
		t.Fatal("cursor failed to wrap")
	}
}

package rolecheck

import (
	"context"
	"os"
	"path/filepath"
	"testing"

	"github.com/Sidiora-Technologies/KindleLaunch/shared/db/production/coordinatortest"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Test the optional interface on old and upgraded coordinator baselines.
// Once registered, the coordinator's own grant must suffice.
func TestRangeRoleStatement(t *testing.T) {
	dsn := os.Getenv(coordinatorDSNEnv)
	if dsn == "" {
		t.Skipf("%s is not set", coordinatorDSNEnv)
	}
	db := coordinatortest.Bootstrap(t, dsn, "indexer_runtime")
	role := db.Runtimes["indexer_runtime"]
	ctx := context.Background()
	admin, err := pgx.Connect(ctx, db.AdminDSN)
	if err != nil {
		t.Fatal(err)
	}
	defer admin.Close(ctx)
	var registered bool
	if err = admin.QueryRow(ctx, "SELECT to_regclass('indexer.indexer_complete_ranges_v1') IS NOT NULL").Scan(&registered); err != nil {
		t.Fatal(err)
	}
	if !registered {
		ddl, err := os.ReadFile(filepath.Join("../../../../..", "migrations", "60013.sql"))
		if err != nil {
			t.Fatal(err)
		}
		if _, err = admin.Exec(ctx, string(ddl)+"\nGRANT SELECT(chain_id,stream_id,first_height,last_height) ON indexer.indexer_complete_ranges_v1 TO "+pgx.Identifier{role.Role}.Sanitize()); err != nil {
			t.Fatal(err)
		}
	}
	pool, err := pgxpool.New(ctx, role.DSN)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	if err = planStatement(ctx, pool, RangeStatement); err != nil {
		t.Fatal(err)
	}
}

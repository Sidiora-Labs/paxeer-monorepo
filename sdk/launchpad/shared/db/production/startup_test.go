package production_test

import (
	"context"
	"errors"
	"os"
	"strings"
	"testing"

	"github.com/Sidiora-Technologies/KindleLaunch/shared/db"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/db/production"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/db/production/coordinatortest"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

func TestStartupRetriesAndRestoresInteractiveLimits(t *testing.T) {
	ctx := context.Background()
	fixture := coordinatortest.Bootstrap(t, os.Getenv("COORDINATOR_TEST_POSTGRES_DSN"), "chat_runtime")
	runtime := fixture.Runtimes["chat_runtime"]
	want, err := production.LoadExpectedSchema(runtime.ExpectedSchema, runtime.ExpectedSchemaSHA256)
	if err != nil {
		t.Fatal(err)
	}
	pool, err := db.NewPool(ctx, runtime.DSN, db.PoolOptions{MaxConns: 1, QueryClass: db.Interactive})
	if err != nil {
		t.Fatal(err)
	}
	defer db.ClosePool(pool)
	t.Setenv("DB_STARTUP_TIMEOUT", "10s")
	t.Setenv("DB_STARTUP_STATEMENT_TIMEOUT", "1500ms")
	t.Setenv("DB_STARTUP_LOCK_TIMEOUT", "700ms")
	attempts := 0
	err = production.CheckStartupWith(ctx, pool, want, func(ctx context.Context, tx pgx.Tx) error {
		attempts++
		if attempts == 1 {
			_, err := tx.Exec(ctx, "SELECT pg_sleep(2)")
			return err
		}
		if attempts == 2 {
			_, err := tx.Exec(ctx, "DO $$ BEGIN RAISE lock_not_available; END $$")
			return err
		}
		_, err := tx.Exec(ctx, "SELECT pg_sleep(0.45)")
		return err
	})
	if err != nil || attempts != 3 {
		t.Fatalf("startup attempts=%d err=%v", attempts, err)
	}
	var statement, lock string
	if err = pool.QueryRow(ctx, "SELECT current_setting('statement_timeout'),current_setting('lock_timeout')").Scan(&statement, &lock); err != nil || statement != "350ms" || lock != "100ms" {
		t.Fatalf("interactive deadlines %q %q err=%v", statement, lock, err)
	}
	_, err = pool.Exec(ctx, "SELECT pg_sleep(0.6)")
	var pg *pgconn.PgError
	if !errors.As(err, &pg) || pg.Code != "57014" {
		t.Fatalf("expected interactive cancellation, got %v", err)
	}
	t.Setenv("DB_STARTUP_TIMEOUT", "400ms")
	err = production.CheckStartupWith(ctx, pool, want, func(ctx context.Context, tx pgx.Tx) error {
		_, e := tx.Exec(ctx, "DO $$ BEGIN RAISE lock_not_available; END $$")
		return e
	})
	if !errors.Is(err, context.DeadlineExceeded) || !strings.Contains(err.Error(), "SQLSTATE=55P03") || !strings.Contains(err.Error(), "budget=400ms") {
		t.Fatalf("deadline diagnostic: %v", err)
	}
	t.Setenv("DB_STARTUP_TIMEOUT", "0s")
	if err = production.CheckStartup(ctx, pool, want); err == nil {
		t.Fatal("zero timeout accepted")
	}
}

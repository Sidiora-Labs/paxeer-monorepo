package app

import (
	"context"
	"database/sql"
	"os"
	"path/filepath"
	"testing"

	"github.com/Sidiora-Technologies/KindleLaunch/core/api/internal/config"
	"github.com/Sidiora-Technologies/KindleLaunch/core/discovery"
	"github.com/Sidiora-Technologies/KindleLaunch/core/notifications"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/jackc/pgx/v5/stdlib"
	"github.com/nats-io/nats.go"

	shareddb "github.com/Sidiora-Technologies/KindleLaunch/shared/db"
	dbproduction "github.com/Sidiora-Technologies/KindleLaunch/shared/db/production"
)

// TestBackgroundWorkersUseBatchPool shows that the REST role's background
// workers (the api_stream relay and the notification maintenance passes) run
// on the batch-class pool the shared budget names for apid:rest, while the
// HTTP surface keeps the interactive pool.
func TestBackgroundWorkersUseBatchPool(t *testing.T) {
	ctx := context.Background()
	budgetPath := filepath.Join("..", "..", "..", "..", "..", "deploy", "launchpad", "documents", "values", "common.example.json")
	raw, err := os.ReadFile(budgetPath)
	if err != nil {
		t.Fatal(err)
	}
	cfg := config.Config{NodeEnv: "production", APIRole: "rest", RuntimeProfile: "owned_local", BindAddress: "127.0.0.1", Port: 8080,
		DatabaseURL:       "postgres://apid_rest_user:fixture@postgres:5432/apid_rest?sslmode=disable",
		RuntimeBudgetFile: budgetPath, RuntimeBudgetSHA256: dbproduction.Checksum(raw), RuntimePoolID: "apid_rest_pool", RuntimeInstanceID: "api_fixture"}
	interactive, err := pgxpool.New(ctx, "postgres://apid_rest_user:fixture@postgres:5432/apid_rest?sslmode=disable")
	if err != nil {
		t.Fatal(err)
	}
	defer interactive.Close()
	batch, err := cfg.OpenBatchRuntimePool(ctx, "apid:rest", interactive)
	if err != nil {
		t.Fatal(err)
	}
	defer shareddb.ClosePool(batch)
	budget, err := dbproduction.ParseConnectionBudget(raw)
	if err != nil {
		t.Fatal(err)
	}
	want, err := budget.BatchPoolOptions("apid:rest", "api_fixture")
	if err != nil {
		t.Fatal(err)
	}
	params := batch.Config().ConnConfig.RuntimeParams
	if batch == interactive || want.QueryClass != shareddb.Batch || params["statement_timeout"] != "30000" || params["lock_timeout"] != "1000" || params["application_name"] != shareddb.PoolApplicationName(want) || batch.Config().MaxConns != want.MaxConns {
		t.Fatalf("batch pool: distinct=%t class=%s params=%v max=%d", batch != interactive, want.QueryClass, params, batch.Config().MaxConns)
	}
	if _, err := cfg.OpenBatchRuntimePool(ctx, "apid:sockets", interactive); err == nil {
		t.Fatal("the sockets role has no reviewed batch allocation")
	}
	development := config.Config{NodeEnv: "development"}
	if shared, err := development.OpenBatchRuntimePool(ctx, "apid:development", interactive); err != nil || shared != interactive {
		t.Fatalf("development shares the interactive pool: %v", err)
	}

	previous := streamRelayConstructor
	t.Cleanup(func() { streamRelayConstructor = previous })
	var relayPool *pgxpool.Pool
	streamRelayConstructor = func(_ context.Context, pool *pgxpool.Pool, _ *nats.Conn, _ string, _ streamRelayDocument) (*streamRelay, error) {
		relayPool = pool
		return &streamRelay{pool: pool}, nil
	}
	relay, err := openStreamRelay(ctx, runtimePools{interactive: interactive, batch: batch}, nil, "api_fixture", streamRelayDocument{})
	if err != nil || relayPool != batch || relay.pool != batch {
		t.Fatalf("stream relay pool: batch=%t err=%v", relayPool == batch, err)
	}

	servingDB := stdlib.OpenDBFromPool(interactive)
	defer func() { _ = servingDB.Close() }()
	batchDB := stdlib.OpenDBFromPool(batch)
	defer func() { _ = batchDB.Close() }()
	credentials := &notifications.Credentials{}
	serving := &notifications.HTTPRuntime{DB: servingDB, Credentials: credentials,
		Discovery:     discovery.HTTP{Store: discovery.Store{DB: servingDB}},
		Notifications: notifications.HTTP{Store: notifications.Store{DB: servingDB}, Discovery: discovery.Store{DB: servingDB}},
		Events:        discovery.Runtime{Store: discovery.Store{DB: servingDB}}}
	background := backgroundDiscoveryRuntime(serving, batchDB)
	for name, db := range map[string]*sql.DB{"runtime": background.DB, "notifications": background.Notifications.Store.DB, "discovery": background.Discovery.Store.DB, "events": background.Events.Store.DB} {
		if db != batchDB {
			t.Fatalf("notification maintenance %s store is not on the batch pool", name)
		}
	}
	if background.Credentials != credentials || serving.DB != servingDB || serving.Notifications.Store.DB != servingDB || serving.Discovery.Store.DB != servingDB {
		t.Fatal("the HTTP runtime left the interactive pool or the credentials diverged")
	}
}

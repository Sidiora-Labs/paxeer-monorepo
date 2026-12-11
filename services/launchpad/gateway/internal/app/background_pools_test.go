package app

import (
	"context"
	"os"
	"path/filepath"
	"testing"

	"github.com/Sidiora-Technologies/KindleLaunch/media/gateway/internal/config"
	"github.com/Sidiora-Technologies/KindleLaunch/security/control"
	shareddb "github.com/Sidiora-Technologies/KindleLaunch/shared/db"
	dbproduction "github.com/Sidiora-Technologies/KindleLaunch/shared/db/production"
	"github.com/jackc/pgx/v5/pgxpool"
)

// TestBackgroundWorkersUseBatchPool shows that the gateway control workers
// run on the batch-class control pool the shared budget names for
// mediagatewayd, while the control HTTP routes and readiness keep the
// interactive control pool of the reviewed split.
func TestBackgroundWorkersUseBatchPool(t *testing.T) {
	ctx := context.Background()
	budgetPath := filepath.Join("..", "..", "..", "..", "..", "deploy", "launchpad", "documents", "values", "common.example.json")
	raw, err := os.ReadFile(budgetPath)
	if err != nil {
		t.Fatal(err)
	}
	cfg := config.Config{NodeEnv: "production", RuntimeProfile: "owned_local", BindAddress: "127.0.0.1", Port: 8080,
		RuntimeBudgetFile: budgetPath, RuntimeBudgetSHA256: dbproduction.Checksum(raw), RuntimePoolID: "mediagatewayd_pool", RuntimeInstanceID: "gateway_fixture"}
	split := config.RuntimePoolSplit{IdentityPoolID: "mediagatewayd_pool", IdentityMaxConnections: 8, ControlPoolID: "gateway_control_pool", ControlMaxConnections: 4, ControlCredentialReference: "controlDatabase"}
	options, err := cfg.ControlBatchPoolOptions(split)
	if err != nil {
		t.Fatal(err)
	}
	budget, err := dbproduction.ParseConnectionBudget(raw)
	if err != nil {
		t.Fatal(err)
	}
	want, err := budget.BatchPoolOptions("mediagatewayd", "gateway_fixture")
	if err != nil {
		t.Fatal(err)
	}
	if options.QueryClass != shareddb.Batch || options.DatabaseUser != "control_runtime" || options.PoolID != want.PoolID || options.PoolID == split.ControlPoolID || options.PoolID == split.IdentityPoolID || options.MaxConns != want.MaxConns || options.Transport != shareddb.TransportDirect {
		t.Fatalf("control batch options: %+v", options)
	}
	if statement, lock := options.Deadlines(); statement.Seconds() != 30 || lock.Seconds() != 1 {
		t.Fatalf("control batch deadlines: %s %s", statement, lock)
	}
	interactiveOptions, err := cfg.RuntimePoolOptions(split)
	if err != nil || interactiveOptions.QueryClass != shareddb.Interactive {
		t.Fatalf("the interactive split changed: %+v %v", interactiveOptions, err)
	}

	newPool := func() *pgxpool.Pool {
		pool, err := pgxpool.New(ctx, "postgres://control_runtime:fixture@postgres:5432/mediagatewayd?sslmode=disable")
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(pool.Close)
		return pool
	}
	identityPool, interactiveControl, batchControl := newPool(), newPool(), newPool()
	previous := controlRuntimeConstructor
	t.Cleanup(func() { controlRuntimeConstructor = previous })
	pools := map[*control.Runtime]*pgxpool.Pool{}
	controlRuntimeConstructor = func(configuration control.RuntimeConfig) (*control.Runtime, error) {
		if configuration.IdentityPool != identityPool {
			t.Fatal("control runtime lost the identity pool")
		}
		runtime := &control.Runtime{}
		pools[runtime] = configuration.ControlPool
		return runtime, nil
	}
	r := &gatewayConnectedRuntime{binding: gatewayRuntimeBinding{Pools: split, Control: gatewayControlBinding{Schema: "pnl", AuthoritySchema: "pnl"}}}
	secret := func(string) (string, error) { return "fixture", nil }
	if err := r.openControlRuntimes(ctx, cfg, identityPool, interactiveControl, batchControl, nil, nil, secret); err != nil {
		t.Fatal(err)
	}
	if pools[r.control] != interactiveControl {
		t.Fatal("control HTTP routes left the interactive control pool")
	}
	if pools[r.controlWorkers] != batchControl || r.controlWorkers == r.control {
		t.Fatal("control workers are not on the batch control pool")
	}
	shared := &gatewayConnectedRuntime{binding: r.binding}
	if err := shared.openControlRuntimes(ctx, cfg, identityPool, interactiveControl, nil, nil, nil, secret); err != nil || shared.controlWorkers != shared.control {
		t.Fatalf("without a batch pool the workers share the control runtime: %v", err)
	}
}

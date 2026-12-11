package app

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"sync/atomic"
	"testing"

	"github.com/Sidiora-Technologies/KindleLaunch/media/social/internal/config"
	"github.com/Sidiora-Technologies/KindleLaunch/media/social/internal/fanout"
	"github.com/Sidiora-Technologies/KindleLaunch/media/social/internal/interactions"
	shareddb "github.com/Sidiora-Technologies/KindleLaunch/shared/db"
	dbproduction "github.com/Sidiora-Technologies/KindleLaunch/shared/db/production"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/delivery"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

var errFixtureConnect = errors.New("fixture pool: no database")

// countingPool is a lazy pool whose every connection attempt is counted and
// refused, so a worker's first statement shows which pool it was given.
func countingPool(t *testing.T, attempts *atomic.Int64) *pgxpool.Pool {
	t.Helper()
	cfg, err := pgxpool.ParseConfig("postgres://sociald_user:fixture@postgres:5432/sociald?sslmode=disable")
	if err != nil {
		t.Fatal(err)
	}
	cfg.BeforeConnect = func(context.Context, *pgx.ConnConfig) error {
		attempts.Add(1)
		return errFixtureConnect
	}
	pool, err := pgxpool.NewWithConfig(context.Background(), cfg)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	return pool
}

type fixturePublisher struct{}

func (fixturePublisher) Publish(context.Context, string, string, []byte) (delivery.PersistenceAck, error) {
	return delivery.PersistenceAck{}, errFixtureConnect
}

// TestBackgroundWorkersUseBatchPool shows that every step of the social
// durable worker (notification intents, safety outbox staging, the delivery
// relay, erasure and replay pruning) runs on the batch-class pool the shared
// budget names for sociald, while the interactive pool keeps the HTTP stores.
func TestBackgroundWorkersUseBatchPool(t *testing.T) {
	ctx := context.Background()
	budgetPath := filepath.Join("..", "..", "..", "..", "..", "deploy", "launchpad", "documents", "values", "common.example.json")
	raw, err := os.ReadFile(budgetPath)
	if err != nil {
		t.Fatal(err)
	}
	dsn := "postgres://sociald_user:fixture@postgres:5432/sociald?sslmode=disable"
	cfg := config.Config{NodeEnv: "production", RuntimeProfile: "owned_local", BindAddress: "127.0.0.1", Port: 8080, DatabaseURL: dsn,
		RuntimeBudgetFile: budgetPath, RuntimeBudgetSHA256: dbproduction.Checksum(raw), RuntimePoolID: "sociald_pool", RuntimeInstanceID: "social_fixture"}
	var interactiveAttempts, batchAttempts atomic.Int64
	interactive := countingPool(t, &interactiveAttempts)
	opened, err := cfg.OpenBatchRuntimePool(ctx, "sociald", interactive)
	if err != nil {
		t.Fatal(err)
	}
	defer shareddb.ClosePool(opened)
	budget, err := dbproduction.ParseConnectionBudget(raw)
	if err != nil {
		t.Fatal(err)
	}
	want, err := budget.BatchPoolOptions("sociald", "social_fixture")
	if err != nil {
		t.Fatal(err)
	}
	params := opened.Config().ConnConfig.RuntimeParams
	if opened == interactive || want.QueryClass != shareddb.Batch || params["statement_timeout"] != "30000" || params["lock_timeout"] != "1000" || params["application_name"] != shareddb.PoolApplicationName(want) || opened.Config().MaxConns != want.MaxConns {
		t.Fatalf("batch pool: distinct=%t class=%s params=%v max=%d", opened != interactive, want.QueryClass, params, opened.Config().MaxConns)
	}
	development := config.Config{NodeEnv: "development"}
	if shared, err := development.OpenBatchRuntimePool(ctx, "sociald", interactive); err != nil || shared != interactive {
		t.Fatalf("development shares the interactive pool: %v", err)
	}

	batch := countingPool(t, &batchAttempts)
	policy := delivery.Policy{Subjects: map[string]bool{"social.policy": true}, EventTypes: map[string]bool{socialPolicyChangedEvent: true}}
	openDelivery := func(pool *pgxpool.Pool) (*delivery.Store, error) {
		return delivery.NewStoreWithEpochGuard(pool, "delivery", policy, func(context.Context, pgx.Tx) error { return nil })
	}
	servingDelivery, err := openDelivery(interactive)
	if err != nil {
		t.Fatal(err)
	}
	servingChat := &fanout.DurableStore{Pool: interactive}
	servingStore := interactions.Store{DB: interactive}
	background, err := newSocialBackground(interactive, batch, servingChat, servingDelivery, servingStore, openDelivery)
	if err != nil {
		t.Fatal(err)
	}
	if background.pool != batch || background.chat.Pool != batch || background.store.DB != batch || background.delivery == servingDelivery {
		t.Fatal("background stores are not bound to the batch pool")
	}
	if servingChat.Pool != interactive || servingStore.DB != interactive {
		t.Fatal("the HTTP stores left the interactive pool")
	}
	shared, err := newSocialBackground(interactive, interactive, servingChat, servingDelivery, servingStore, openDelivery)
	if err != nil || shared.chat != servingChat || shared.delivery != servingDelivery {
		t.Fatalf("a shared pool reuses the serving stores: %v", err)
	}

	r := &socialConnectedRuntime{pool: interactive, chat: servingChat, delivery: servingDelivery, store: servingStore, background: background, binding: config.SocialRuntimeBinding{ConsumerGeneration: "fixture", PolicySubject: "social.policy"}}
	relay := r.durableRelay(fixturePublisher{})
	if relay.Store != background.delivery {
		t.Fatal("the delivery relay is not on the batch pool")
	}
	for i, work := range r.durableWork(relay) {
		before := batchAttempts.Load()
		if err := work(ctx); err == nil {
			t.Fatalf("durable step %d reached a database", i)
		}
		if batchAttempts.Load() == before {
			t.Fatalf("durable step %d did not use the batch pool", i)
		}
	}
	if interactiveAttempts.Load() != 0 {
		t.Fatalf("durable work used the interactive pool %d times", interactiveAttempts.Load())
	}
}

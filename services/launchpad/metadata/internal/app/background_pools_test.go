package app

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/media/metadata/internal/config"
	"github.com/Sidiora-Technologies/KindleLaunch/media/metadata/internal/metadata"
	sharedauth "github.com/Sidiora-Technologies/KindleLaunch/shared/auth"
	shareddb "github.com/Sidiora-Technologies/KindleLaunch/shared/db"
	dbproduction "github.com/Sidiora-Technologies/KindleLaunch/shared/db/production"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/process"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
)

// TestBackgroundWorkersUseBatchPool shows that the media retention worker
// (scan, account assets, publication batch, rejected expiry) runs on the
// batch-class pool the shared budget names for metadatad, that the HTTP
// handlers keep the interactive store, and that a joined retention failure is
// logged with the SQLSTATE class of its database cause.
func TestBackgroundWorkersUseBatchPool(t *testing.T) {
	ctx := context.Background()
	budgetPath := filepath.Join("..", "..", "..", "..", "..", "deploy", "launchpad", "documents", "values", "common.example.json")
	raw, err := os.ReadFile(budgetPath)
	if err != nil {
		t.Fatal(err)
	}
	dsn := "postgres://metadatad_user:fixture@postgres:5432/metadatad?sslmode=disable"
	cfg := config.Config{NodeEnv: "production", RuntimeProfile: "owned_local", BindAddress: "127.0.0.1", Port: 8080, MetadataSchema: "metadata", DatabaseURL: dsn,
		RuntimeBudgetFile: budgetPath, RuntimeBudgetSHA256: dbproduction.Checksum(raw), RuntimePoolID: "metadatad_pool", RuntimeInstanceID: "metadata_fixture"}
	interactive, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer interactive.Close()
	batch, err := cfg.OpenBatchRuntimePool(ctx, "metadatad", interactive)
	if err != nil {
		t.Fatal(err)
	}
	defer shareddb.ClosePool(batch)
	budget, err := dbproduction.ParseConnectionBudget(raw)
	if err != nil {
		t.Fatal(err)
	}
	want, err := budget.BatchPoolOptions("metadatad", "metadata_fixture")
	if err != nil {
		t.Fatal(err)
	}
	params := batch.Config().ConnConfig.RuntimeParams
	if batch == interactive || want.QueryClass != shareddb.Batch || params["statement_timeout"] != "30000" || params["application_name"] != shareddb.PoolApplicationName(want) || params["search_path"] != `"metadata",pg_catalog` || batch.Config().MaxConns < 4 {
		t.Fatalf("batch pool: distinct=%t class=%s params=%v max=%d", batch != interactive, want.QueryClass, params, batch.Config().MaxConns)
	}
	development := config.Config{NodeEnv: "development"}
	if shared, err := development.OpenBatchRuntimePool(ctx, "metadatad", interactive); err != nil || shared != interactive {
		t.Fatalf("development shares the interactive pool: %v", err)
	}

	store := &metadata.ProductionStore{Pool: interactive, Schema: "metadata"}
	serving := metadata.ConnectedMedia{Metadata: metadata.V2ContractHandlers{Store: store}, Moderation: metadata.PostgresVisibilityAuthority{Pool: interactive, Schema: "moderation"}}
	publication := metadata.PublicationService{Media: serving, Operations: sharedauth.OperationAuthorizer{Ledger: sharedauth.Ledger{Pool: interactive, Environment: "fixture"}},
		Identities: metadata.GuardedPublicationIdentities{Resolver: sharedauth.PostgresIdentityResolver{Pool: interactive, GuardFunction: "users.identity_guard_v2"}}}
	media, background := backgroundMedia(batch, serving, publication)
	if media.Metadata.Store.Pool != batch || background.Media.Metadata.Store.Pool != batch || background.Operations.Ledger.Pool != batch || !background.Identities.ReadyFor(batch) || media.Moderation.(metadata.PostgresVisibilityAuthority).Pool != batch {
		t.Fatal("background media is not bound to the batch pool")
	}
	if store.Pool != interactive || serving.Metadata.Store.Pool != interactive || publication.Operations.Ledger.Pool != interactive || serving.Moderation.(metadata.PostgresVisibilityAuthority).Pool != interactive {
		t.Fatal("the HTTP handlers left the interactive pool")
	}

	previous := mediaMaintenance
	t.Cleanup(func() { mediaMaintenance = previous })
	running, stop := context.WithCancel(ctx)
	defer stop()
	var used *pgxpool.Pool
	mediaMaintenance = func(_ context.Context, pool *pgxpool.Pool, _ string, _ metadata.ConnectedMedia, _ metadata.PublicationService, _ bool) error {
		used = pool
		return errors.Join(nil, fmt.Errorf("metadata publication batch: %w", &pgconn.PgError{Code: "57014", Message: "canceling statement due to statement timeout"}))
	}
	tracker := process.NewTracker()
	if err := tracker.SetReady(); err != nil {
		t.Fatal(err)
	}
	var logs bytes.Buffer
	var recorded error
	worker := mediaWorker{interval: time.Millisecond, expiry: time.Hour, pool: batch, schema: "metadata", media: media, publication: background, tracker: tracker,
		logger: slog.New(slog.NewJSONHandler(&logs, nil)), production: true, record: func(e error) { recorded = e; stop() }}
	done := make(chan struct{})
	go func() { defer close(done); worker.run(running) }()
	select {
	case <-done:
	case <-time.After(5 * time.Second):
		t.Fatal("media worker did not stop")
	}
	if used != batch {
		t.Fatal("media retention did not run on the batch pool")
	}
	if recorded == nil || !strings.Contains(logs.String(), `"reason":"sqlstate_class_57"`) || strings.Contains(logs.String(), "unclassified_failure") {
		t.Fatalf("retention failure log: recorded=%v log=%s", recorded, logs.String())
	}
	if reason := retentionFailureReason(errors.Join(errors.New("scan: object read failed"), fmt.Errorf("expiry: %w", &pgconn.PgError{Code: "40P01"}))); reason != "sqlstate_class_40" {
		t.Fatalf("joined deadlock reason = %q", reason)
	}
}

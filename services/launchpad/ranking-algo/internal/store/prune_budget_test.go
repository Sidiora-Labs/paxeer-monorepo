package store

import (
	"context"
	"fmt"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/shared/db/production/coordinatortest"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/queue"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// pruneStatementTracer records every statement the runtime pool sends while
// enabled and adds a fixed delay per statement, standing in for the network
// round trip to a database that is not on the same machine.
type pruneStatementTracer struct {
	mu         sync.Mutex
	enabled    bool
	delay      time.Duration
	statements []string
}

func (p *pruneStatementTracer) TraceQueryStart(ctx context.Context, _ *pgx.Conn, data pgx.TraceQueryStartData) context.Context {
	p.mu.Lock()
	enabled := p.enabled
	if enabled {
		p.statements = append(p.statements, strings.TrimSpace(data.SQL))
	}
	p.mu.Unlock()
	if enabled {
		time.Sleep(p.delay)
	}
	return ctx
}

func (p *pruneStatementTracer) TraceQueryEnd(context.Context, *pgx.Conn, pgx.TraceQueryEndData) {}

func (p *pruneStatementTracer) record(enabled bool) []string {
	p.mu.Lock()
	defer p.mu.Unlock()
	out := p.statements
	p.enabled = enabled
	p.statements = nil
	return out
}

// TestPruneFullBatchOneTransactionWithinBudget prunes a full batch of 100
// superseded snapshots with a per-statement round trip of 10 ms. The run must
// fit in the 2 s budget, use one transaction and issue one DELETE per table,
// and remove exactly the selected (run, category) pairs.
func TestPruneFullBatchOneTransactionWithinBudget(t *testing.T) {
	const coordinatorDSNEnv = "COORDINATOR_TEST_POSTGRES_DSN"
	admin := os.Getenv(coordinatorDSNEnv)
	if admin == "" {
		t.Skipf("%s is not set", coordinatorDSNEnv)
	}
	database := coordinatortest.Bootstrap(t, admin, "ranking_runtime")
	ctx := context.Background()
	seed, err := pgxpool.New(ctx, database.AdminDSN)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(seed.Close)

	// 100 prunable pairs: run i in trending (even i) or breakout (odd i).
	// Traps that must survive: run 0 in breakout (not yet published), so a
	// delete that crosses run ids with categories would remove it, and run
	// 100 in trending, the current trending head.
	const batch = 100
	tx, err := seed.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	insertSnapshot := func(run, category string, published bool) {
		t.Helper()
		if _, err := tx.Exec(ctx, `INSERT INTO ranking.snapshots(run_id,category,input_digest,output_digest,artifact,public_header) VALUES($1,$2,repeat('a',64),repeat('b',64),'{}','{"cutoffTime":"1"}')`, run, category); err != nil {
			t.Fatal(err)
		}
		if _, err := tx.Exec(ctx, `INSERT INTO ranking.publication_outbox(run_id,category,artifact,published_at) VALUES($1,$2,'{}',CASE WHEN $3 THEN clock_timestamp() END)`, run, category, published); err != nil {
			t.Fatal(err)
		}
		for rank := 1; rank <= 3; rank++ {
			if _, err := tx.Exec(ctx, `INSERT INTO ranking.snapshot_entries(run_id,category,rank,pool_address,score) VALUES($1,$2,$3,$4,'1')`, run, category, rank, fmt.Sprintf("0x%040x", rank)); err != nil {
				t.Fatal(err)
			}
		}
	}
	runID := func(i int) string { return fmt.Sprintf("prune-budget-%03d", i) }
	categoryOf := func(i int) string {
		if i%2 == 0 {
			return "trending"
		}
		return "breakout"
	}
	for i := 0; i < batch; i++ {
		insertSnapshot(runID(i), categoryOf(i), true)
	}
	insertSnapshot(runID(0), "breakout", false)
	insertSnapshot(runID(batch), "trending", true)
	if _, err = tx.Exec(ctx, `INSERT INTO ranking.category_heads(category,run_id,cutoff_time,revision) VALUES('trending',$1,1,1)`, runID(batch)); err != nil {
		t.Fatal(err)
	}
	if err = tx.Commit(ctx); err != nil {
		t.Fatal(err)
	}

	tracer := &pruneStatementTracer{delay: 10 * time.Millisecond}
	config, err := pgxpool.ParseConfig(database.Runtimes["ranking_runtime"].DSN)
	if err != nil {
		t.Fatal(err)
	}
	config.ConnConfig.Tracer = tracer
	pool, err := pgxpool.NewWithConfig(ctx, config)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	if err = pool.Ping(ctx); err != nil {
		t.Fatal(err)
	}
	guard, err := queue.NewEpochGuard("recovery", coordinatortest.Epoch, coordinatortest.Region)
	if err != nil {
		t.Fatal(err)
	}
	publication, err := NewPublicationStore(pool, "ranking", guard)
	if err != nil {
		t.Fatal(err)
	}

	tracer.record(true)
	started := time.Now()
	pruned, err := publication.Prune(ctx, time.Unix(10_000, 0), batch)
	elapsed := time.Since(started)
	statements := tracer.record(false)
	if err != nil || pruned != batch {
		t.Fatalf("prune = %d, %v after %s and %d statements", pruned, err, elapsed, len(statements))
	}
	if elapsed >= 2*time.Second {
		t.Fatalf("prune took %s, budget is 2s", elapsed)
	}
	begins, commits, deletes := 0, 0, 0
	for _, statement := range statements {
		switch word := strings.ToLower(strings.Fields(statement + " x")[0]); word {
		case "begin":
			begins++
		case "commit":
			commits++
		case "delete":
			deletes++
		}
	}
	if begins != 1 || commits != 1 {
		t.Fatalf("prune transactions: begin=%d commit=%d: %q", begins, commits, statements)
	}
	if deletes > 3 {
		t.Fatalf("prune issued %d deletes for %d snapshots, want at most one per table", deletes, batch)
	}

	var snapshots, outbox, entries int
	if err = seed.QueryRow(ctx, `SELECT (SELECT count(*) FROM ranking.snapshots WHERE run_id LIKE 'prune-budget-%'),(SELECT count(*) FROM ranking.publication_outbox WHERE run_id LIKE 'prune-budget-%'),(SELECT count(*) FROM ranking.snapshot_entries WHERE run_id LIKE 'prune-budget-%')`).Scan(&snapshots, &outbox, &entries); err != nil {
		t.Fatal(err)
	}
	if snapshots != 2 || outbox != 2 || entries != 6 {
		t.Fatalf("remaining rows snapshots=%d outbox=%d entries=%d, want 2/2/6", snapshots, outbox, entries)
	}
	for _, kept := range []struct{ run, category string }{{runID(0), "breakout"}, {runID(batch), "trending"}} {
		var count int
		if err = seed.QueryRow(ctx, `SELECT count(*) FROM ranking.snapshot_entries WHERE run_id=$1 AND category=$2`, kept.run, kept.category).Scan(&count); err != nil || count != 3 {
			t.Fatalf("retained %s/%s entries = %d, %v", kept.run, kept.category, count, err)
		}
	}
	pruned, err = publication.Prune(ctx, time.Unix(10_000, 0), batch)
	if err != nil || pruned != 0 {
		t.Fatalf("second prune = %d, %v", pruned, err)
	}
}

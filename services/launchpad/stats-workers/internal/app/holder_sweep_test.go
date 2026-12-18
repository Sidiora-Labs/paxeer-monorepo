package app

import (
	"bytes"
	"context"
	"errors"
	"log/slog"
	"strings"
	"testing"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/core/stats-workers/internal/holdings"
)

func TestHolderFullPageAndLeaseChange(t *testing.T) {
	ctx, db, repository, token, _, _ := canonicalHolderJobFixture(t)
	var cursor statsHolderCursor
	run := func() {
		t.Helper()
		if err := catchUpStatsHolders(ctx, db, repository, "canonical", nil, 1, 1, &cursor); err != nil || cursor.problem != nil {
			t.Fatalf("page %+v: %v", cursor, err)
		}
	}
	run()
	if cursor.after != token || !cursor.more {
		t.Fatalf("full page: %+v", cursor)
	}
	run()
	if cursor.after != "" || cursor.more {
		t.Fatalf("end: %+v", cursor)
	}
	if _, err := db.Exec(ctx, "UPDATE indexer.indexer_ingest_leases SET fence_token=2,owner_instance='moved'"); err != nil {
		t.Fatal(err)
	}
	run()
	snapshot, err := repository.Snapshot(ctx, token, 10)
	if err != nil || snapshot.Coverage != "complete" || snapshot.Revision != 2 || snapshot.Supply != "100" {
		t.Fatalf("after handoff: %+v %v", snapshot, err)
	}
}

func TestHolderSweepAdvisoryAndRecovery(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	var logs bytes.Buffer
	logger := slog.New(slog.NewTextHandler(&logs, nil))
	health := &statsRuntimeHealth{failures: map[string]error{}}
	gap := errors.New("missing mint")
	calls := 0
	err := runHolderSweeps(ctx, time.Millisecond, health, logger, func(ctx context.Context, c *statsHolderCursor) error {
		calls++
		if calls > 8 {
			t.Fatal("sweep failed to terminate")
		}
		switch calls {
		case 1, 3:
			c.more = true
			c.problem = gap
		case 2, 4:
			c.more = false
		case 5:
			if !errors.Is(health.holderAdvisory(ctx), gap) || health.check(ctx) != nil || !health.lastSuccess(holderProjection).IsZero() {
				t.Fatal("failed coin must remain advisory across pages")
			}
		case 6:
			if health.holderAdvisory(ctx) != nil || health.lastSuccess(holderProjection).IsZero() {
				t.Fatal("successful sweep did not recover")
			}
			health.set("canonical windows", gap)
			if !errors.Is(health.check(ctx), gap) {
				t.Fatal("required check suppressed")
			}
			cancel()
		}
		return nil
	})
	if !errors.Is(err, context.Canceled) || strings.Count(logs.String(), "missing mint") != 1 {
		t.Fatalf("sweep: %v %s", err, logs.String())
	}
}

func TestHolderSweepRejectsDivergentAnchor(t *testing.T) {
	ctx, db, repository, token, _, _ := canonicalHolderJobFixture(t)
	var cursor statsHolderCursor
	called := 0
	run := func() {
		t.Helper()
		cursor = statsHolderCursor{}
		if err := catchUpStatsHolders(ctx, db, repository, "canonical", nil, 2, 10, &cursor, func(context.Context, string) error { called++; return nil }); err != nil {
			t.Fatal(err)
		}
	}
	run()
	if _, err := db.Exec(ctx, "UPDATE indexer.indexer_token_transfers SET amount_raw=99"); err != nil {
		t.Fatal(err)
	}
	run()
	if !errors.Is(cursor.problem, holdings.ErrConflict) || called != 1 || !strings.Contains(cursor.problem.Error(), token) {
		t.Fatalf("divergence: %+v calls=%d", cursor, called)
	}
	var coverage string
	if err := db.QueryRow(ctx, "SELECT coverage FROM job_holders.tokens WHERE token=$1", token).Scan(&coverage); err != nil || coverage != "incomplete" {
		t.Fatalf("coverage=%s: %v", coverage, err)
	}
	if _, err := db.Exec(ctx, "UPDATE indexer.indexer_token_transfers SET amount_raw=100"); err != nil {
		t.Fatal(err)
	}
	run()
	if cursor.problem != nil || called != 2 {
		t.Fatalf("restored: %+v calls=%d", cursor, called)
	}
}

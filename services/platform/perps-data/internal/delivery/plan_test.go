package delivery_test

import (
	"context"
	"database/sql"
	"errors"
	"testing"
	"time"

	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-data/internal/delivery"
)

func TestOutboxPlannerScope(t *testing.T) {
	db := boundedDatabase(t)
	// Reuse the same session across commits, failures and the next caller.
	db.SetMaxOpenConns(1)
	ctx := context.Background()
	check := func(q interface{ QueryRow(string, ...any) *sql.Row }, want string) {
		t.Helper()
		var got string
		if err := q.QueryRow("SHOW enable_seqscan").Scan(&got); err != nil || got != want {
			t.Fatalf("enable_seqscan = %q, want %q: %v", got, want, err)
		}
	}
	check(db, "on")
	abort := errors.New("abort")
	for _, result := range []error{nil, abort} {
		err := delivery.OutboxTx(ctx, db, func(tx *sql.Tx) error {
			check(tx, "off")
			return result
		})
		if err != result {
			t.Fatalf("outbox transaction: %v", err)
		}
		check(db, "on")
		tx, err := db.Begin()
		if err != nil {
			t.Fatal(err)
		}
		defer tx.Rollback()
		for _, prior := range []string{"on", "off"} {
			if _, err = tx.Exec("SET LOCAL enable_seqscan = " + prior); err != nil {
				t.Fatal(err)
			}
			err = delivery.OutboxLookup(ctx, tx, func() error {
				check(tx, "off")
				return result
			})
			if err != result {
				t.Fatalf("lookup: %v", err)
			}
			check(tx, prior)
		}
		if err = tx.Commit(); err != nil {
			t.Fatal(err)
		}
		check(db, "on")
	}
	s, err := delivery.NewStore(db, "perps", testPolicy())
	if err != nil {
		t.Fatal(err)
	}
	for _, claim := range []func(context.Context, string, int, time.Duration) ([]delivery.Lease, error){s.Claim, s.RelayClaim} {
		if _, err = claim(ctx, "owner", 100, time.Minute); err != nil {
			t.Fatal(err)
		}
		check(db, "on")
	}
}

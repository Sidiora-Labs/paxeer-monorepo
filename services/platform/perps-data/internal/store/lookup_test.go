package store

import (
	"context"
	"errors"
	"fmt"
	"testing"

	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-data/internal/delivery"
)

func TestEnqueueAllStoredChunks(t *testing.T) {
	db := testDB(t)
	migrate(t, db)
	tx, err := db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback()
	ctx := context.Background()
	msgs := make([]outMsg, 2*outboxLookupBatch+1)
	for i := range msgs {
		id := fmt.Sprintf("event-%d", i)
		msgs[i] = outMsg{subject: "perps.125.chain.block", e: delivery.Envelope{EventID: id, SchemaVersion: 1}, wire: []byte(id)}
	}
	if err := enqueueAll(ctx, tx, msgs); err != nil {
		t.Fatal(err)
	}
	if err := enqueueAll(ctx, tx, msgs); err != nil {
		t.Fatal(err)
	}
	var n int
	if err := tx.QueryRow("SELECT count(*) FROM perps.delivery_outbox").Scan(&n); err != nil || n != len(msgs) {
		t.Fatalf("stored %d rows: %v", n, err)
	}
	for _, i := range []int{outboxLookupBatch - 1, outboxLookupBatch, len(msgs) - 1} {
		wire := msgs[i].wire
		msgs[i].wire = []byte("different")
		if err := enqueueAll(ctx, tx, msgs); !errors.Is(err, delivery.ErrIntegrity) {
			t.Fatalf("conflict at %d: %v", i, err)
		}
		msgs[i].wire = wire
	}
}

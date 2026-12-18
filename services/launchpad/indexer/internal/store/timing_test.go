package store

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/core/indexer/internal/store/canonicaltest"
	"github.com/jackc/pgx/v5"
)

func TestCommitRoundTripsIncludeProjectionAndEpoch(t *testing.T) {
	_, pool := canonicaltest.New(t)
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	st, err := NewCanonicalStore(pool, func(ctx context.Context, tx pgx.Tx) error {
		_, err := tx.Exec(ctx, "SELECT 1")
		return err
	})
	if err != nil {
		t.Fatal(err)
	}
	fence, err := st.AcquireLease(ctx, 125, "live", "owner", 30*time.Second)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = pool.Exec(ctx, "INSERT INTO indexer.indexer_ingest_watermarks VALUES(125,'live',100,100)"); err != nil {
		t.Fatal(err)
	}
	b := CanonicalBatch{ChainID: 125, StreamID: "live", Owner: "owner", BatchID: "batch101", Fence: fence, PreviousHeight: 100,
		Blocks: []BlockCompleteness{{Height: 101, Hash: "0x" + strings.Repeat("1", 64), FetchComplete: true, RequiredDecodeComplete: true}}}
	var stats CommitStats
	err = st.CommitCanonical(WithCommitStats(ctx, &stats), b, func(ctx context.Context, st *Store) error {
		rows, err := st.db.Query(ctx, "SELECT 1")
		if err != nil {
			return err
		}
		rows.Close()
		return rows.Err()
	})
	if err != nil {
		t.Fatal(err)
	}
	// Two epoch checks, fence, locked watermark, block, projection, watermark update, commit record.
	if stats.RoundTrips != 8 || stats.FenceWait <= 0 {
		t.Fatalf("commit stats %+v", stats)
	}
}

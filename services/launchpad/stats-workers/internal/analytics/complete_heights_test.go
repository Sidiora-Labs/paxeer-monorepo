package analytics_test

import (
	"context"
	"os"
	"testing"

	"github.com/Sidiora-Technologies/KindleLaunch/core/stats-workers/internal/internaltest"
)

// Compare every subrange against the former predicate, including holes
// already present at migration and repairs made after the initial proof.
func TestCompleteHeightsMatchesRangeCount(t *testing.T) {
	ctx := context.Background()
	db := internaltest.NewPostgres(t)
	exec := func(q string) {
		t.Helper()
		if _, err := db.Exec(ctx, q); err != nil {
			t.Fatal(err)
		}
	}
	exec("CREATE SCHEMA indexer")
	migrate := func(id string) {
		t.Helper()
		sql, err := os.ReadFile("../../../../../migrations/" + id + ".sql")
		if err != nil {
			t.Fatal(err)
		}
		exec(string(sql))
	}
	migrate("60000")
	exec(`INSERT INTO indexer.indexer_block_completeness
        SELECT 125,s,h,'hash',0,s='other' OR h<>4,true
        FROM generate_series(1,8) h CROSS JOIN (VALUES ('canonical'),('other')) streams(s)
        WHERE s='other' OR h<>6`)
	migrate("60012")
	for _, change := range []string{
		"SELECT 1",
		"UPDATE indexer.indexer_block_completeness SET fetch_complete=true WHERE height=4",
		"INSERT INTO indexer.indexer_block_completeness VALUES (125,'canonical',6,'hash',0,true,true)",
		"UPDATE indexer.indexer_block_completeness SET block_hash='new' WHERE height=3",
		"DELETE FROM indexer.indexer_block_completeness WHERE height=5 AND stream_id='canonical'",
		"UPDATE indexer.indexer_block_completeness SET required_decode_complete=false WHERE height=2",
		"UPDATE indexer.indexer_block_completeness SET stream_id='canonical' WHERE height=5",
		"UPDATE indexer.indexer_block_completeness SET height=9 WHERE height=8",
		"UPDATE indexer.indexer_block_completeness SET chain_id=126 WHERE height=3",
		"TRUNCATE indexer.indexer_block_completeness",
		"INSERT INTO indexer.indexer_block_completeness VALUES (125,'canonical',1,'hash',0,true,true)",
	} {
		exec(change)
		var mismatches int
		err := db.QueryRow(ctx, `SELECT count(*) FROM generate_series(0,9) lo,generate_series(lo,9) hi,
            (VALUES ('canonical'),('other')) streams(s)
            WHERE EXISTS (SELECT 1 FROM indexer.indexer_complete_heights_v1
                WHERE chain_id=125 AND stream_id=s AND heights @> int8range(lo,hi,'[]'))
            <> ((SELECT count(*) FROM indexer.indexer_block_completeness WHERE chain_id=125 AND stream_id=s
                AND height BETWEEN lo AND hi AND fetch_complete AND required_decode_complete)=hi-lo+1)`).Scan(&mismatches)
		if err != nil || mismatches != 0 {
			t.Fatalf("after %s: %d mismatches, %v", change, mismatches, err)
		}
	}
}

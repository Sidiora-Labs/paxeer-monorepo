package l16

import (
	"context"
	"testing"
	"time"
)

func TestBaselineCandidatesAcrossLeaseRanges(t *testing.T) {
	ctx := context.Background()
	s := loadRealMarketStage(t, ctx, "creation")
	a := &BaselineAuthority{pool: s.runtime, schema: "pnl", sourceStream: realMarketStream, consumerID: "pnl", generation: "g1"}
	b := &BaselineAhead{primary: a, batch: 2, now: time.Now}
	check := func(want int) {
		t.Helper()
		rows, err := b.candidates(ctx)
		if err != nil || len(rows) != want {
			t.Fatalf("want %d candidates, got %+v, %v", want, rows, err)
		}
		if want == 1 && rows[0] != (baselineCandidate{realMarketCreator, realMarketToken, baselinePriorityCreation}) {
			t.Fatalf("unexpected candidate %+v", rows[0])
		}
	}
	check(1)
	_, err := s.admin.Exec(ctx, `INSERT INTO pnl.inventory_l16_baselines
 (baseline_digest,consumer_id,projection_generation,partition,wallet,token,creation_height,creation_block_hash,
 source_stream,source_owner,source_epoch,movement_digest,observed_balance_raw,attestation)
 SELECT repeat('a',64),'pnl','g1','125:'||$1::text||':'||$2::text,$1,$2,1,'hash',stream_id,
 owner_instance,fence_token,'digest','0','proof' FROM indexer.indexer_ingest_leases WHERE stream_id=$3`,
		realMarketCreator, realMarketToken, realMarketStream)
	if err != nil {
		t.Fatal(err)
	}
	check(0)
	if _, err = s.admin.Exec(ctx, `UPDATE indexer.indexer_ingest_leases SET fence_token=fence_token+1 WHERE stream_id=$1`, realMarketStream); err != nil {
		t.Fatal(err)
	}
	check(1)
}

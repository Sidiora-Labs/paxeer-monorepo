package records

import (
	"context"
	"testing"
	"time"

	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-data/internal/testdb"
)

func TestInterestAtCurrentMark(t *testing.T) {
	db := testdb.Open(t)
	testdb.SeedPrices(t, db, time.Now())
	testdb.Exec(t, db, `UPDATE perps.mark_prices SET tx_index=1 WHERE block=5`)
	// BTC moved from 83 to 120 in block 5. The event precedes that
	// block's mark, so 166 USD represents two contracts per side.
	testdb.Exec(t, db, `INSERT INTO perps.open_interest
 (block,block_hash,tx_index,log_index,sub,tx_hash,receipt_kind,block_time,emitter,kind,account,
 market_id,long_oi,short_oi,delta_usd,is_increase)
 SELECT 5,block_hash,0,0,0,tx_hash,receipt_kind,block_time,emitter,'oi',account,
 market_id,166e18,166e18,166e18,true FROM perps.mark_prices WHERE market_id=0 AND block=2 AND sub=1`)
	ctx := context.Background()
	reader, err := NewSymbol(db)
	if err != nil {
		t.Fatal(err)
	}
	stats, err := reader.Stats(ctx, "BTC")
	if err != nil || stats.OpenInterest != 480 {
		t.Fatalf("stats %+v, error %v", stats, err)
	}
}

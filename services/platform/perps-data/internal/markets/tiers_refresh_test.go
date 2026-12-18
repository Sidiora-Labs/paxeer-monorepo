package markets

import (
	"context"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-data/internal/testdb"
	"math/big"
	"testing"
)

func TestTierRefresh(t *testing.T) {
	db := testdb.Open(t)
	tx, err := db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback()
	one := marginTier{big.NewInt(1), big.NewInt(2), big.NewInt(3), big.NewInt(4)}
	two := marginTier{big.NewInt(5), big.NewInt(6), big.NewInt(7), big.NewInt(8)}
	for _, step := range []struct {
		tiers  []marginTier
		height int64
		want   string
	}{
		{[]marginTier{one, two}, 1, "0/1/1,1/5/1"},
		{[]marginTier{one, two}, 1, "0/1/1,1/5/1"},
		{[]marginTier{two}, 2, "0/5/2"},
		{nil, 3, ""},
	} {
		if err := writeTiers(context.Background(), tx, "0", step.tiers, step.height); err != nil {
			t.Fatal(err)
		}
		var got string
		if err := tx.QueryRow(`SELECT coalesce(string_agg(concat_ws('/',tier,lower_bound_usd,refreshed_block),',' ORDER BY tier),'') FROM perps.market_tiers WHERE market_id=0`).Scan(&got); err != nil {
			t.Fatal(err)
		}
		if got != step.want {
			t.Fatalf("tiers %q, want %q", got, step.want)
		}
	}
}

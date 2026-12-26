package graphql

import (
	"testing"

	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-data/internal/freshness"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-data/internal/testdb"
)

func TestMarketFreshness(t *testing.T) {
	db := testdb.Open(t)
	ts, age, stale := uint64(1700000000123), uint64(20000), false
	s, err := NewSchemaWithPrices(db, func() map[string]freshness.Fields {
		return map[string]freshness.Fields{"0": {PriceTime: &ts, PriceStale: &stale, PriceMaxAgeMs: &age}}
	})
	if err != nil {
		t.Fatal(err)
	}
	check(t, s, `{ market(marketId: 0) { symbol price_time price_stale price_max_age_ms } }`,
		`{"market":{"symbol":"BTC","price_time":1700000000123,"price_stale":false,"price_max_age_ms":20000}}`)
	check(t, s, `{ market(marketId: 1) { price_time price_stale price_max_age_ms } }`,
		`{"market":{"price_time":null,"price_stale":null,"price_max_age_ms":null}}`)
}

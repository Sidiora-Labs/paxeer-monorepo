package feeds

import (
	"bytes"
	"encoding/json"
	"testing"

	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-data/internal/freshness"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-data/internal/testdb"
)

func TestMarketFreshnessFrames(t *testing.T) {
	p, err := NewProviders(t.Context(), testdb.Open(t), nil)
	if err != nil {
		t.Fatal(err)
	}
	ids := p.MarketIDs()
	if len(ids) != 18 || ids[0] != "0" || ids[1] != "1" {
		t.Fatalf("listed IDs %q", ids)
	}
	ts, age, stale := uint64(1700000000123), uint64(20000), true
	sample := map[string]freshness.Fields{"0": {PriceTime: &ts, PriceStale: &stale, PriceMaxAgeMs: &age}}
	p.Prices = func() map[string]freshness.Fields { return sample }
	const fields = `"price_time":1700000000123,"price_stale":true,"price_max_age_ms":20000`
	for _, topic := range []string{TopicMarketsAll, "BTC@market"} {
		p.Subscribed(topic)
		if err := p.Load(t.Context(), topic); err != nil {
			t.Fatal(err)
		}
		raw, ok := p.Held(topic)
		if !ok || !bytes.Contains(raw, []byte(fields)) {
			t.Fatalf("%s: %s", topic, raw)
		}
	}
	frames := p.marketFrames(t.Context(), []string{"BTC"})
	if len(frames) != 3 {
		t.Fatalf("got %d frames", len(frames))
	}
	sample = nil
	for _, frame := range frames {
		if frame.Topic == TopicMarketsTotals {
			continue
		}
		if !bytes.Contains(frame.Data, []byte(fields)) {
			t.Errorf("no verdict in %s", frame.Topic)
		}
		raw, ok := p.Held(frame.Topic)
		want := bytes.Replace(frame.Data, []byte(fields), []byte(`"price_time":null,"price_stale":null,"price_max_age_ms":null`), 1)
		if !ok || !json.Valid(raw) || !bytes.Equal(raw, want) {
			t.Errorf("expired snapshot %s: %s", frame.Topic, raw)
		}
	}
}

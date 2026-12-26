package rest

import (
	"bytes"
	"encoding/json"
	"net/http"
	"testing"
	"time"

	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-data/internal/freshness"
)

func TestOldPriceDisclosure(t *testing.T) {
	db := openDB(t)
	at := time.UnixMilli(1700000000000).UTC()
	markPrice(t, db, 0, 40, at, "70000", "69999")
	venue, err := NewVenue(db)
	if err != nil {
		t.Fatal(err)
	}
	markets, err := NewMarkets(db, nil)
	if err != nil {
		t.Fatal(err)
	}
	ts, age, stale := uint64(at.Add(-2*time.Minute).UnixMilli()), uint64(20000), true
	sample := map[string]freshness.Fields{"0": {PriceTime: &ts, PriceStale: &stale, PriceMaxAgeMs: &age}}
	read := func() map[string]freshness.Fields { return sample }
	venue.Prices, markets.Prices = read, read
	mux := http.NewServeMux()
	venue.Register(mux)
	markets.Register(mux)
	check := func(path string, body json.RawMessage, wantTime, wantStale, wantAge string) {
		t.Helper()
		var row map[string]json.RawMessage
		if body[0] == '[' {
			var rows []map[string]json.RawMessage
			if err := json.Unmarshal(body, &rows); err != nil {
				t.Fatal(err)
			}
			row = rows[0]
		} else if err := json.Unmarshal(body, &row); err != nil {
			t.Fatal(err)
		}
		for key, want := range map[string]string{"price_time": wantTime, "price_stale": wantStale, "price_max_age_ms": wantAge} {
			if string(row[key]) != want {
				t.Fatalf("%s: %s = %s, want %s", path, key, row[key], want)
			}
		}
		if updated, ok := row["updated_at"]; ok && string(updated) != "1700000000000" {
			t.Fatalf("updated_at changed: %s", updated)
		}
	}
	for _, path := range []string{"/api/tickers", "/api/markets/tickers", "/api/ticker/btc", "/api/markets/ticker/BTC"} {
		check(path, venueData(t, mux, path), "1699999880000", "true", "20000")
	}
	tickers := venueData(t, mux, "/api/tickers")
	all := serveOK(t, mux, "/api/markets")["markets"]
	check("all", all, "1699999880000", "true", "20000")
	check("one", serveOK(t, mux, "/api/markets/btc")["market"], "1699999880000", "true", "20000")
	sample = nil
	for _, pair := range []struct {
		path          string
		before, after json.RawMessage
	}{
		{"/api/tickers", tickers, venueData(t, mux, "/api/tickers")},
		{"/api/markets", all, serveOK(t, mux, "/api/markets")["markets"]},
	} {
		check(pair.path, pair.after, "null", "null", "null")
		want := bytes.Replace(pair.before, []byte(`"price_time":1699999880000,"price_stale":true,"price_max_age_ms":20000`),
			[]byte(`"price_time":null,"price_stale":null,"price_max_age_ms":null`), 1)
		if !bytes.Equal(want, pair.after) {
			t.Fatalf("%s: expiry changed existing fields", pair.path)
		}
	}
}

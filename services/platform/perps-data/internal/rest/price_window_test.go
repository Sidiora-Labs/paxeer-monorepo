package rest

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"

	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-data/internal/delivery"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-data/internal/feeds"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-data/internal/testdb"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-data/internal/ws"
)

func TestMarkPrice24h(t *testing.T) {
	db := testdb.Open(t)
	now := time.Now().UTC().Truncate(time.Millisecond)
	testdb.SeedPrices(t, db, now)
	// BTC's current mark (120) is above the old index (83) but below the old mark (150).
	testdb.Exec(t, db, `UPDATE perps.mark_prices SET mark_price = 150e18 WHERE market_id = 0 AND sub = 1`)
	// SOL only has recent prices. AVAX has an old index but no mark.
	testdb.Exec(t, db, `UPDATE perps.markets SET listed_at = $1 WHERE market_id = 2`, now.Add(-3*time.Hour))
	testdb.Exec(t, db, `UPDATE perps.index_prices SET market_id = 3 WHERE block = 2`)
	// A zero mark and history from before listing are unusable as denominators.
	markPrice(t, db, 5, 0, now.Add(-31*time.Hour), "0", "75")
	testdb.Exec(t, db, `UPDATE perps.mark_prices SET market_id = 6 WHERE block = 1`)
	testdb.Exec(t, db, `UPDATE perps.markets SET listed_at = $1 WHERE market_id = 6`, now.Add(-time.Hour))

	markets, err := NewMarkets(db, func() time.Time { return now })
	if err != nil {
		t.Fatal(err)
	}
	venue, err := NewVenue(db)
	if err != nil {
		t.Fatal(err)
	}
	mux := http.NewServeMux()
	markets.Register(mux)
	venue.Register(mux)
	p, err := feeds.NewProviders(context.Background(), db, nil)
	if err != nil {
		t.Fatal(err)
	}
	snapshot := func(topic string) json.RawMessage {
		t.Helper()
		raw, err := p.Snapshot(context.Background(), topic)
		if err != nil {
			t.Fatal(err)
		}
		return raw
	}
	rows := func(raw json.RawMessage) []json.RawMessage {
		t.Helper()
		var entries []json.RawMessage
		if err := json.Unmarshal(raw, &entries); err != nil {
			t.Fatal(err)
		}
		return entries
	}
	all := rows(serveOK(t, mux, "/api/markets")["markets"])
	tickers := rows(serveOK(t, mux, "/api/tickers")["data"])
	frames := rows(snapshot(feeds.TopicMarketsAll))
	// Original BTC wire rows. Only the block time and next funding hour vary.
	const market = `{"market_id":"0","symbol":"BTC","symbol_full":"Bitcoin","price":120,"change_24h":null,"price_24h":83,` +
		`"volume_24h":0,"open_interest":0,"funding_8h":null,"last_funding_rate_hourly":null,"volume_7d":0,` +
		`"volume_30d":0,"trades_count":0,"last_updated":%s,"perp_mark_price":120,"perp_index_price":120,` +
		`"perp_basis_bps":0,"perp_funding_rate":null,"perp_next_funding_ms":%d,"perp_long_short_ratio":null,` +
		`"perp_liq_volume_24h":0,"perp_oi_contracts":0,"perp_oi_usd":0,"perp_volume_24h_contracts":0,` +
		`"perp_volume_24h_usd":0,"price_time":null,"price_stale":null,"price_max_age_ms":null}`
	const entry = `{"symbol":"PERP_BTC_USDC","paxeerSymbol":"BTC","mark_price":120,"price_24h":150,"updated_at":%s,` +
		`"index_price":120,"open_interest":null,"last_funding_rate_hourly":null,"last_funding_rate":null,` +
		`"24h_open":null,"24h_close":null,"24h_high":null,"24h_low":null,"24h_amount":0,"24h_volume":0,` +
		`"price_time":null,"price_stale":null,"price_max_age_ms":null}`
	const ticker = `{"symbol":"BTC","index_price":120,"mark_price":120,"price_24h":150,"updated_at":%s,` +
		`"last_funding_rate_hourly":null,"last_funding_rate":null,"open_interest":null,"volume_24h":0,` +
		`"price_time":null,"price_stale":null,"price_max_age_ms":null}`
	at := strconv.FormatInt(now.Add(-2*time.Hour).UnixMilli(), 10)
	next := now.Truncate(time.Hour).Add(time.Hour).UnixMilli()
	streamMarket := strings.TrimSuffix(fmt.Sprintf(market, "null", next), "}") + `,"mark_time":` + at + "}"
	for i, tc := range []struct{ symbol, index, legacyTicker, mark string }{
		{"BTC", "83", "150", "150"},
		{"ETH", "85", "90", "90"},
		{"SOL", "null", "null", "null"},
		{"AVAX", "84", "null", "null"},
		{"LINK", "null", "null", "null"},
		{"TSLA", "75", "0", "null"},
		{"NVDA", "70", "70", "null"},
	} {
		t.Run(tc.symbol, func(t *testing.T) {
			check := func(source string, raw json.RawMessage, old, original string) {
				t.Helper()
				var row map[string]json.RawMessage
				if err := json.Unmarshal(raw, &row); err != nil {
					t.Fatal(err)
				}
				if got := string(row["price_24h"]); got != old {
					t.Errorf("%s price_24h = %s, want %s", source, got, old)
				}
				if got := string(row["mark_price_24h"]); got != tc.mark {
					t.Errorf("%s mark_price_24h = %q, want %s", source, got, tc.mark)
				}
				if tc.symbol == "BTC" {
					got := strings.Replace(string(raw), `,"mark_price_24h":150`, "", 1)
					if got != original {
						t.Errorf("%s changed old fields:\n%s\nwant:\n%s", source, got, original)
					}
				}
			}
			check("/api/markets", all[i], tc.index, fmt.Sprintf(market, at, next))
			check("/api/markets/"+tc.symbol, serveOK(t, mux, "/api/markets/"+tc.symbol)["market"], tc.index, fmt.Sprintf(market, at, next))
			check("/api/tickers", tickers[i], tc.legacyTicker, fmt.Sprintf(entry, at))
			check("/api/ticker/"+tc.symbol, serveOK(t, mux, "/api/ticker/"+tc.symbol)["data"], tc.legacyTicker, fmt.Sprintf(ticker, at))
			check(feeds.TopicMarketsAll, frames[i], tc.index, streamMarket)
			check(tc.symbol+"@market", snapshot(tc.symbol+"@market"), tc.index, streamMarket)
		})
	}
}

func TestPriceWindow(t *testing.T) {
	db := testdb.Open(t)
	now := time.Now().UTC().Truncate(time.Millisecond)
	testdb.SeedPrices(t, db, now)
	// BTC has price history but no fills. ETH's fill change remains independent
	// of both the historical index price and the historical mark price.
	fill(t, db, 1, 5, 0, now.Add(-2*time.Hour), true, "100", "1000")
	fill(t, db, 1, 6, 0, now.Add(-time.Hour), false, "125", "1500")
	rollingStats(t, db, 1, "2500", "2500", "2500", 2, "0", "0", "100")
	testdb.Exec(t, db, `UPDATE perps.market_stats_rolling SET last_price = $1, high_24h = $1, low_24h = $2 WHERE market_id = 1`, e18(t, "125"), e18(t, "100"))
	markets, err := NewMarkets(db, func() time.Time { return now })
	if err != nil {
		t.Fatal(err)
	}
	venue, err := NewVenue(db)
	if err != nil {
		t.Fatal(err)
	}
	mux := http.NewServeMux()
	markets.Register(mux)
	venue.Register(mux)
	p, err := feeds.NewProviders(context.Background(), db, nil)
	if err != nil {
		t.Fatal(err)
	}
	hub, err := ws.NewHub(priceWindowSocketFeeds{p}, 125, "price-window", nil)
	if err != nil {
		t.Fatal(err)
	}
	socketServer, err := ws.NewServer("price-window", p.Served, ws.DefaultLimits())
	if err != nil {
		t.Fatal(err)
	}
	socketServer.OnSubscribe, socketServer.OnUnsubscribe, socketServer.OnClose = hub.Subscribe, hub.Unsubscribe, hub.Leave
	mux.Handle("GET /ws", socketServer)
	server := httptest.NewServer(mux)
	defer server.Close()
	client := server.Client()
	client.Timeout = 10 * time.Second
	conn, _, err := websocket.DefaultDialer.Dial("ws"+strings.TrimPrefix(server.URL, "http")+"/ws", nil)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	snapshot := func(topic string) []byte {
		t.Helper()
		if err := conn.WriteJSON(ws.ClientFrame{Event: ws.EventSubscribe, Topic: topic}); err != nil {
			t.Fatal(err)
		}
		if err := conn.SetReadDeadline(time.Now().Add(10 * time.Second)); err != nil {
			t.Fatal(err)
		}
		for {
			var frame struct {
				Event    string          `json:"event"`
				Topic    string          `json:"topic"`
				Snapshot bool            `json:"snapshot"`
				Data     json.RawMessage `json:"data"`
			}
			if err := conn.ReadJSON(&frame); err != nil {
				t.Fatal(err)
			}
			if frame.Event == "error" {
				t.Fatalf("socket error for %s", topic)
			}
			if frame.Topic == topic && frame.Snapshot {
				return frame.Data
			}
		}
	}
	read := func(path, fieldName string) map[string]json.RawMessage {
		t.Helper()
		return field[map[string]json.RawMessage](t, ProofRESTGet(t, client, server.URL, path, http.StatusOK), fieldName)
	}
	checkMarket := func(rec map[string]json.RawMessage, want *float64, extra ...string) {
		t.Helper()
		wantKeys(t, rec, append(slices.Clone(recordFields), extra...)...)
		if want == nil {
			wantNull(t, rec, "price_24h")
		} else {
			wantNumber(t, rec, "price_24h", *want)
		}
	}
	btc := 83.0
	eth := 85.0
	allBody := ProofRESTGet(t, client, server.URL, "/api/markets", http.StatusOK)
	all := field[[]map[string]json.RawMessage](t, allBody, "markets")
	checkMarket(all[0], &btc)
	checkMarket(all[1], &eth)
	checkMarket(all[2], nil)
	checkMarket(all[3], nil)
	for _, tc := range []struct {
		symbol string
		price  *float64
	}{{"BTC", &btc}, {"ETH", &eth}, {"SOL", nil}, {"AVAX", nil}} {
		rec := read("/api/markets/"+tc.symbol, "market")
		checkMarket(rec, tc.price)
		if tc.symbol == "BTC" {
			wantNull(t, rec, "change_24h")
			wantNumber(t, rec, "price", 120)
		}
		if tc.symbol == "ETH" {
			wantNumber(t, rec, "change_24h", 0.25)
			wantNumber(t, rec, "price", 150)
		}
		raw := snapshot(tc.symbol + "@market")
		var topic map[string]json.RawMessage
		if err := json.Unmarshal(raw, &topic); err != nil {
			t.Fatal(err)
		}
		if tc.symbol == "ETH" {
			wantNumber(t, topic, "last_price", 125)
			checkMarket(topic, tc.price, "last_price", "mark_time")
		} else {
			checkMarket(topic, tc.price, "mark_time")
		}
		if tc.symbol == "AVAX" {
			wantNull(t, topic, "mark_time")
		} else {
			wantNumber(t, topic, "mark_time", float64(now.Add(-2*time.Hour).UnixMilli()))
		}
		if string(topic["mark_price_24h"]) != string(rec["mark_price_24h"]) {
			t.Fatalf("%s mark_price_24h differs from REST", tc.symbol)
		}
		if tc.symbol == "BTC" {
			wantNull(t, topic, "change_24h")
		}
	}
	raw := snapshot(feeds.TopicMarketsAll)
	var topics []map[string]json.RawMessage
	if err := json.Unmarshal(raw, &topics); err != nil {
		t.Fatal(err)
	}
	if len(topics) != len(all) {
		t.Fatalf("topics %d, records %d", len(topics), len(all))
	}
	for i := range topics {
		for _, key := range []string{"price_24h", "mark_price_24h"} {
			if string(topics[i][key]) != string(all[i][key]) {
				t.Fatalf("market %d %s differs: %s / %s", i, key, topics[i][key], all[i][key])
			}
		}
	}
	for _, prefix := range []string{"/api", "/api/markets"} {
		body := ProofRESTGet(t, client, server.URL, prefix+"/tickers", http.StatusOK)
		entries := field[[]map[string]json.RawMessage](t, body, "data")
		if len(entries) != len(all) {
			t.Fatalf("tickers %d, markets %d", len(entries), len(all))
		}
		for i, tc := range []struct {
			symbol string
			price  *float64
		}{{"BTC", &btc}, {"ETH", nil}, {"SOL", nil}, {"AVAX", nil}} {
			ticker := read(prefix+"/ticker/"+tc.symbol, "data")
			entry := entries[i]
			for _, row := range []map[string]json.RawMessage{ticker, entry} {
				if string(row["mark_price_24h"]) != string(row["price_24h"]) || string(row["mark_price_24h"]) != string(all[i]["mark_price_24h"]) {
					t.Fatalf("%s %s historical mark differs: %s", prefix, tc.symbol, row)
				}
			}
			if tc.symbol == "ETH" {
				wantNumber(t, ticker, "price_24h", 90)
				wantNumber(t, entry, "price_24h", 90)
				for name, want := range map[string]float64{"24h_open": 100, "24h_close": 125, "24h_high": 125, "24h_low": 100, "24h_amount": 22, "24h_volume": 2500} {
					wantNumber(t, entry, name, want)
				}
				wantNumber(t, ticker, "index_price", 150)
				wantNumber(t, ticker, "mark_price", 130)
			} else if tc.price != nil {
				wantNumber(t, ticker, "price_24h", *tc.price)
				wantNumber(t, entry, "price_24h", *tc.price)
			} else {
				wantNull(t, ticker, "price_24h")
				wantNull(t, entry, "price_24h")
			}
			if tc.symbol == "AVAX" {
				wantNull(t, ticker, "updated_at")
				wantNull(t, entry, "updated_at")
			} else {
				wantAt := now.Add(-2 * time.Hour).UnixMilli()
				if got := field[int64](t, entry, "updated_at"); got != wantAt {
					t.Fatalf("%s entry timestamp %d, want %d", tc.symbol, got, wantAt)
				}
				if got := field[int64](t, ticker, "updated_at"); got != wantAt {
					t.Fatalf("%s ticker timestamp %d, want %d", tc.symbol, got, wantAt)
				}
			}
		}
	}
}

// priceWindowSocketFeeds converts the feed frame type at the hub boundary;
// every read and timed frame is produced by the database-backed Providers.
type priceWindowSocketFeeds struct{ *feeds.Providers }

func (p priceWindowSocketFeeds) Message(ctx context.Context, subject string, env delivery.Envelope) ([]ws.Frame, []string, error) {
	frames, topics, err := p.Providers.Message(ctx, subject, env)
	out := make([]ws.Frame, len(frames))
	for i, frame := range frames {
		out[i] = ws.Frame(frame)
	}
	return out, topics, err
}

func (p priceWindowSocketFeeds) Run(ctx context.Context, emit func(ws.Frame)) error {
	return p.Providers.Run(ctx, func(frame feeds.Frame) { emit(ws.Frame(frame)) })
}

func TestQuietMarketPlans(t *testing.T) {
	db := testdb.Open(t)
	cutoff := time.Now().Add(-24 * time.Hour)
	testdb.SeedQuietMarkets(t, db, cutoff)
	testdb.CheckAggregatePlan(t, db, venueTickersSQL, usdScale, "")
	testdb.CheckAggregatePlan(t, db, marketRecordsSQL, usdScale, cutoff, nil)
	testdb.CheckAggregatePlan(t, db, spotIndexPriceSQL, 0)
}

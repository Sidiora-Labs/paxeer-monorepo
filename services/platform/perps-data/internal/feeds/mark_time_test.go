package feeds

import (
	"bytes"
	"context"
	"database/sql"
	"database/sql/driver"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"slices"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-data/internal/delivery"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-data/internal/freshness"
)

type markFact struct {
	key       rowKey
	price, at driver.Value
}

// markNode supplies the SQL reads of the real providers. BTC has a changing
// mark history and a newer index. ETH has only an index.
type markNode struct {
	history []markFact
	queries int
}

func (n *markNode) Connect(context.Context) (driver.Conn, error) { return n, nil }
func (n *markNode) Driver() driver.Driver                        { return n }
func (n *markNode) Open(string) (driver.Conn, error)             { return n, nil }
func (*markNode) Begin() (driver.Tx, error)                      { return nil, errors.New("unexpected transaction") }
func (*markNode) Prepare(string) (driver.Stmt, error)            { return nil, errors.New("unexpected prepare") }
func (*markNode) Close() error                                   { return nil }

type markRows [][]driver.Value

func (r *markRows) Columns() []string { return make([]string, len((*r)[0])) }
func (*markRows) Close() error        { return nil }
func (r *markRows) Next(dst []driver.Value) error {
	if len(*r) == 0 {
		return io.EOF
	}
	copy(dst, (*r)[0])
	*r = (*r)[1:]
	return nil
}

func (n *markNode) QueryContext(_ context.Context, query string, args []driver.NamedValue) (driver.Rows, error) {
	n.queries++
	switch {
	case query == marketsSQL:
		return &markRows{{"0", "BTC"}, {"1", "ETH"}}, nil
	case strings.HasPrefix(query, "WITH mark_bound"):
		return &markRows{{"0", nil, nil, false}, {"1", nil, nil, false}}, nil
	case strings.HasPrefix(query, rollingSQL):
		rows := markRows{
			{"0", "BTC", "Bitcoin", "7", "30", int64(4), nil, time.UnixMilli(1700000000000), "2", "1", nil, nil, "99"},
			{"1", "ETH", "Ether", nil, nil, nil, nil, nil, nil, nil, nil, nil, nil},
		}
		if len(args) == 3 {
			if args[2].Value == "0" {
				rows = rows[:1]
			} else {
				rows = rows[1:]
			}
		}
		return &rows, nil
	case strings.HasPrefix(query, "SELECT (array_agg(f.price"):
		return &markRows{{nil, nil, nil, "0", "0"}}, nil
	case strings.HasPrefix(query, "SELECT oi.long_oi"):
		return &markRows{{nil, nil, nil, nil}}, nil
	case strings.HasPrefix(query, "SELECT mp.mark_price / $2::numeric, i.index_price / $2::numeric,"):
		// Only simulate the canonical seek. A second lookup or a change
		// to arrival order must not silently pass against this fixture.
		sql := strings.Join(strings.Fields(query), " ")
		if !strings.Contains(sql, "FROM perps.mark_prices WHERE market_id >= m.market_id AND market_id <= m.market_id AND block = ( SELECT block FROM perps.mark_prices WHERE market_id >= m.market_id AND market_id <= m.market_id ORDER BY market_id DESC, block DESC LIMIT 1) ORDER BY tx_index DESC, log_index DESC, sub DESC LIMIT 1) mp ON true") {
			return nil, fmt.Errorf("unexpected mark ordering: %s", sql)
		}
		var mark markFact
		if args[0].Value == "0" && len(n.history) > 0 {
			mark = slices.MaxFunc(n.history, func(a, b markFact) int { return a.key.compare(b.key) })
		}
		row := []driver.Value{mark.price, "100", nil}
		columns, _, _ := strings.Cut(sql, " FROM ")
		switch {
		case strings.HasSuffix(columns, ", i.block_time"):
			row = append(row, time.UnixMilli(1700000088888))
		case strings.HasSuffix(columns, ", mp.block_time"):
			row = append(row, mark.at)
		default:
			return nil, fmt.Errorf("unexpected mark projection: %s", columns)
		}
		return &markRows{row}, nil
	default:
		return nil, fmt.Errorf("unexpected query: %s", query)
	}
}

func newMarkFeed(t *testing.T, history ...markFact) (*Providers, *markNode) {
	t.Helper()
	node := &markNode{history: history}
	db := sql.OpenDB(node)
	t.Cleanup(func() { _ = db.Close() })
	p, err := NewProviders(t.Context(), db, nil)
	if err != nil {
		t.Fatal(err)
	}
	ts := uint64(1700000099999)
	p.Prices = func() map[string]freshness.Fields { return map[string]freshness.Fields{"0": {PriceTime: &ts}} }
	p.lastMarkets, p.lastStats = time.Now(), time.Now()
	node.checkQueries(t, 1)
	return p, node
}

func (n *markNode) checkQueries(t *testing.T, want int) {
	t.Helper()
	if n.queries != want {
		t.Fatalf("got %d SQL statements, want %d", n.queries, want)
	}
	n.queries = 0
}

func checkMark(t *testing.T, raw []byte, price, ms string) {
	t.Helper()
	var fields map[string]json.RawMessage
	if err := json.Unmarshal(raw, &fields); err != nil {
		t.Fatal(err)
	}
	if string(fields["perp_mark_price"]) != price || string(fields["mark_time"]) != ms {
		t.Errorf("got price %s, mark_time %q, want %s at %s", fields["perp_mark_price"], fields["mark_time"], price, ms)
	}
}

func TestMarketMarkTimeSnapshots(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		p, n := newMarkFeed(t, markFact{rowKey{9}, "101", time.UnixMicro(1700000000123999)})
		// BASE bodies at the synctest clock's first hour. Compare raw
		// bytes so a changed key, value, order or null cannot hide.
		const btc = `{"market_id":"0","symbol":"BTC","symbol_full":"Bitcoin","price":100,"change_24h":null,"price_24h":null,"mark_price_24h":null,"volume_24h":0,"open_interest":0,"funding_8h":null,"last_funding_rate_hourly":null,"volume_7d":7,"volume_30d":30,"trades_count":4,"last_updated":1700000000000,"last_price":99,"perp_mark_price":101,"perp_index_price":100,"perp_basis_bps":null,"perp_funding_rate":null,"perp_next_funding_ms":946688400000,"perp_long_short_ratio":null,"perp_liq_volume_24h":0,"perp_oi_contracts":1,"perp_oi_usd":0,"perp_volume_24h_contracts":2,"perp_volume_24h_usd":0,"price_time":1700000099999,"price_stale":null,"price_max_age_ms":null}`
		const eth = `{"market_id":"1","symbol":"ETH","symbol_full":"Ether","price":100,"change_24h":null,"price_24h":null,"mark_price_24h":null,"volume_24h":0,"open_interest":0,"funding_8h":null,"last_funding_rate_hourly":null,"volume_7d":0,"volume_30d":0,"trades_count":0,"last_updated":null,"perp_mark_price":null,"perp_index_price":100,"perp_basis_bps":null,"perp_funding_rate":null,"perp_next_funding_ms":946688400000,"perp_long_short_ratio":null,"perp_liq_volume_24h":0,"perp_oi_contracts":null,"perp_oi_usd":0,"perp_volume_24h_contracts":0,"perp_volume_24h_usd":0,"price_time":null,"price_stale":null,"price_max_age_ms":null}`
		before := map[string]string{TopicMarketsAll: "[" + btc + "," + eth + "]", "BTC@market": btc, "ETH@market": eth}
		first := map[string]json.RawMessage{}
		for _, topic := range []string{TopicMarketsAll, "BTC@market", "ETH@market"} {
			p.Subscribed(topic)
			if err := p.Load(t.Context(), topic); err != nil {
				t.Fatal(err)
			}
			if topic == TopicMarketsAll {
				n.checkQueries(t, 8)
			} else {
				n.checkQueries(t, 5)
			}
			body, ok := p.Held(topic)
			if !ok {
				t.Fatal(topic)
			}
			n.checkQueries(t, 0)
			first[topic] = body
			without := bytes.ReplaceAll(body, []byte(`,"mark_time":1700000000123`), nil)
			without = bytes.ReplaceAll(without, []byte(`,"mark_time":null`), nil)
			if string(without) != before[topic] {
				t.Errorf("changed BASE bytes %s: %s", topic, without)
			}
		}
		checkMark(t, first["BTC@market"], "101", "1700000000123")
		checkMark(t, first["ETH@market"], "null", "null")
		if want := "[" + string(first["BTC@market"]) + "," + string(first["ETH@market"]) + "]"; string(first[TopicMarketsAll]) != want {
			t.Error("all and single snapshots differ")
		}
		frames := p.bodyFrames(t.Context(), p.lastMarkets.Add(5*time.Second))
		n.checkQueries(t, 9)
		if len(frames) != 4 {
			t.Fatalf("got %d frames", len(frames))
		}
		for i, topic := range []string{TopicMarketsAll, TopicMarketsTotals, "BTC@market", "ETH@market"} {
			frame := frames[i]
			if frame.Topic != topic {
				t.Fatalf("frame %d: %s", i, frame.Topic)
			}
			if topic == TopicMarketsTotals {
				if string(frame.Data) != `{"total_trades":4,"volume_24h":0,"volume_7d":7,"volume_30d":30,"total_oi":0}` {
					t.Errorf("totals changed: %s", frame.Data)
				}
				continue
			}
			if !bytes.Equal(frame.Data, first[topic]) {
				t.Errorf("%s first answer != frame: %s", topic, frame.Data)
			}
		}
	})
}

func TestMarketMarkTimeMissing(t *testing.T) {
	p, n := newMarkFeed(t)
	for _, tc := range []struct {
		fact  markFact
		price string
	}{
		{markFact{rowKey{1}, "101", nil}, "101"},
		{markFact{rowKey{2}, nil, time.UnixMilli(1700000000123)}, "null"},
	} {
		n.history = append(n.history, tc.fact)
		body, err := p.Snapshot(t.Context(), "BTC@market")
		if err != nil {
			t.Fatal(err)
		}
		n.checkQueries(t, 5)
		checkMark(t, body, tc.price, "null")
	}
}

func TestMarketMarkTimeOrderAndRewind(t *testing.T) {
	at := time.UnixMilli(1700000000123)
	p, n := newMarkFeed(t, markFact{rowKey{5, 2, 3}, "103", at}, markFact{rowKey{5, 1, 9}, "102", at}, markFact{rowKey{5, 2, 1}, "101", at})
	for _, topic := range []string{TopicMarketsAll, "BTC@market"} {
		p.Subscribed(topic)
	}
	check := func(price, ms string) {
		t.Helper()
		frames := p.bodyFrames(t.Context(), p.lastMarkets.Add(5*time.Second))
		n.checkQueries(t, 9)
		if len(frames) != 3 || frames[2].Topic != "BTC@market" {
			t.Fatalf("unexpected frames: %v", frames)
		}
		checkMark(t, frames[2].Data, price, ms)
		if !bytes.HasPrefix(frames[0].Data, append([]byte("["), frames[2].Data...)) {
			t.Error("markets@all disagrees with BTC")
		}
	}
	check("103", "1700000000123")
	n.history = append(n.history, markFact{rowKey{4, 9, 9}, "90", time.UnixMilli(1700000000001)})
	check("103", "1700000000123")
	n.history = n.history[3:]
	_, topics, err := p.Message(t.Context(), "perps.125.chain.rewind", delivery.Envelope{})
	if err != nil || !slices.Equal(topics, []string{"BTC@market", TopicMarketsAll}) {
		t.Fatalf("rewind: %v, %v", topics, err)
	}
	for _, topic := range topics {
		if _, ok := p.Held(topic); ok {
			t.Fatalf("rewind kept %s", topic)
		}
		raw, err := p.Snapshot(t.Context(), topic)
		if err != nil {
			t.Fatal(err)
		}
		if topic == TopicMarketsAll {
			var rows []json.RawMessage
			if err := json.Unmarshal(raw, &rows); err != nil {
				t.Fatal(err)
			}
			raw = rows[0]
		}
		checkMark(t, raw, "90", "1700000000001")
	}
	n.checkQueries(t, 13)
	check("90", "1700000000001")
}

func TestMarketMarkTimeRenewal(t *testing.T) {
	p, n := newMarkFeed(t, markFact{rowKey{1}, "101", time.UnixMilli(1700000000001)})
	p.Subscribed("BTC@market")
	p.Subscribed(TopicMarketsAll)
	start := p.lastMarkets
	renew := func(block int64) {
		t.Helper()
		n.history = append(n.history, markFact{rowKey{block}, "101", time.UnixMilli(1700000000000 + block)})
		frames, topics, err := p.Message(t.Context(), "perps.125.0.mark", delivery.Envelope{})
		if err != nil || len(frames)+len(topics) != 0 {
			t.Fatalf("unexpected mark response: %v %v %v", frames, topics, err)
		}
	}
	renew(2)
	frames := p.bodyFrames(t.Context(), start.Add(BookInterval))
	if len(frames) != 1 || frames[0].Topic != "BTC@market" {
		t.Fatalf("expected queued symbol frame, got %v", frames)
	}
	n.checkQueries(t, 5)
	checkMark(t, frames[0].Data, "101", "1700000000002")
	// A loaded book with unchanged prices suppresses the early update.
	mark, index := 101.0, 100.0
	p.books["BTC@perp_orderbook"] = &bookState{marks: marks{Mark: &mark, Index: &index}}
	renew(3)
	if frames := p.bodyFrames(t.Context(), start.Add(4900*time.Millisecond)); len(frames) != 0 {
		t.Fatalf("extra frames: %v", frames)
	}
	n.checkQueries(t, 1)
	frames = p.bodyFrames(t.Context(), start.Add(5*time.Second))
	n.checkQueries(t, 9)
	if len(frames) != 3 || frames[0].Topic != TopicMarketsAll || frames[2].Topic != "BTC@market" {
		t.Fatalf("unexpected periodic frames: %v", frames)
	}
	checkMark(t, frames[2].Data, "101", "1700000000003")
	if !bytes.HasPrefix(frames[0].Data, append([]byte("["), frames[2].Data...)) {
		t.Error("markets@all missed renewal")
	}
	for _, f := range []Frame{frames[0], frames[2]} {
		if body, ok := p.Held(f.Topic); !ok || !bytes.Equal(body, f.Data) {
			t.Errorf("stale saved %s: %s", f.Topic, body)
		}
	}
	n.checkQueries(t, 0)
}

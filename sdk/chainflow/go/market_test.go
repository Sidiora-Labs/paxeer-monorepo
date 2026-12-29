package chainflowdatagateway

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"os"
	"strings"
	"testing"

	"github.com/Sidiora-Labs/paxeer-monorepo/sdk/chainflow/go/option"
)

func marketFixture(t *testing.T, name string) MarketListResponse {
	t.Helper()
	data, err := os.ReadFile("../fixtures/markets/" + name + ".json")
	if err != nil {
		t.Fatal(err)
	}
	var list MarketListResponse
	if err := json.Unmarshal(data, &list); err != nil {
		t.Fatal(err)
	}
	if len(list.Markets) != 18 {
		t.Fatalf("got %d markets", len(list.Markets))
	}
	return list
}

func marketJSON(t *testing.T, value any) []byte {
	t.Helper()
	data, err := json.Marshal(value)
	if err != nil {
		t.Fatal(err)
	}
	return data
}

func TestMarketSummariesPreserveGuardedPrices(t *testing.T) {
	legacy := marketFixture(t, "legacy")
	for _, row := range legacy.Markets {
		if row.Price == nil || row.PriceStatus != nil {
			t.Fatalf("unexpected legacy %s", row.Symbol)
		}
	}
	unchanged := marketJSON(t, legacy.Markets[1:])
	for _, name := range []string{"unavailable", "held", "future", "missing"} {
		t.Run(name, func(t *testing.T) {
			list := marketFixture(t, name)
			if !bytes.Equal(unchanged, marketJSON(t, list.Markets[1:])) {
				t.Fatal("other markets changed")
			}
			row := list.Markets[0]
			reused := legacy.Markets[0]
			if err := json.Unmarshal([]byte(row.JSON.RawJSON()), &reused); err != nil {
				t.Fatal(err)
			}
			if !bytes.Equal(marketJSON(t, row), marketJSON(t, reused)) {
				t.Fatal("reused record retained previous values")
			}
			var single MarketGetResponse
			if err := json.Unmarshal([]byte(`{"ts":1,"market":`+row.JSON.RawJSON()+`}`), &single); err != nil {
				t.Fatal(err)
			}
			if !bytes.Equal(marketJSON(t, row), marketJSON(t, single.Market)) {
				t.Fatal("single differs from list")
			}
			var roundTrip MarketListResponse
			if err := json.Unmarshal(marketJSON(t, list), &roundTrip); err != nil {
				t.Fatal(err)
			}
			for _, response := range []MarketListResponse{list, roundTrip} {
				row := response.Markets[0]
				eth := response.Markets[1]
				if eth.Change24h == nil || *eth.Change24h != 0 || !eth.JSON.PerpMarkPrice.IsMissing() {
					t.Fatal("expected a real zero change and an omitted mark")
				}
				switch name {
				case "unavailable":
					if row.PriceStatus == nil || *row.PriceStatus != "unavailable" || row.Price != nil || row.Change24h != nil ||
						row.PerpMarkPrice != nil || row.PerpIndexPrice != nil || row.PerpBasisBps != nil {
						t.Fatal("withheld fields must be nil")
					}
					for _, raw := range []string{
						row.JSON.Price.Raw(), row.JSON.Change24h.Raw(),
						row.JSON.PerpMarkPrice.Raw(), row.JSON.PerpIndexPrice.Raw(), row.JSON.PerpBasisBps.Raw(),
					} {
						if raw != "null" {
							t.Fatalf("expected explicit null, got %q", raw)
						}
					}
				case "missing":
					if row.Price != nil || !row.JSON.Price.IsMissing() {
						t.Fatal("expected missing price")
					}
				case "held", "future":
					status := map[string]string{"held": "held", "future": "under_review"}[name]
					if row.Price == nil || *row.Price != 77173 || row.PriceStatus == nil || *row.PriceStatus != status {
						t.Fatal("lost price or status")
					}
				}
			}
		})
	}
}

type tickerUnavailable struct {
	attempts int
	body     string
}

func (f *tickerUnavailable) Do(req *http.Request) (*http.Response, error) {
	f.attempts++
	return &http.Response{
		Request: req, StatusCode: http.StatusServiceUnavailable,
		Header: http.Header{"Retry-After-Ms": {"1"}},
		Body:   io.NopCloser(strings.NewReader(f.body)),
	}, nil
}

func TestSingleTickerExposes503AfterDefaultRetries(t *testing.T) {
	for _, body := range []string{`{"error":"unavailable"}`, "", "temporarily unavailable"} {
		transport := &tickerUnavailable{body: body}
		client := NewClient(option.WithBaseURL("http://mock.invalid"), option.WithHTTPClient(transport))
		result, err := client.Markets.GetTicker(context.Background(), "BTC")
		var apiErr *Error
		if result != nil || !errors.As(err, &apiErr) || apiErr.StatusCode != 503 || transport.attempts != 3 {
			t.Fatalf("body %q: got result %v, error %v after %d attempts", body, result, err, transport.attempts)
		}
	}
}

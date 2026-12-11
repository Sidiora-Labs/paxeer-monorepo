package cache

import (
	"encoding/json"
	"testing"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/core/api/internal/rest"
	"github.com/Sidiora-Technologies/KindleLaunch/core/api/internal/store"
	"github.com/Sidiora-Technologies/KindleLaunch/core/api/internal/store/accountingtest"
	interfaces "github.com/Sidiora-Technologies/KindleLaunch/shared/interfaces/v2"
	"github.com/google/uuid"
)

func TestCandleObservedAtIsSourceTime(t *testing.T) {
	market := accountingtest.New(t)
	fill, position := market.Publish(t)
	market.Commit(t, fill, position)
	// Commit projects the fill's one-minute bar.
	const start = int64(1699999980)
	// The fill's block time: the series stands at this source event.
	sourceTime := "2023-11-14T22:13:20.000Z"
	codec := rest.AccountingV2Handler{SigningKey: make([]byte, 32)}
	request := store.AccountingPageRequest{Pool: accountingtest.Pool, Interval: "1m", From: start * 1000, To: (start + 60) * 1000, Limit: 10}
	source := AccountingProjectionSource{Store: market.Model, Generation: accountingtest.Generation, Candles: true, Request: func(ProjectionRequest) (store.AccountingPageRequest, error) { return request, nil }, Encode: func(page store.AccountingPage) ([]byte, error) {
		return codec.EncodeCachePage(request, true, page, uuid.NewString())
	}}
	before := time.Now().UTC()
	projection, err := source.Fetch(t.Context(), ProjectionRequest{Generation: accountingtest.Generation})
	if err != nil {
		t.Fatal(err)
	}
	if err = interfaces.ValidateJSON("CandlesResponse", projection.Body); err != nil {
		t.Fatalf("candle envelope: %v: %s", err, projection.Body)
	}
	var envelope struct {
		Watermark struct {
			Height     string `json:"height"`
			ObservedAt string `json:"observedAt"`
		} `json:"watermark"`
		GeneratedAt string `json:"generatedAt"`
		Data        struct {
			Items []json.RawMessage `json:"items"`
		} `json:"data"`
	}
	if err = json.Unmarshal(projection.Body, &envelope); err != nil || len(envelope.Data.Items) != 1 {
		t.Fatalf("candle envelope: %s %v", projection.Body, err)
	}
	if envelope.Watermark.Height != fill.Position.Height || envelope.Watermark.ObservedAt != sourceTime {
		t.Fatalf("candle watermark observedAt %s at height %s, want the series' source time %s (response at %s)", envelope.Watermark.ObservedAt, envelope.Watermark.Height, sourceTime, before.Format(time.RFC3339))
	}
	var carried struct {
		ObservedAt string `json:"observedAt"`
	}
	if err = json.Unmarshal(projection.SourceWatermark, &carried); err != nil || carried.ObservedAt != sourceTime {
		t.Fatalf("cached source watermark: %s %v", projection.SourceWatermark, err)
	}
	// A second read of the same snapshot carries the same source time.
	again, err := source.Fetch(t.Context(), ProjectionRequest{Generation: accountingtest.Generation})
	if err != nil || string(again.SourceWatermark) != string(projection.SourceWatermark) {
		t.Fatalf("repeated read: %s %v", again.SourceWatermark, err)
	}
}

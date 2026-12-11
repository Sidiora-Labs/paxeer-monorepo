package rest_test

import (
	"context"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/core/api/internal/rest"
	"github.com/Sidiora-Technologies/KindleLaunch/core/api/internal/store"
	interfaces "github.com/Sidiora-Technologies/KindleLaunch/shared/interfaces/v2"
	"github.com/go-chi/chi/v5"
)

const platformSourceHash = "0x00000000000000000000000000000000000000000000000000000000000004d2"

// platformDocument is the cached stats platform document as the stats
// package writes it: the figures stand at the source block in watermark and
// their windows end at that block's time.
func platformDocument(stale bool) string {
	flag := "false"
	if stale {
		flag = "true"
	}
	return `{"totalVolume24h":"123456","totalVolume1h":"1000","totalMarketCap":"999","totalFees24h":[],"feeSchema":"asset-fees-v1","totalTransactions24h":9,"totalTransactions1h":2,"totalBuys24h":5,"totalSells24h":4,"uniqueTraders24h":3,"totalTokensLaunched":7,"newTokens24h":1,"crossTokenSwaps24h":0,` +
		`"updatedAt":1760000300,"windowEnd":1760000000,"watermark":{"chainId":"125","sourceStream":"chain125-canonical","height":"1234","blockHash":"` + platformSourceHash + `","blockTime":1760000000},"stale":` + flag + `}`
}

func TestPlatformMetricsWatermark(t *testing.T) {
	f := newPoolReadsFixture(t, "")
	ctx := context.Background()
	if err := f.rdb.Set(ctx, "platform:metrics", platformDocument(false), 0).Err(); err != nil {
		t.Fatal(err)
	}
	response := getV2(t, f.srv.URL+"/v2/platform/metrics?window=24h")
	if err := interfaces.ValidateJSON("PlatformResponse", response.body); err != nil {
		t.Fatalf("the response schema rejects the platform watermark: %v: %s", err, response.body)
	}
	envelope := assertV2Success(t, response, "PlatformResponse")
	watermark, ok := envelope["watermark"].(map[string]any)
	if !ok {
		t.Fatalf("platform watermark is not the carried source block: %s", string(mustMarshal(envelope)))
	}
	want := map[string]any{"chainId": "125", "height": "1234", "blockHash": platformSourceHash, "projectionRevision": "1234", "observedAt": "2025-10-09T08:53:20.000Z", "integrity": "healthy"}
	for key, value := range want {
		if watermark[key] != value {
			t.Fatalf("watermark %s = %v, want %v: %s", key, watermark[key], value, string(mustMarshal(watermark)))
		}
	}
	raw := mustMarshal(watermark)
	if err := interfaces.ValidateJSON("Watermark", raw); err != nil {
		t.Fatalf("platform watermark: %v", err)
	}
	// The figures refer to the end of their window, the source block's time,
	// not to when the aggregate was written.
	if envelope["generatedAt"] != "2025-10-09T08:53:20.000Z" || envelope["quality"] != "partial" {
		t.Fatalf("platform envelope: %s", string(mustMarshal(envelope)))
	}
	// The last good document served while the source is not current.
	if err := f.rdb.Set(ctx, "platform:metrics", platformDocument(true), 0).Err(); err != nil {
		t.Fatal(err)
	}
	envelope = assertV2Success(t, getV2(t, f.srv.URL+"/v2/platform/metrics?window=24h"), "PlatformResponse")
	if envelope["quality"] != "stale" || envelope["watermark"] == nil {
		t.Fatalf("stale platform document: %s", string(mustMarshal(envelope)))
	}
	// A document whose watermark does not name a valid source block is not
	// served as if it did.
	if err := f.rdb.Set(ctx, "platform:metrics", `{"totalVolume24h":"1","uniqueTraders24h":3,"totalTokensLaunched":7,"updatedAt":1760000000,"windowEnd":1760000000,"watermark":{"chainId":"125","sourceStream":"s","height":"12x","blockHash":"`+platformSourceHash+`","blockTime":1760000000},"stale":false}`, 0).Err(); err != nil {
		t.Fatal(err)
	}
	assertV2Error(t, getV2(t, f.srv.URL+"/v2/platform/metrics?window=24h"), 503, "INTEGRITY_QUARANTINED")
}

func TestEnvelopeQualityStaleWhenSourceBehind(t *testing.T) {
	f := newPoolReadsFixture(t, "")
	ctx := context.Background()
	if err := f.rdb.Set(ctx, "platform:metrics", platformDocument(false), 0).Err(); err != nil {
		t.Fatal(err)
	}
	admission, err := rest.NewAdmission(100, 100, 50*time.Millisecond)
	if err != nil {
		t.Fatal(err)
	}
	var behind atomic.Bool
	router := chi.NewRouter()
	if err = rest.RegisterProductionReads(router, rest.ProductionReadOptions{Model: f.model, Stream: f.stream, Store: store.New(f.pool, f.rdb), Admission: admission, RegisterSnapshots: true, SourceBehind: func(context.Context) bool { return behind.Load() }}); err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewServer(router)
	t.Cleanup(srv.Close)
	routes := map[string]string{
		"/v2/pools?sort=new":              "PoolListResponse",
		"/v2/pools/" + f.first:            "PoolDetailResponse",
		"/v2/pools/" + f.first + "/stats": "StatsResponse",
		"/v2/rankings/trending":           "RankingsResponse",
		"/v2/platform/metrics?window=24h": "PlatformResponse",
		"/v2/pools?sort=new&limit=1":      "PoolListResponse",
		"/v2/rankings/new":                "RankingsResponse",
		"/v2/pools/" + poolReadsSecond:    "PoolDetailResponse",
	}
	for _, state := range []struct {
		behind  bool
		quality string
	}{{false, "partial"}, {true, "stale"}, {false, "partial"}} {
		behind.Store(state.behind)
		for path, name := range routes {
			response := getV2(t, srv.URL+path)
			if response.status != 200 {
				continue
			}
			envelope := assertV2Success(t, response, name)
			if envelope["quality"] != state.quality {
				t.Fatalf("%s with the source behind=%t: quality %v, want %s", path, state.behind, envelope["quality"], state.quality)
			}
		}
	}
	// Every projection route above answered, so the check covered them.
	behind.Store(true)
	for _, path := range []string{"/v2/pools?sort=new", "/v2/pools/" + f.first, "/v2/rankings/trending", "/v2/platform/metrics?window=24h"} {
		if response := getV2(t, srv.URL+path); response.status != 200 {
			t.Fatalf("%s: %d %s", path, response.status, response.body)
		}
	}
	// Without a source reading the envelopes keep their former quality.
	if envelope := assertV2Success(t, getV2(t, f.srv.URL+"/v2/pools?sort=new"), "PoolListResponse"); envelope["quality"] != "partial" {
		t.Fatalf("unconfigured source reading: %v", envelope["quality"])
	}
}

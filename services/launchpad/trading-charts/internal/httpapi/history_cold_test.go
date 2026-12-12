package httpapi

import (
	"encoding/json"
	"fmt"
	"math/big"
	"net/http"
	"net/http/httptest"
	"strconv"
	"testing"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/core/trading-charts/candlewire/testfixture"
	"github.com/Sidiora-Technologies/KindleLaunch/core/trading-charts/internal/engine"
	"github.com/Sidiora-Technologies/KindleLaunch/core/trading-charts/internal/internaltest"
	"github.com/Sidiora-Technologies/KindleLaunch/core/trading-charts/internal/mark"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/accounting"
	interfaces "github.com/Sidiora-Technologies/KindleLaunch/shared/interfaces/v2"
	"github.com/redis/go-redis/v9"
)

const coldStart = 1791849600

func historyFixture(t *testing.T, model string) interfaces.CandlesResponse {
	t.Helper()
	records, err := testfixture.Records()
	if err != nil {
		t.Fatal(err)
	}
	var f accounting.FillV1
	for _, f = range records[0].Fills {
	}
	f.PoolAddress = udfPool
	f.Token = accounting.Asset{Address: "0x0f92fdd087c96dd3413ef98646b94d0d986192fa", Decimals: 6}
	f.Settlement.Address = "0x85fcd13735f4309833a503ee804ea32395851479"
	response := untradedHistoryResponse()
	response.Data.SeriesModelVersion = model
	revision := interfaces.PositiveUInt256("300")
	response.Revision = &revision
	fills := map[string]accounting.FillV1{}
	var last *engine.QualifiedCandle
	for i := 0; i < 300; i++ {
		f.Position.Height = strconv.Itoa(33963735 + i)
		f.Position.TransactionHash = fmt.Sprintf("0x%064x", i+1)
		f.Position.BlockHash = fmt.Sprintf("0x%064x", i+100)
		f.SourceFillID = accounting.SourceFillIdentity(f.Position, f.Provenance.DeploymentID)
		f.BlockTimestampSeconds = strconv.Itoa(coldStart + 60*i)
		fills[f.SourceFillID] = f
		var bar engine.QualifiedCandle
		if model == engine.SeriesAlgorithm {
			point, e := mark.New(big.NewInt(1000000000000+int64(i)*100000000), "1000000000000000")
			if e != nil {
				t.Fatal(e)
			}
			bar, err = engine.FoldMark(last, f, "1m", false, point)
			last = &bar
		} else {
			bar, err = engine.FoldQualified(nil, f, "1m", false)
		}
		if err != nil {
			t.Fatal(err)
		}
		series, e := engine.DescribeSeries(bar, engine.SeriesCheckpoint{Height: 33964034, Timestamp: coldStart + 18000}, time.Unix(coldStart+18000, 0))
		if e != nil {
			t.Fatal(e)
		}
		series.DisplayRevision = uint64(i + 1)
		item, e := engine.CanonicalCandle(series, fills)
		if e != nil {
			t.Fatal(e)
		}
		item.Candle.SnapshotId = response.Data.SnapshotId
		response.Data.Items = append(response.Data.Items, item.Candle)
	}
	response.Watermark = &interfaces.Watermark{ChainId: "125", Height: interfaces.UInt256(f.Position.Height), BlockHash: f.Position.BlockHash, Integrity: "healthy", ObservedAt: response.GeneratedAt, ProjectionRevision: "300"}
	return response
}

// Time only the HTTP read, after starting the dependencies and seeding the
// canonical origin. Both modes have distinct cold keys; a second read must hit.
func TestColdHistory(t *testing.T) {
	for _, model := range []string{engine.LegacySeriesAlgorithm, engine.SeriesAlgorithm} {
		t.Run(model, func(t *testing.T) {
			ctx := t.Context()
			options, err := redis.ParseURL(internaltest.NewRedisURL(t))
			if err != nil {
				t.Fatal(err)
			}
			db := redis.NewClient(options)
			defer db.Close()
			cache := untradedHistoryCache(t, db)
			cache.Revision.VerifyPool = true
			response := historyFixture(t, model)
			wire, err := json.Marshal(response)
			if err != nil {
				t.Fatal(err)
			}
			pool := cache.Revision.Pool
			_, err = pool.Exec(ctx, `CREATE SCHEMA indexer; CREATE TABLE indexer.indexer_canonical_creations_v1(pool text PRIMARY KEY,payload jsonb)`)
			if err != nil {
				t.Fatal(err)
			}
			_, err = pool.Exec(ctx, `INSERT INTO indexer.indexer_canonical_creations_v1 VALUES($1,$2)`, udfPool, fmt.Sprintf(`{"pool":"%s","token":"%s","metadata":{"totalSupply":"1000000000000000","decimals":6}}`, udfPool, *response.Data.Items[0].Close.BaseAsset.Address))
			if err != nil {
				t.Fatal(err)
			}
			_, err = pool.Exec(ctx, `INSERT INTO untraded_history.chart_exact SELECT '125',$1,'1m',$2::bigint+n*60,jsonb_build_object('revision',n+1) FROM generate_series(0,299)n`, udfPool, coldStart)
			if err != nil {
				t.Fatal(err)
			}
			origin := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				w.Header().Set("Content-Type", "application/json")
				_, _ = w.Write(wire)
			}))
			defer origin.Close()
			handler := ProductionHistoryHandler{Cache: cache, Source: CanonicalCandleClient{Endpoint: origin.URL}, Algorithm: model}
			for _, mode := range []string{modePrice, modeTotalSupplyValuation} {
				for _, want := range []string{cacheMiss, cacheHit} {
					req := httptest.NewRequest("GET", historyURL(fmt.Sprintf("from=%d&to=%d&countback=300&mode=%s", coldStart, coldStart+18000, mode)), nil)
					rec := httptest.NewRecorder()
					start := time.Now()
					handler.ServeHTTP(rec, req)
					t.Logf("%s %s %.2f ms %s", mode, want, float64(time.Since(start).Microseconds())/1000, rec.Header().Get("Server-Timing"))
					var body struct {
						S string
						C []float64
					}
					if rec.Code != 200 || rec.Header().Get("X-Chart-Cache") != want || json.Unmarshal(rec.Body.Bytes(), &body) != nil || body.S != "ok" || len(body.C) != 300 || body.C[0] <= 0 {
						t.Fatalf("history %d %.200s", rec.Code, rec.Body.String())
					}
				}
			}
		})
	}
}

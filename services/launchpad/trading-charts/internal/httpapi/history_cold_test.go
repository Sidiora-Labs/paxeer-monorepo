package httpapi

import (
	"bytes"
	"encoding/json"
	"fmt"
	"math/big"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync/atomic"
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

func historyFixture(t *testing.T, model string, count, step int, interval string) interfaces.CandlesResponse {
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
	revision := interfaces.PositiveUInt256(strconv.Itoa(count))
	response.Revision = &revision
	fills := map[string]accounting.FillV1{}
	var last *engine.QualifiedCandle
	for i := 0; i < count; i++ {
		f.Position.Height = strconv.Itoa(33963735 + i)
		f.Position.TransactionHash = fmt.Sprintf("0x%064x", i+1)
		f.Position.BlockHash = fmt.Sprintf("0x%064x", i+100)
		f.SourceFillID = accounting.SourceFillIdentity(f.Position, f.Provenance.DeploymentID)
		f.BlockTimestampSeconds = strconv.Itoa(coldStart + step*i)
		fills[f.SourceFillID] = f
		var bar engine.QualifiedCandle
		if model == engine.SeriesAlgorithm {
			point, e := mark.New(big.NewInt(1000000000000+int64(i)*100000000), "1000000000000000")
			if e != nil {
				t.Fatal(e)
			}
			bar, err = engine.FoldMark(last, f, interval, false, point)
			last = &bar
		} else {
			bar, err = engine.FoldQualified(nil, f, interval, false)
		}
		if err != nil {
			t.Fatal(err)
		}
		series, e := engine.DescribeSeries(bar, engine.SeriesCheckpoint{Height: uint64(33963734 + count), Timestamp: int64(coldStart + step*count)}, time.Unix(int64(coldStart+step*count), 0))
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
	response.Watermark = &interfaces.Watermark{ChainId: "125", Height: interfaces.UInt256(f.Position.Height), BlockHash: f.Position.BlockHash, Integrity: "healthy", ObservedAt: response.GeneratedAt, ProjectionRevision: revision}
	return response
}

// Time only the HTTP read, after starting the dependencies and seeding the
// canonical origin. Both modes have distinct cold keys; a second read must hit.
func TestColdHistory(t *testing.T) {
	for _, model := range []string{engine.LegacySeriesAlgorithm, engine.SeriesAlgorithm} {
		for _, tc := range []struct {
			name                 string
			count, step          int
			interval, resolution string
		}{
			{"300", 300, 60, "1m", "1"}, {"2000", 2000, 60, "1m", "1"}, {"daily", 30, 86400, "1d", "1D"},
		} {
			t.Run(model+"/"+tc.name, func(t *testing.T) {
				ctx := t.Context()
				options, err := redis.ParseURL(internaltest.NewRedisURL(t))
				if err != nil {
					t.Fatal(err)
				}
				db := redis.NewClient(options)
				defer db.Close()
				cache := untradedHistoryCache(t, db)
				cache.Revision.VerifyPool = true
				response := historyFixture(t, model, tc.count, tc.step, tc.interval)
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
				_, err = pool.Exec(ctx, `INSERT INTO untraded_history.chart_exact SELECT '125',$1,$3,$2::bigint+n*$4::bigint,jsonb_build_object('revision',n+1) FROM generate_series(0,$5::int)n`, udfPool, coldStart, tc.interval, tc.step, tc.count-1)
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
						req := httptest.NewRequest("GET", fmt.Sprintf("/v2/udf/history?symbol=%s&resolution=%s&from=%d&to=%d&mode=%s", udfPool, tc.resolution, coldStart, coldStart+tc.step*tc.count, mode), nil)
						rec := httptest.NewRecorder()
						start := time.Now()
						handler.ServeHTTP(rec, req)
						t.Logf("%s %s %.2f ms %s", mode, want, float64(time.Since(start).Microseconds())/1000, rec.Header().Get("Server-Timing"))
						var body struct {
							S string
							C []float64
						}
						if rec.Code != 200 || rec.Header().Get("X-Chart-Cache") != want || json.Unmarshal(rec.Body.Bytes(), &body) != nil || body.S != "ok" || len(body.C) != tc.count || body.C[0] <= 0 {
							t.Fatalf("history %d %.200s", rec.Code, rec.Body.String())
						}
					}
				}
			})
		}
	}
}

func TestHistoryTradeVisibility(t *testing.T) {
	for _, model := range []string{engine.LegacySeriesAlgorithm, engine.SeriesAlgorithm} {
		t.Run(model, func(t *testing.T) {
			opts, err := redis.ParseURL(internaltest.NewRedisURL(t))
			if err != nil {
				t.Fatal(err)
			}
			db := redis.NewClient(opts)
			defer db.Close()
			cache := untradedHistoryCache(t, db)
			other := "0x000000000000000000000000000000000000ffff"
			response := historyFixture(t, model, 2, 60, "1m")
			both := untradedHistoryWire(t, response)
			response.Data.Items = response.Data.Items[:1]
			one := untradedHistoryWire(t, response)
			var advanced, healthy atomic.Bool
			origin := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if !healthy.Load() {
					w.WriteHeader(503)
					return
				}
				if strings.Contains(r.URL.Path, other) {
					_, _ = w.Write(bytes.ReplaceAll(one, []byte(udfPool), []byte(other)))
					return
				}
				if advanced.Load() {
					_, _ = w.Write(both)
				} else {
					_, _ = w.Write(one)
				}
			}))
			defer origin.Close()
			handler := ProductionHistoryHandler{Cache: cache, Source: CanonicalCandleClient{Endpoint: origin.URL}, Algorithm: model}
			read := func(pool, state string, count int) {
				t.Helper()
				rec := httptest.NewRecorder()
				path := fmt.Sprintf("/v2/udf/history?symbol=%s&resolution=1&from=%d&to=%d", pool, coldStart, coldStart+120)
				handler.ServeHTTP(rec, httptest.NewRequest("GET", path, nil))
				if count == 0 && rec.Code == 503 {
					return
				}
				var body struct{ T []int64 }
				if rec.Code != 200 || rec.Header().Get("X-Chart-Cache") != state || json.Unmarshal(rec.Body.Bytes(), &body) != nil || len(body.T) != count || body.T[count-1] != coldStart+int64(count-1)*60 {
					t.Fatalf("pool %s expected %s/%d, got %d %v %.200s", pool, state, count, rec.Code, rec.Header(), rec.Body.String())
				}
			}
			insert := func(n int) {
				_, err := cache.Revision.Pool.Exec(t.Context(), `INSERT INTO untraded_history.chart_exact VALUES('125',$1,'1m',$2,jsonb_build_object('revision',$3::int))`, udfPool, coldStart+60*n, n+1)
				if err != nil {
					t.Fatal(err)
				}
			}
			insert(0)
			read(udfPool, "", 0)
			read(udfPool, "", 0)
			if cache.OriginFetches() != 2 {
				t.Fatal("failure cached")
			}
			healthy.Store(true)
			read(udfPool, cacheMiss, 1)
			read(udfPool, cacheHit, 1)
			if _, err := cache.Revision.Pool.Exec(t.Context(), `INSERT INTO untraded_history.chart_exact SELECT chain_id,$1,interval,start,snapshot FROM untraded_history.chart_exact`, other); err != nil {
				t.Fatal(err)
			}
			read(other, cacheMiss, 1)
			read(other, cacheHit, 1)
			insert(1)
			start := time.Now()
			advanced.Store(true)
			read(udfPool, cacheMiss, 2)
			elapsed := time.Since(start)
			t.Logf("committed candle visible in %v", elapsed)
			if elapsed >= 100*time.Millisecond {
				t.Fatal("revision not visible within 100ms")
			}
			read(other, cacheHit, 1)
			read(udfPool, cacheHit, 2)
		})
	}
}

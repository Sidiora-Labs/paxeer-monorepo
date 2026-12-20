package store_test

import (
	"context"
	"encoding/json"
	"errors"
	"github.com/Sidiora-Technologies/KindleLaunch/core/api/internal/rest"
	"github.com/go-chi/chi/v5"
	"net/http/httptest"
	"os"
	"reflect"
	"strconv"
	"testing"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/core/api/internal/store"
	"github.com/Sidiora-Technologies/KindleLaunch/core/trading-charts/candlewire"
	"github.com/Sidiora-Technologies/KindleLaunch/core/trading-charts/candlewire/testfixture"
)

func candleIdentityRecords(t *testing.T) []testfixture.Record {
	t.Helper()
	raw, err := os.ReadFile("../../../trading-charts/candlewire/testdata/candle_identity.json")
	if err != nil {
		t.Fatal(err)
	}
	var records []testfixture.Record
	if err = json.Unmarshal(raw, &records); err != nil {
		t.Fatal(err)
	}
	return records
}

func TestCandleIdentityPages(t *testing.T) {
	model, db := productionAccountingFixture(t)
	ctx := context.Background()
	r := store.AccountingPageRequest{Pool: productionAddress, Interval: "1m", From: 1699999800000, To: 1700000400000, Limit: 10}
	empty, err := model.Candles(ctx, r)
	if !errors.Is(err, store.ErrAccountingUntraded) || len(empty.Items) != 0 || empty.SeriesModelVersion != candlewire.SeriesModelVersion {
		t.Fatalf("untraded candle page: %+v %v", empty, err)
	}
	insertProductionFill(t, db, 1, "")
	fill, _, _ := productionFill(t, productionAddress, productionBase, 1, "")
	for _, record := range candleIdentityRecords(t) {
		var bar struct {
			Interval string `json:"interval"`
			Start    int64  `json:"start"`
		}
		if err = json.Unmarshal(record.StoredBar, &bar); err != nil {
			t.Fatal(err)
		}
		if !reflect.DeepEqual(record.Fills[fill.SourceFillID], fill) {
			t.Fatal("record fill differs from committed fill")
		}
		if _, err = db.Exec(ctx, `INSERT INTO candles.chart_exact VALUES('125',$1,$2,$3,$4)`, productionAddress, bar.Interval, bar.Start, record.StoredBar); err != nil {
			t.Fatal(err)
		}
		r.Interval = bar.Interval
		page, err := model.Candles(ctx, r)
		if err != nil || len(page.Items) != 1 || page.SeriesModelVersion != candlewire.SeriesModelVersion {
			t.Fatalf("candle page: %+v %v", page, err)
		}
		var actual, expected map[string]any
		if err = json.Unmarshal(page.Items[0], &actual); err != nil {
			t.Fatal(err)
		}
		if err = json.Unmarshal(record.PublicCandle, &expected); err != nil {
			t.Fatal(err)
		}
		if actual["snapshotId"] != page.SnapshotID || actual["seriesModelVersion"] != page.SeriesModelVersion {
			t.Fatal(actual)
		}
		expected["snapshotId"] = page.SnapshotID
		// Status and coverage are evaluated at read time, so an old fixture's
		// stored live state must be compared with the refreshed public values.
		if actual["completenessStatus"] == "live_interval" {
			t.Fatalf("historical candle remained live: %v", actual)
		}
		expected["completenessStatus"] = actual["completenessStatus"]
		expected["coverage"] = actual["coverage"]
		if !reflect.DeepEqual(actual, expected) {
			t.Fatalf("history and published candle differ: got %s want %v", page.Items[0], expected)
		}
		rangeRequest := r
		rangeRequest.From, rangeRequest.To = 1700001000000, 1700001060000
		empty, err = model.Candles(ctx, rangeRequest)
		if err != nil || len(empty.Items) != 0 || empty.SeriesModelVersion != candlewire.SeriesModelVersion || empty.SnapshotID != page.SnapshotID {
			t.Fatalf("empty range: %+v %v", empty, err)
		}
		for _, change := range []string{
			`jsonb_set(snapshot,'{algorithmVersion}','"another-series"')`,
			`snapshot-'algorithmVersion'`,
			`snapshot-'algorithmVersion'-'sourceWatermarkHeight'-'sourceWatermarkTimestamp'-'intervalEnd'-'completenessStatus'-'synthetic'-'provenance'-'displayRevision'-'correctionReason'-'actorSemantics'`,
			`jsonb_set(snapshot,'{open,numerator}','"2"')`,
			`jsonb_set(snapshot,'{closeSource,sourceFillId}','"unknown-fill"')`,
		} {
			if _, err = db.Exec(ctx, `UPDATE candles.chart_exact SET snapshot=`+change+` WHERE interval=$1`, bar.Interval); err != nil {
				t.Fatal(err)
			}
			if _, err = model.Candles(ctx, r); !errors.Is(err, store.ErrDataIntegrity) {
				t.Fatalf("invalid stored candle accepted: %s %v", change, err)
			}
			if _, err = db.Exec(ctx, `UPDATE candles.chart_exact SET snapshot=$2 WHERE interval=$1`, bar.Interval, record.StoredBar); err != nil {
				t.Fatal(err)
			}
		}
	}
	trades, err := model.Trades(ctx, store.AccountingPageRequest{Pool: productionAddress, Limit: 10})
	if err != nil || trades.SeriesModelVersion != productionProjection {
		t.Fatalf("trade projection: %+v %v", trades, err)
	}
}

func TestCandleIdentityMaximumPageByteBound(t *testing.T) {
	model, db := productionAccountingFixture(t)
	insertProductionFill(t, db, 1, "")
	record := candleIdentityRecords(t)[0]
	router := chi.NewRouter()
	rest.RegisterAccountingV2(router, model, make([]byte, 32))
	const first = 1699999980
	for _, count := range []int{59, 500} {
		t.Run(strconv.Itoa(count), func(t *testing.T) {
			if _, err := db.Exec(t.Context(), `INSERT INTO candles.chart_exact SELECT '125',$1,'1m',1699999980+n*60,jsonb_set(jsonb_set($2::jsonb,'{start}',to_jsonb(1699999980+n*60)),'{intervalEnd}',to_jsonb(1700000040+n*60)) FROM generate_series(0,$3::int-1) n ON CONFLICT DO NOTHING`, productionAddress, record.StoredBar, count); err != nil {
				t.Fatal(err)
			}
			path := "/v2/pools/" + productionAddress + "/candles?interval=1m&from=1970-01-01T00:00:00.000Z&to=2024-01-01T00:00:00.000Z&limit=" + strconv.Itoa(store.MaxCanonicalCandles)
			cursor, snapshot := "", ""
			seen, previousBytes := 0, 0
			for {
				uri := path
				if cursor != "" {
					uri += "&cursor=" + cursor
				}
				w := httptest.NewRecorder()
				started := time.Now()
				router.ServeHTTP(w, httptest.NewRequest("GET", uri, nil))
				var response struct {
					Data struct {
						Items      []json.RawMessage
						SnapshotID string
					}
					NextCursor string
				}
				if w.Code != 200 || w.Body.Len() > store.PublicJSONMaxBytes || json.Unmarshal(w.Body.Bytes(), &response) != nil || len(response.Data.Items) == 0 || len(response.Data.Items) > store.MaxCanonicalCandles {
					t.Fatalf("after %d: HTTP %d, %d bytes", seen, w.Code, w.Body.Len())
				}
				if previousBytes != 0 && previousBytes+1+len(response.Data.Items[0]) <= store.PublicJSONMaxBytes {
					t.Fatal("next candle would have fit")
				}
				if snapshot == "" {
					snapshot = response.Data.SnapshotID
				}
				if snapshot == "" || response.Data.SnapshotID != snapshot {
					t.Fatal("snapshot changed")
				}
				for _, raw := range response.Data.Items {
					var item struct {
						Start      time.Time
						SnapshotID string
					}
					if json.Unmarshal(raw, &item) != nil || item.Start.Unix() != int64(first+seen*60) || item.SnapshotID != snapshot {
						t.Fatalf("wrong candle %d: %+v", seen, item)
					}
					seen++
				}
				t.Logf("items=%d bytes=%d elapsed_ms=%d", len(response.Data.Items), w.Body.Len(), time.Since(started).Milliseconds())
				previousBytes = w.Body.Len()
				cursor = response.NextCursor
				if cursor == "" {
					break
				}
				if seen >= count {
					t.Fatal("unexpected continuation")
				}
			}
			if seen != count {
				t.Fatalf("got %d of %d", seen, count)
			}
		})
	}
}

func TestCandlePageSeriesModel(t *testing.T) {
	model, db := productionAccountingFixture(t)
	insertProductionFill(t, db, 1, "")
	ctx := t.Context()
	t.Run("EmptyDefault", func(t *testing.T) {
		page, err := model.Candles(ctx, store.AccountingPageRequest{Pool: productionAddress, Interval: "1m", From: 1699999800000, To: 1700000400000, Limit: 10})
		if err != nil || len(page.Items) != 0 || page.SeriesModelVersion != candlewire.SeriesModelVersion {
			t.Fatalf("model=%q items=%d err=%v", page.SeriesModelVersion, len(page.Items), err)
		}
	})
	mark := candleIdentityRecords(t)[0].StoredBar
	// The fixture trades one token for one USDL. Legacy bars use that
	// execution price and have no reserve marks on their price sources.
	var legacy map[string]any
	if err := json.Unmarshal(mark, &legacy); err != nil {
		t.Fatal(err)
	}
	legacy["algorithmVersion"] = "qualified-exact-v2"
	for _, field := range []string{"open", "high", "low", "close"} {
		delete(legacy[field+"Source"].(map[string]any), "mark")
		legacy[field] = map[string]string{"numerator": "1", "denominator": "1"}
	}
	exact, err := json.Marshal(legacy)
	if err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		name, want    string
		first, second json.RawMessage
	}{
		{"StagingExactV2", "qualified-exact-v2", exact, exact},
		{"RebuiltMarkV3", "qualified-mark-v3", mark, mark},
		{"MixedHistory", "", exact, mark},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if _, err := db.Exec(ctx, `DELETE FROM candles.chart_exact`); err != nil {
				t.Fatal(err)
			}
			for i, bar := range []json.RawMessage{tc.first, tc.second} {
				start := int64(1699999980 + i*60)
				if _, err := db.Exec(ctx, `INSERT INTO candles.chart_exact VALUES ('125',$1,'1m',$2,
					jsonb_set(jsonb_set($3::jsonb,'{start}',to_jsonb($2::bigint)),'{intervalEnd}',to_jsonb($2::bigint+60)))`, productionAddress, start, bar); err != nil {
					t.Fatal(err)
				}
			}
			page, err := model.Candles(ctx, store.AccountingPageRequest{Pool: productionAddress, Interval: "1m", From: 1699999800000, To: 1700000400000, Limit: 10})
			if tc.want == "" {
				var detail *store.CandleIntegrityError
				if !errors.Is(err, store.ErrDataIntegrity) || !errors.As(err, &detail) || detail.Check != "series_model" || detail.Start == nil || *detail.Start != 1700000040 || len(page.Items) != 0 {
					t.Fatalf("mixed page returned %d items, err=%v", len(page.Items), err)
				}
				return
			}
			if err != nil || page.SeriesModelVersion != tc.want || len(page.Items) != 2 {
				t.Fatalf("model=%q items=%d err=%v", page.SeriesModelVersion, len(page.Items), err)
			}
			for _, raw := range page.Items {
				var item candlewire.Candle
				if err := json.Unmarshal(raw, &item); err != nil || item.SeriesModelVersion != tc.want {
					t.Fatalf("item model=%q err=%v", item.SeriesModelVersion, err)
				}
			}
		})
	}
}

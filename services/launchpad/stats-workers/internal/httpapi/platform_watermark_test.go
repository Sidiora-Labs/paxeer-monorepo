package httpapi_test

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"

	"github.com/Sidiora-Technologies/KindleLaunch/core/stats-workers/internal/httpapi"
	"github.com/Sidiora-Technologies/KindleLaunch/core/stats-workers/internal/internaltest"
	"github.com/Sidiora-Technologies/KindleLaunch/core/stats-workers/internal/projectionstats"
	"github.com/Sidiora-Technologies/KindleLaunch/core/stats-workers/internal/store"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/canonicalsource"
)

// TestPlatformMetricsCarryWatermarkCache: the cached platform document carries
// the source watermark; while the source is not current the precompute stops
// advancing and the route keeps serving the last good document marked stale.
func TestPlatformMetricsCarryWatermarkCache(t *testing.T) {
	ctx := context.Background()
	st := newPlatformStore(t)
	rdb := internaltest.NewRedis(t)
	if err := rdb.Del(ctx, "platform:metrics", "platform:metrics:last-good").Err(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = rdb.Del(context.Background(), "platform:metrics", "platform:metrics:last-good").Err() })
	router := chi.NewRouter()
	get := func() (int, store.PlatformMetrics) {
		t.Helper()
		recorder := httptest.NewRecorder()
		router.ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, "/stats/platform", nil))
		var out store.PlatformMetrics
		if recorder.Code == http.StatusOK {
			if err := json.Unmarshal(recorder.Body.Bytes(), &out); err != nil {
				t.Fatal(err)
			}
		}
		return recorder.Code, out
	}

	watermark := store.PlatformWatermark{ChainID: "125", SourceStream: "chain125-canonical", Height: "1000", BlockHash: "0x" + "ab" + "00000000000000000000000000000000000000000000000000000000000000", BlockTime: time.Now().Unix() - 600}
	refusal := &projectionstats.SourceError{Reading: canonicalsource.Freshness{TypedHeight: 1000, HeadHeight: 1500, LagBlocks: 500, LeaseAlive: true, State: canonicalsource.StateBehind}}
	current := true
	source := func(context.Context) (store.PlatformWatermark, error) {
		if !current {
			return store.PlatformWatermark{}, refusal
		}
		return watermark, nil
	}
	httpapi.RegisterPlatformAt(router, st, rdb, source)

	// Nothing good yet and the source is behind: unavailable, not a fresh
	// compute against the wall clock.
	current = false
	if code, _ := get(); code != http.StatusServiceUnavailable {
		t.Fatalf("no last good document: status %d", code)
	}
	if err := httpapi.PrecomputePlatformMetricsAt(ctx, st, rdb, source); !errors.Is(err, projectionstats.ErrSourceNotCurrent) {
		t.Fatalf("precompute over a behind source: %v", err)
	}

	current = true
	if err := httpapi.PrecomputePlatformMetricsAt(ctx, st, rdb, source); err != nil {
		t.Fatal(err)
	}
	code, good := get()
	if code != http.StatusOK || good.Stale || good.Watermark == nil || *good.Watermark != watermark || good.WindowEnd != watermark.BlockTime || good.UpdatedAt != watermark.BlockTime {
		t.Fatalf("current document: %d %+v", code, good)
	}

	current = false
	if err := httpapi.PrecomputePlatformMetricsAt(ctx, st, rdb, source); !errors.Is(err, projectionstats.ErrSourceNotCurrent) {
		t.Fatalf("precompute over a behind source: %v", err)
	}
	code, stale := get()
	if code != http.StatusOK || !stale.Stale || stale.Watermark == nil || *stale.Watermark != watermark || stale.WindowEnd != good.WindowEnd {
		t.Fatalf("behind source did not serve the last good document marked stale: %d %+v", code, stale)
	}
	// The main cache entry expiring does not lose the last good document.
	if err := rdb.Del(ctx, "platform:metrics").Err(); err != nil {
		t.Fatal(err)
	}
	if code, again := get(); code != http.StatusOK || !again.Stale || again.Watermark == nil || *again.Watermark != watermark {
		t.Fatalf("expired cache over a behind source: %d %+v", code, again)
	}
}

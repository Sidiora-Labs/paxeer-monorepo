package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"time"

	"github.com/go-chi/chi/v5"
	goredis "github.com/redis/go-redis/v9"

	"github.com/Sidiora-Technologies/KindleLaunch/shared/constants"
	shareddb "github.com/Sidiora-Technologies/KindleLaunch/shared/db"
	sharedhttp "github.com/Sidiora-Technologies/KindleLaunch/shared/http"
	sharedredis "github.com/Sidiora-Technologies/KindleLaunch/shared/redis"

	"github.com/Sidiora-Technologies/KindleLaunch/core/stats-workers/internal/projectionstats"
	"github.com/Sidiora-Technologies/KindleLaunch/core/stats-workers/internal/store"
)

const (
	// platformCacheKey / platformCacheTTL mirror the TS CACHE_KEY + 30s TTL.
	platformCacheKey = "platform:metrics"
	platformCacheTTL = 30 * time.Second
	// platformLastGoodKey holds the last document computed at a current
	// source; it does not expire.
	platformLastGoodKey = "platform:metrics:last-good"
)

// PlatformSource returns the source watermark the platform figures may stand
// at, or an error while the canonical source is not current.
type PlatformSource func(context.Context) (store.PlatformWatermark, error)

// RegisterPlatformAt registers GET /stats/platform for the canonical runtime:
// served from cache, computed at the source watermark, and while the source
// is not current the last good document is served marked stale.
func RegisterPlatformAt(r chi.Router, st *store.Store, rdb *goredis.Client, source PlatformSource) {
	r.Get("/stats/platform", func(w http.ResponseWriter, r *http.Request) {
		ctx := r.Context()
		if cached, err := rdb.Get(ctx, platformCacheKey).Result(); err == nil && cached != "" {
			sharedhttp.WriteJSON(w, http.StatusOK, json.RawMessage(cached))
			return
		}
		payload, err := refreshPlatformMetrics(ctx, st, rdb, source)
		if err != nil {
			if !errors.Is(err, projectionstats.ErrSourceNotCurrent) {
				slog.ErrorContext(ctx, "platform metrics failed", "error", err)
			}
			if payload == nil {
				sharedhttp.WriteError(w, http.StatusServiceUnavailable, "Service Unavailable", "platform metrics unavailable")
				return
			}
		}
		sharedhttp.WriteJSON(w, http.StatusOK, json.RawMessage(payload))
	})
}

// PrecomputePlatformMetricsAt refreshes the cached platform document at the
// source watermark and publishes it. While the source is not current it
// returns the refusal and keeps the last good document cached, marked stale.
func PrecomputePlatformMetricsAt(ctx context.Context, st *store.Store, rdb *goredis.Client, source PlatformSource) error {
	payload, err := refreshPlatformMetrics(ctx, st, rdb, source)
	if err != nil {
		return err
	}
	_ = sharedredis.PublishJSON(ctx, rdb, constants.ChannelPlatformUpdate, payload)
	return nil
}

// refreshPlatformMetrics computes and caches the document at the source
// watermark. On failure it returns the last good document marked stale (nil
// without one) together with the error.
func refreshPlatformMetrics(ctx context.Context, st *store.Store, rdb *goredis.Client, source PlatformSource) ([]byte, error) {
	if source == nil {
		return nil, errors.New("platform metrics: source required")
	}
	watermark, err := source(ctx)
	var m store.PlatformMetrics
	if err == nil {
		m, err = st.PlatformMetricsAt(ctx, watermark)
	}
	if err != nil {
		stale, staleErr := lastGoodPlatformMetrics(ctx, rdb)
		if staleErr != nil {
			return nil, errors.Join(err, staleErr)
		}
		return stale, err
	}
	payload, err := json.Marshal(m)
	if err != nil {
		return nil, err
	}
	if err = rdb.Set(ctx, platformLastGoodKey, payload, 0).Err(); err != nil {
		return nil, err
	}
	if err = rdb.Set(ctx, platformCacheKey, payload, platformCacheTTL).Err(); err != nil {
		return nil, err
	}
	return payload, nil
}

// lastGoodPlatformMetrics returns the last good document marked stale and
// caches it as the current document; nil when there is none.
func lastGoodPlatformMetrics(ctx context.Context, rdb *goredis.Client) ([]byte, error) {
	raw, err := rdb.Get(ctx, platformLastGoodKey).Bytes()
	if errors.Is(err, goredis.Nil) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var m store.PlatformMetrics
	if err = json.Unmarshal(raw, &m); err != nil || m.Watermark == nil {
		return nil, errors.New("platform metrics: last good document invalid")
	}
	m.Stale = true
	payload, err := json.Marshal(m)
	if err != nil {
		return nil, err
	}
	if err = rdb.Set(ctx, platformCacheKey, payload, platformCacheTTL).Err(); err != nil {
		return nil, err
	}
	return payload, nil
}

// RegisterPlatform registers GET /stats/platform (always served from cache,
// falling back to a fresh compute). The background precompute + bucket-trader
// cleanup loops are owned by internal/app (see PrecomputePlatformMetrics).
func RegisterPlatform(r chi.Router, st *store.Store, rdb *goredis.Client) {
	r.Get("/stats/platform", platformMetrics(st, rdb))
}

func platformMetrics(st *store.Store, rdb *goredis.Client) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		ctx := r.Context()
		if cached, err := rdb.Get(ctx, platformCacheKey).Result(); err == nil && cached != "" {
			sharedhttp.WriteJSON(w, http.StatusOK, json.RawMessage(cached))
			return
		}
		m, err := st.PlatformMetrics(ctx, shareddb.NowSeconds())
		if err != nil {
			slog.ErrorContext(ctx, "platform metrics failed", "error", err)
			sharedhttp.WriteError(w, http.StatusInternalServerError, "Internal Server Error", "platform metrics failed")
			return
		}
		if payload, err := json.Marshal(m); err == nil {
			rdb.Set(ctx, platformCacheKey, payload, platformCacheTTL)
		}
		sharedhttp.WriteJSON(w, http.StatusOK, m)
	}
}

// PrecomputePlatformMetrics computes the platform metrics and refreshes the Redis
// cache (parity with the TS background precompute job; called on an interval by
// internal/app).
func PrecomputePlatformMetrics(ctx context.Context, st *store.Store, rdb *goredis.Client) error {
	m, err := st.PlatformMetrics(ctx, shareddb.NowSeconds())
	if err != nil {
		return err
	}
	payload, err := json.Marshal(m)
	if err != nil {
		return err
	}
	if err := rdb.Set(ctx, platformCacheKey, payload, platformCacheTTL).Err(); err != nil {
		return err
	}
	// Push-first: publish the precomputed platform metrics on platform:update (a
	// global event) so the metrics widget updates without polling. Best-effort.
	_ = sharedredis.PublishJSON(ctx, rdb, constants.ChannelPlatformUpdate, payload)
	return nil
}

package httpapi

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"math"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"sync"
	"sync/atomic"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/core/trading-charts/internal/engine"
	interfaces "github.com/Sidiora-Technologies/KindleLaunch/shared/interfaces/v2"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/redis/go-redis/v9"
)

const historyPrivateCachePolicy = "private, no-cache"

type PostgresHistoryRevision struct {
	Pool       *pgxpool.Pool
	Schema     string
	VerifyPool bool
}

func (s PostgresHistoryRevision) Read(ctx context.Context, r HistoryRequest) (string, error) {
	if err := validateHistoryRequest(r); err != nil {
		return "", err
	}
	ctx, cancel := context.WithTimeout(ctx, time.Second)
	defer cancel()
	if s.Pool == nil || !chartSchemaPattern.MatchString(s.Schema) {
		return "", errors.New("revision authority unavailable")
	}
	// The canonical candles endpoint reports both unindexed addresses and
	// genuine dependency outages as 503. Use the symbol registry to tell them apart.
	if s.VerifyPool {
		var known bool
		if err := s.Pool.QueryRow(ctx, "SELECT EXISTS(SELECT 1 FROM indexer.indexer_canonical_creations_v1 WHERE pool=$1)", r.Symbol).Scan(&known); err != nil {
			return "", err
		}
		if !known {
			return "", ErrUnknownPool
		}
	}
	rows, err := s.Pool.Query(ctx, "SELECT start::text,snapshot->>'revision' FROM "+pgx.Identifier{s.Schema, "chart_exact_v1"}.Sanitize()+" WHERE chain_id='125' AND pool=$1 AND interval=$2 AND start>=$3 AND start<$4 ORDER BY start LIMIT 5001", r.Symbol, r.Timeframe, r.From, r.To)
	if err != nil {
		return "", err
	}
	defer rows.Close()
	items := [][2]string{}
	for rows.Next() {
		var start, revision string
		if err = rows.Scan(&start, &revision); err != nil {
			return "", err
		}
		if len(start) > 12 || len(revision) > 78 || !integerPattern.MatchString(start) || !integerPattern.MatchString(revision) || revision == "0" {
			return "", errors.New("invalid revision source")
		}
		epoch, parseErr := strconv.ParseInt(start, 10, 64)
		if parseErr != nil || epoch < r.From || epoch >= r.To || (len(items) > 0 && items[len(items)-1][0] == start) {
			return "", errors.New("invalid revision candle identity")
		}
		items = append(items, [2]string{start, revision})
		if len(items) > MaxHistoryBars {
			return "", errors.New("history revision range exceeds bound")
		}
	}
	if err = rows.Err(); err != nil {
		return "", err
	}
	raw, err := json.Marshal(items)
	if err != nil {
		return "", err
	}
	digest := sha256.Sum256(raw)
	return hex.EncodeToString(digest[:]), nil
}

var chartSchemaPattern = poolSchemaPattern()

func poolSchemaPattern() *regexp.Regexp { return regexp.MustCompile(`^[a-z][a-z0-9_]{0,62}$`) }

type HistoricalCachePermit struct {
	RevisionDigest         string
	InvalidationEvidenceID string
	Complete               bool
	MaxAge                 time.Duration
}
type chartCacheValue struct {
	cacheState  string
	originNanos int64
	Scope       string    `json:"scope"`
	Watermark   []byte    `json:"watermark"`
	Body        []byte    `json:"body"`
	ETag        string    `json:"etag"`
	Policy      string    `json:"policy"`
	Expiry      time.Time `json:"expiry"`
}

func historyRequestKey(r HistoryRequest, mode, algorithm, endpoint string, permit *HistoricalCachePermit) string {
	// For [from,to), ceiling both bounds selects exactly the same bucket
	// starts. Preserve the original request for origin and revision reads.
	ceil := func(t int64) int64 {
		start, err := engine.BucketStart(t, r.Timeframe)
		if err != nil || start == t {
			return t
		}
		return start + intervalSeconds[r.Timeframe]
	}
	r.From, r.To = ceil(r.From), ceil(r.To)
	filter, _ := json.Marshal([]any{"chart-history-v5", "125", r, mode, algorithm, endpoint, permit})
	filterHash := sha256.Sum256(filter)
	return hex.EncodeToString(filterHash[:])
}
func chartETag(key string, watermark, body []byte) string {
	// Scope is fixed-width. JSON cannot contain a literal NUL separator.
	digest := sha256.New()
	digest.Write([]byte(key))
	digest.Write([]byte{0})
	digest.Write(watermark)
	digest.Write([]byte{0})
	digest.Write(body)
	return `"` + hex.EncodeToString(digest.Sum(nil)) + `"`
}

type historyBody struct {
	Status       string          `json:"s"`
	Mode         string          `json:"mode"`
	Algorithm    string          `json:"algorithmVersion"`
	Snapshot     string          `json:"snapshotId"`
	Watermark    json.RawMessage `json:"watermark"`
	Times        []int64         `json:"t"`
	Open         []float64       `json:"o"`
	High         []float64       `json:"h"`
	Low          []float64       `json:"l"`
	Close        []float64       `json:"c"`
	Volume       []float64       `json:"v"`
	PriceHistory *struct {
		Times []int64   `json:"t"`
		Open  []float64 `json:"o"`
		High  []float64 `json:"h"`
		Low   []float64 `json:"l"`
		Close []float64 `json:"c"`
	} `json:"priceHistory"`
}

func validChartCache(value chartCacheValue, key string, r HistoryRequest, mode, algorithm string) bool {
	var body historyBody
	if len(value.Body) > 16<<20 || json.Unmarshal(value.Body, &body) != nil {
		return false
	}
	return validHistoryBody(value, key, r, mode, algorithm, body)
}

// Fresh fills already have the typed arrays. Apply the same checks as a
// Redis hit without parsing megabytes of just-encoded supply provenance.
func validHistoryBody(value chartCacheValue, key string, r HistoryRequest, mode, algorithm string, body historyBody) bool {
	if value.Scope != key || len(value.Body) == 0 || len(value.Body) > 16*1024*1024 || !value.Expiry.After(time.Now()) || value.Expiry.After(time.Now().Add(60*time.Second)) || value.ETag != chartETag(key, value.Watermark, value.Body) {
		return false
	}
	if value.Policy != historyPrivateCachePolicy {
		validPolicy := false
		for i := 1; i <= 60; i++ {
			validPolicy = validPolicy || value.Policy == "public, max-age="+strconv.Itoa(i)+", must-revalidate"
		}
		if !validPolicy {
			return false
		}
	}
	if body.Mode != mode || body.Algorithm != algorithm || body.Snapshot == "" || !bytes.Equal(body.Watermark, value.Watermark) || len(body.Times) > MaxHistoryBars || (r.Countback > 0 && len(body.Times) > r.Countback) {
		return false
	}
	if body.Status == statusUnavailable && mode == modeTotalSupplyValuation && body.PriceHistory != nil {
		if len(body.PriceHistory.Times) != len(body.Times) {
			return false
		}
		for i, n := range body.Times {
			if body.PriceHistory.Times[i] != n {
				return false
			}
		}
		body.Open, body.High, body.Low, body.Close = body.PriceHistory.Open, body.PriceHistory.High, body.PriceHistory.Low, body.PriceHistory.Close
	} else if (len(body.Times) == 0 && body.Status != statusNoData) || (len(body.Times) > 0 && body.Status != "ok") {
		return false
	}
	for i, start := range body.Times {
		if start < r.From || start >= r.To || (i > 0 && body.Times[i-1] >= start) {
			return false
		}
	}
	for _, array := range [][]float64{body.Open, body.High, body.Low, body.Close, body.Volume} {
		if len(array) != len(body.Times) {
			return false
		}
		for _, n := range array {
			if n < 0 || math.IsNaN(n) || math.IsInf(n, 0) {
				return false
			}
		}
	}
	if bytes.Equal(value.Watermark, []byte("null")) {
		empty, err := valuationHistory(context.Background(), CanonicalCandlePage{Items: []interfaces.Candle{}, SnapshotID: body.Snapshot, Algorithm: algorithm}, nil, mode)
		return err == nil && bytes.Equal(value.Body, empty) && value.Policy == historyPrivateCachePolicy && !value.Expiry.After(time.Now().Add(500*time.Millisecond))
	}
	if interfaces.ValidateJSON("Watermark", value.Watermark) != nil {
		return false
	}
	var watermark interfaces.Watermark
	if json.Unmarshal(value.Watermark, &watermark) != nil || watermark.Integrity != "healthy" {
		return false
	}
	return true
}

type chartFlight struct {
	done    chan struct{}
	cancel  context.CancelFunc
	waiters int
	value   chartCacheValue
	err     error
}
type HistoryCache struct {
	Redis    *redis.Client
	Revision PostgresHistoryRevision
	origin   chan struct{}
	mu       sync.Mutex
	flights  map[string]*chartFlight
	entries  map[string]chartCacheValue
	fetches  atomic.Uint64
}

func NewHistoryCache(rdb *redis.Client, revision PostgresHistoryRevision, maxOrigins int) (*HistoryCache, error) {
	if maxOrigins < 1 || maxOrigins > 32 {
		return nil, errors.New("invalid bounded history concurrency")
	}
	return &HistoryCache{Redis: rdb, Revision: revision, origin: make(chan struct{}, maxOrigins), flights: map[string]*chartFlight{}, entries: map[string]chartCacheValue{}}, nil
}
func (c *HistoryCache) OriginFetches() uint64 { return c.fetches.Load() }
func (c *HistoryCache) run(ctx context.Context, key string, load func(context.Context) (chartCacheValue, error)) (chartCacheValue, error) {
	if ctx.Err() != nil {
		return chartCacheValue{}, ctx.Err()
	}
	c.mu.Lock()
	flight := c.flights[key]
	leader := flight == nil
	if flight == nil {
		if len(c.flights) >= 256 {
			c.mu.Unlock()
			return chartCacheValue{}, errors.New("history admission exhausted")
		}
		worker, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		flight = &chartFlight{done: make(chan struct{}), cancel: cancel}
		c.flights[key] = flight
		go func() {
			value, err := load(worker)
			if worker.Err() != nil {
				err = worker.Err()
			}
			cancel()
			c.mu.Lock()
			flight.value = value
			flight.err = err
			delete(c.flights, key)
			close(flight.done)
			c.mu.Unlock()
		}()
	}
	flight.waiters++
	c.mu.Unlock()
	defer func() {
		c.mu.Lock()
		flight.waiters--
		if flight.waiters == 0 {
			flight.cancel()
		}
		c.mu.Unlock()
	}()
	select {
	case <-ctx.Done():
		return chartCacheValue{}, ctx.Err()
	case <-flight.done:
		value := flight.value
		if !leader && value.cacheState == cacheMiss {
			value.cacheState = "coalesced"
			value.originNanos = 0
		}
		return value, flight.err
	}
}
func (c *HistoryCache) read(ctx context.Context, r HistoryRequest, mode, algorithm string, permit *HistoricalCachePermit, source CanonicalCandleClient, _ *RPCSupplySource) (chartCacheValue, error) {
	if err := validateHistoryRequest(r); err != nil {
		return chartCacheValue{}, err
	}
	if (mode != modePrice && mode != modeTotalSupplyValuation) || algorithm == "" || len(algorithm) > 160 || c.origin == nil {
		return chartCacheValue{}, errors.New("invalid history cache authority")
	}
	requestKey := historyRequestKey(r, mode, algorithm, source.Endpoint, permit)
	return c.run(ctx, requestKey, func(ctx context.Context) (chartCacheValue, error) {
		select {
		case c.origin <- struct{}{}:
		case <-ctx.Done():
			return chartCacheValue{}, ctx.Err()
		}
		defer func() { <-c.origin }()
		version, err := c.Revision.Read(ctx, r)
		if err != nil {
			return chartCacheValue{}, err
		}
		key := "chart:v3:" + requestKey + ":" + version
		c.mu.Lock()
		cached, ok := c.entries[key]
		c.mu.Unlock()
		// Only fully validated fills enter this private map. Reuse that proof
		// while the scope and bytes are identical. Redis remains untrusted.
		if ok && cached.Scope == key && cached.Expiry.After(time.Now()) && cached.ETag == chartETag(key, cached.Watermark, cached.Body) {
			cached.cacheState, cached.originNanos = cacheHit, 0
			return cached, nil
		}
		redisHealthy := c.Redis != nil
		lockKey := key + ":fill"
		owner := uuid.NewString()
		locked := false
		if redisHealthy {
			value, e := c.Redis.Get(ctx, key).Bytes()
			if e == nil && len(value) <= 16*1024*1024 && json.Unmarshal(value, &cached) == nil && validChartCache(cached, key, r, mode, algorithm) {
				cached.cacheState, cached.originNanos = cacheHit, 0
				return cached, nil
			}
			if e != nil && !errors.Is(e, redis.Nil) {
				redisHealthy = false
			}
		}
		if redisHealthy {
			for {
				locked, err = c.Redis.SetNX(ctx, lockKey, owner, 3*time.Second).Result()
				if err != nil {
					redisHealthy = false
					break
				}
				if locked {
					break
				}
				select {
				case <-ctx.Done():
					return chartCacheValue{}, ctx.Err()
				case <-time.After(10 * time.Millisecond):
				}
				raw, e := c.Redis.Get(ctx, key).Bytes()
				if e == nil && len(raw) <= 16*1024*1024 && json.Unmarshal(raw, &cached) == nil && validChartCache(cached, key, r, mode, algorithm) {
					cached.cacheState, cached.originNanos = cacheHit, 0
					return cached, nil
				}
				if e != nil && !errors.Is(e, redis.Nil) {
					redisHealthy = false
					break
				}
			}
		}
		if locked {
			defer func() {
				release, done := context.WithTimeout(context.Background(), 250*time.Millisecond)
				defer done()
				_ = c.Redis.Eval(release, `if redis.call('GET',KEYS[1])==ARGV[1] then return redis.call('DEL',KEYS[1]) else return 0 end`, []string{lockKey}, owner).Err()
			}()
		}

		c.fetches.Add(1)
		originStarted := time.Now()
		page, err := source.Read(ctx, r)
		originNanos := time.Since(originStarted).Nanoseconds()
		if err != nil {
			return chartCacheValue{}, err
		}
		if page.Algorithm != algorithm {
			return chartCacheValue{}, errors.New("history algorithm scope mismatch")
		}
		var facts supplyReader
		if algorithm == engine.LegacySeriesAlgorithm && len(page.Items) != 0 {
			facts = c.Revision.issuance(ctx, r.Symbol)
		}
		var projection historyBody
		body, err := encodeHistory(ctx, page, facts, mode, &projection)
		if err != nil {
			return chartCacheValue{}, err
		}
		after, err := c.Revision.Read(ctx, r)
		if err != nil {
			return chartCacheValue{}, fmt.Errorf("history revision read failed: %w", err)
		}
		if after != version {
			return chartCacheValue{}, errors.New("history revision changed during fill")
		}
		watermark, _ := json.Marshal(page.Watermark)
		policy := historyPrivateCachePolicy
		ttl := 60 * time.Second
		if page.Watermark == nil {
			ttl = 500 * time.Millisecond
		}
		if page.Watermark != nil && page.Complete && permit != nil && permit.Complete && permit.RevisionDigest == version && permit.InvalidationEvidenceID != "" && permit.MaxAge >= time.Second && permit.MaxAge <= 60*time.Second {
			ttl = permit.MaxAge
			policy = "public, max-age=" + strconv.FormatInt(int64(ttl/time.Second), 10) + ", must-revalidate"
		}
		value := chartCacheValue{cacheState: cacheMiss, originNanos: originNanos, Scope: key, Watermark: watermark, Body: body, ETag: chartETag(key, watermark, body), Policy: policy, Expiry: time.Now().Add(ttl)}
		if ctx.Err() != nil || !validHistoryBody(value, key, r, mode, algorithm, projection) {
			return chartCacheValue{}, errors.New("invalid canonical history cache fill")
		}
		// Failed enrichment must be retried on the next request.
		if projection.Status == statusUnavailable {
			return value, nil
		}
		c.mu.Lock()
		// Bound retained response bytes as well as entry count. Prefer expired
		// entries, then the nearest expiry, with deterministic ties.
		const budget = 64 << 20
		size := len(value.Body) + len(value.Watermark)
		for k, v := range c.entries {
			if k == key || !v.Expiry.After(time.Now()) {
				delete(c.entries, k)
				continue
			}
			size += len(v.Body) + len(v.Watermark)
		}
		for len(c.entries) > 0 && (len(c.entries) >= 128 || size > budget) {
			var first string
			for k, v := range c.entries {
				if first == "" || v.Expiry.Before(c.entries[first].Expiry) || v.Expiry.Equal(c.entries[first].Expiry) && k < first {
					first = k
				}
			}
			size -= len(c.entries[first].Body) + len(c.entries[first].Watermark)
			delete(c.entries, first)
		}
		c.entries[key] = value
		c.mu.Unlock()
		if redisHealthy {
			raw, _ := json.Marshal(value)
			if len(raw) <= 16*1024*1024 {
				_ = c.Redis.Set(ctx, key, raw, ttl).Err()
			}
		}
		return value, nil
	})
}

type ProductionHistoryHandler struct {
	Logger           *slog.Logger
	Source           CanonicalCandleClient
	Supply           *RPCSupplySource
	Cache            *HistoryCache
	Algorithm        string
	HistoricalPermit *HistoricalCachePermit
}

func (h ProductionHistoryHandler) ServeHTTP(w http.ResponseWriter, req *http.Request) {
	logger := h.Logger
	if logger == nil {
		logger = slog.Default()
	}
	if len(req.URL.RawQuery) > 16384 {
		historyError(w, 422, "FIELD_INVALID", "history query too large", false)
		return
	}
	q, err := url.ParseQuery(req.URL.RawQuery)
	if err != nil {
		historyError(w, 422, "FIELD_INVALID", "malformed history query", false)
		return
	}
	mode := q.Get("mode")
	if mode == "" {
		mode = modePrice
	}
	if len(q["mode"]) > 1 || (mode != modePrice && mode != modeTotalSupplyValuation) {
		historyError(w, 422, "FIELD_INVALID", "unsupported chart mode", false)
		return
	}
	q.Del("mode")
	r, err := parseHistory(q)
	if err != nil || q.Has("cursor") {
		historyError(w, 422, "FIELD_INVALID", "invalid versioned history request", false)
		return
	}
	if r.From == 0 && r.Countback > 0 && r.To > maxHistorySpan {
		r.From = r.To - maxHistorySpan
	}
	if h.Cache == nil || h.Algorithm == "" {
		logger.ErrorContext(req.Context(), "chart history unavailable", "err", "history cache or algorithm absent")
		historyError(w, 503, "DEPENDENCY_UNAVAILABLE", "history cache authority unavailable", true)
		return
	}
	ctx, cancel := context.WithTimeout(req.Context(), 3500*time.Millisecond)
	defer cancel()
	value, err := h.Cache.read(ctx, r, mode, h.Algorithm, h.HistoricalPermit, h.Source, h.Supply)
	if errors.Is(err, ErrUnknownPool) {
		historyError(w, 404, "NOT_FOUND", "unknown pool", false)
		return
	}
	if err != nil || ctx.Err() != nil {
		logger.ErrorContext(ctx, "chart history read failed", "err", errors.Join(err, ctx.Err()))
		historyError(w, 503, "DEPENDENCY_UNAVAILABLE", "canonical history unavailable", true)
		return
	}
	w.Header().Set("X-Chart-Cache", value.cacheState)
	if value.cacheState == cacheMiss {
		w.Header().Set("Server-Timing", fmt.Sprintf("chart-origin;dur=%.6f", float64(value.originNanos)/1e6))
	}
	w.Header().Set("ETag", value.ETag)
	w.Header().Set("Cache-Control", value.Policy)
	w.Header().Set("X-Schema-Version", "2")
	w.Header().Set("Content-Type", "application/json")
	if req.Header.Get("If-None-Match") == value.ETag {
		w.WriteHeader(http.StatusNotModified)
		return
	}
	_, _ = w.Write(value.Body)
}

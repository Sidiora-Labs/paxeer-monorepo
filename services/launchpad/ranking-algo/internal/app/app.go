// Package app wires the core/ranking-algo service together (config, pgxpool,
// Redis, ranking service, scheduler, rate-limited HTTP API, graceful shutdown)
// and owns its lifecycle. Ports @market-microservices/ranking-algo/src/index.ts.
package app

import (
	"context"
	"crypto/sha256"
	"crypto/tls"
	"crypto/x509"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode"

	"github.com/Sidiora-Technologies/KindleLaunch/shared/canonicalsource"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/delivery"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/queue"
	sharedsecrets "github.com/Sidiora-Technologies/KindleLaunch/shared/secrets"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/telemetry"
	chimiddleware "github.com/go-chi/chi/v5/middleware"
	"github.com/google/uuid"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	goredis "github.com/redis/go-redis/v9"

	shareddb "github.com/Sidiora-Technologies/KindleLaunch/shared/db"
	sharedhttp "github.com/Sidiora-Technologies/KindleLaunch/shared/http"
	sharedlog "github.com/Sidiora-Technologies/KindleLaunch/shared/log"
	sharedprocess "github.com/Sidiora-Technologies/KindleLaunch/shared/process"
	sharedredis "github.com/Sidiora-Technologies/KindleLaunch/shared/redis"

	"github.com/Sidiora-Technologies/KindleLaunch/core/ranking-algo/internal/config"
	"github.com/Sidiora-Technologies/KindleLaunch/core/ranking-algo/internal/httpapi"
	"github.com/Sidiora-Technologies/KindleLaunch/core/ranking-algo/internal/ranker"
	"github.com/Sidiora-Technologies/KindleLaunch/core/ranking-algo/internal/store"
)

const (
	// rateLimitMax/Window mirror the TS registerRateLimit(max:100, windowSeconds:60).
	rateLimitMax    = 100
	rateLimitWindow = 60 * time.Second
	productionEnv   = "production"
	metricsPath     = "/metrics"
	healthLivePath  = "/health/live"
	healthReadyPath = "/health/ready"
	healthBuildPath = "/health/build"
)

// App is a fully-wired, ready-to-run ranking-algo service.
type App struct {
	native     *nativeRankingRuntime
	secretStop context.CancelFunc
	tracker    *sharedprocess.Tracker
	Router     http.Handler
	Service    *ranker.Service
	cfg        config.Config

	pool  *pgxpool.Pool
	redis *goredis.Client
}

// New builds every component (no migrations: ranking-algo reads schemas owned by
// other services — SECTION 9 read-mostly).
func New(ctx context.Context, cfg config.Config, logger *slog.Logger) (*App, error) {
	secretCheck, secretStop, secretErr := cfg.ResolveProductionSecrets(ctx)
	if secretErr != nil {
		return nil, secretErr
	}
	secretOwned := false
	defer func() {
		if !secretOwned {
			secretStop()
		}
	}()
	tracker := sharedprocess.NewTracker()
	var metrics *telemetry.Metrics
	if cfg.NodeEnv == productionEnv {
		var e error
		metrics, e = telemetry.New("rankingd", cfg.RuntimeMetricsEnvironment, cfg.RuntimeZone)
		if e != nil {
			return nil, e
		}
	}
	secretChecks := map[string]sharedhttp.Check{}
	if secretCheck != nil {
		secretChecks["secrets"] = secretCheck
	}

	pool, err := cfg.OpenRuntimePool(ctx, "rankingd", shareddb.PoolOptions{
		MaxConns:         20,
		MaxConnIdleTime:  10 * time.Second,
		ConnectTimeout:   3 * time.Second,
		StatementTimeout: 15 * time.Second,
	})
	if err != nil {
		return nil, err
	}

	rdb, err := sharedredis.NewClient(cfg.RedisURL)
	if err != nil {
		shareddb.ClosePool(pool)
		return nil, err
	}

	if cfg.NodeEnv == productionEnv {
		nativeApp, nativeErr := newNativeApp(ctx, cfg, logger, pool, rdb, tracker, metrics, secretChecks, secretStop)
		secretOwned = nativeErr == nil
		if nativeErr != nil {
			shareddb.ClosePool(pool)
			nativeErr = errors.Join(nativeErr, rdb.Close())
		}
		return nativeApp, nativeErr
	}
	svc := ranker.NewService(store.New(pool), rdb, cfg.RankingMaxEntries, logger)

	router := sharedhttp.NewRouter(sharedhttp.ServerOptions{
		CORSOrigins: cfg.CORSAllowedOrigins,
		Health: sharedhttp.HealthDeps{
			Custom: secretChecks,
			State:  tracker.Ready,
			DB:     func(c context.Context) error { return cfg.CheckRuntimeSchema(c, pool) },
			Redis:  func(c context.Context) error { return rdb.Ping(c).Err() },
		},
	})

	// Rate-limited ranking routes (health stays un-throttled). Middleware must be
	// declared on the group before the routes are registered (chi rule).
	router.Group(func(gr chi.Router) {
		gr.Use(sharedhttp.RateLimit(sharedhttp.RateLimitOptions{
			Max:    rateLimitMax,
			Window: rateLimitWindow,
			Redis:  rdb,
		}))
		httpapi.RegisterRankings(gr, rdb)
	})

	if metrics != nil {
		router.Handle(metricsPath, metrics)
	}
	if err := tracker.SetReady(); err != nil {
		return nil, err
	}
	secretOwned = true
	return &App{secretStop: secretStop, tracker: tracker,
		Router:  runtimeHandler(tracker, router, metrics),
		Service: svc,
		cfg:     cfg,
		pool:    pool,
		redis:   rdb,
	}, nil
}

// Close releases all resources.
func (a *App) Close() {
	if a.native != nil {
		a.native.close()
	}
	if a.secretStop != nil {
		a.secretStop()
	}
	if a.pool != nil {
		shareddb.ClosePool(a.pool)
	}
	if a.redis != nil {
		_ = a.redis.Close()
	}
}

// Run loads config, builds the App, computes the initial rankings, schedules the
// recurring recomputes, serves the HTTP API, and blocks until shutdown.
func Run(parent context.Context) error {
	cfg, err := config.Load()
	if err != nil {
		return err
	}
	logger := sharedlog.New("ranking-algo", cfg.LogLevel)
	slog.SetDefault(logger)
	logger.Info("starting ranking-algo service", "trendingMinHourWallets", cfg.TrendingMinHourWallets)

	ctx, cancel := context.WithCancel(parent)
	defer cancel()

	ctx, startup, err := shareddb.ListenStartup(ctx, fmt.Sprintf("%s:%d", cfg.BindAddress, cfg.Port))
	if err != nil {
		return err
	}
	defer startup.Close()

	app, err := New(ctx, cfg, logger)
	if err != nil {
		return err
	}
	defer app.Close()

	if app.native != nil {
		app.native.run(ctx)
	} else {
		// Initial run before scheduling (parity with index.ts await runAll/runNew).
		if err := app.Service.RunAll(ctx); err != nil {
			logger.Error("initial runAll failed", slog.Any("err", err))
		}
		if err := app.Service.RunNew(ctx); err != nil {
			logger.Error("initial runNew failed", slog.Any("err", err))
		}

		go app.scheduleLoop(ctx, cfg.TickInterval(), app.Service.RunAll, "runAll")
		go app.scheduleLoop(ctx, cfg.NewTickInterval(), app.Service.RunNew, "runNew")

	}
	serveErr := make(chan error, 2)
	var healthSrv, tlsSrv *http.Server
	if app.native != nil {
		healthSrv = &http.Server{Addr: fmt.Sprintf("%s:%d", cfg.BindAddress, cfg.Port), Handler: healthOnlyHandler(app.Router), ConnState: app.tracker.ConnState, ReadHeaderTimeout: 10 * time.Second}
		tlsSrv = &http.Server{Addr: cfg.PrivateListenAddress, Handler: app.Router, ConnState: app.tracker.ConnState, ReadHeaderTimeout: 10 * time.Second, TLSConfig: app.native.serverTLS.Clone()}
		go func() {
			logger.Info("http health listener", slog.Int("port", cfg.Port))
			if err := startup.Serve(healthSrv); err != nil && !errors.Is(err, http.ErrServerClosed) {
				serveErr <- err
				cancel()
			}
		}()
		go func() {
			logger.Info("http TLS listener", slog.String("address", cfg.PrivateListenAddress))
			listener, err := net.Listen("tcp", tlsSrv.Addr)
			if err == nil {
				err = tlsSrv.Serve(tls.NewListener(listener, tlsSrv.TLSConfig))
			}
			if err != nil && !errors.Is(err, http.ErrServerClosed) {
				serveErr <- err
				cancel()
			}
		}()
	} else {
		srv := &http.Server{Addr: fmt.Sprintf("%s:%d", cfg.BindAddress, cfg.Port), Handler: app.Router, ConnState: app.tracker.ConnState, ReadHeaderTimeout: 10 * time.Second}
		go func() {
			logger.Info("http server listening", slog.Int("port", cfg.Port))
			if err := startup.Serve(srv); err != nil && !errors.Is(err, http.ErrServerClosed) {
				serveErr <- err
				cancel()
			}
		}()
		healthSrv = srv
	}

	shutErr := sharedprocess.Run(ctx, sharedprocess.Options{Tracker: app.tracker,
		Logger: logger,
		OnShutdown: func(sctx context.Context) error {
			cancel()
			if tlsSrv != nil {
				return errors.Join(tlsSrv.Shutdown(sctx), healthSrv.Shutdown(sctx))
			}
			return healthSrv.Shutdown(sctx)
		},
	})

	cancel()

	select {
	case err := <-serveErr:
		return err
	default:
		return shutErr
	}
}

func healthOnlyHandler(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != healthLivePath && r.URL.Path != healthReadyPath && r.URL.Path != healthBuildPath {
			http.NotFound(w, r)
			return
		}
		next.ServeHTTP(w, r)
	})
}

// scheduleLoop invokes run on every tick until ctx is cancelled, logging (but
// not propagating) per-cycle errors so one bad cycle never kills the scheduler
// (parity with the try/catch in index.ts runAll/runNew).
func (a *App) scheduleLoop(ctx context.Context, interval time.Duration, run func(context.Context) error, name string) {
	logger := sharedlog.New("ranking-algo", a.cfg.LogLevel)
	ticker := time.NewTicker(interval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			if err := run(ctx); err != nil {
				logger.Error("ranking cycle failed", slog.String("cycle", name), slog.Any("err", err))
			}
		}
	}
}

func runtimeHandler(tracker *sharedprocess.Tracker, next http.Handler, metrics *telemetry.Metrics) http.Handler {
	observed := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if metrics == nil || r.Method != http.MethodGet || r.URL.Path == metricsPath {
			next.ServeHTTP(w, r)
			return
		}
		started := time.Now()
		writer := chimiddleware.NewWrapResponseWriter(w, r.ProtoMajor)
		next.ServeHTTP(writer, r)
		status := writer.Status()
		if status == 0 {
			status = http.StatusOK
		}
		exclusion := ""
		if r.Context().Err() != nil {
			exclusion = "client_cancel"
		}
		if status == 400 || status == 422 {
			exclusion = "invalid_request"
		}
		_ = metrics.RecordRead("other", status, time.Since(started), exclusion)
	})
	tracked := tracker.Middleware(observed)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/health" || r.URL.Path == healthLivePath || r.URL.Path == healthReadyPath || r.URL.Path == metricsPath {
			next.ServeHTTP(w, r)
			return
		}
		tracked.ServeHTTP(w, r)
	})
}

// trustedGatewayIngress is the router of the native runtime: health, build
// identity and metrics paths pass, every other request must carry the pinned
// gateway client certificate.
func trustedGatewayIngress(router http.Handler, gatewayDNS, gatewayCertSHA256 string) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, request *http.Request) {
		if request.URL.Path == "/health" || request.URL.Path == healthLivePath || request.URL.Path == healthReadyPath || request.URL.Path == healthBuildPath || request.URL.Path == metricsPath {
			router.ServeHTTP(w, request)
			return
		}
		if request.TLS == nil || len(request.TLS.VerifiedChains) == 0 || len(request.TLS.PeerCertificates) == 0 || request.TLS.PeerCertificates[0].VerifyHostname(gatewayDNS) != nil || fmt.Sprintf("%x", sha256.Sum256(request.TLS.PeerCertificates[0].Raw)) != gatewayCertSHA256 {
			sharedhttp.WriteJSON(w, 403, map[string]string{"code": "TRUSTED_INGRESS_REQUIRED"})
			return
		}
		router.ServeHTTP(w, request)
	})
}

type nativeRankingRuntime struct {
	binding                     config.RankingRuntimeBinding
	serverTLS                   *tls.Config
	visibility                  *rankingVisibilityClient
	reader                      *store.CanonicalInputReader
	redis                       *goredis.Client
	published                   chan struct{}
	coordinator                 *ranker.Coordinator
	publication                 *store.PublicationStore
	cache                       *store.SnapshotCache
	pool                        *pgxpool.Pool
	stream                      delivery.StreamWriter
	guard                       *queue.EpochGuard
	provider                    sharedsecrets.Provider
	secrets                     map[string]string
	ctx                         context.Context
	stop                        context.CancelFunc
	client                      *http.Client
	evidenceClient              *http.Client
	logger                      *slog.Logger
	workers                     sync.WaitGroup
	refreshMu                   sync.Mutex
	refreshStep                 map[string]string
	refusalLogged               map[string]time.Time
	source                      *canonicalSourceMonitor
	now                         func() time.Time
	publicationRecoveryCategory string
	publicationRecoveryClass    string
	publicationRecoveryPending  bool
}
type rankingVisibilityClient struct {
	endpoint string
	client   *http.Client
	now      func() time.Time
}

func (c *rankingVisibilityClient) ReadRankingVisibility(ctx context.Context) (store.RankingVisibility, error) {
	var out store.RankingVisibility
	bounded, stop := context.WithTimeout(ctx, 2*time.Second)
	defer stop()
	request, err := http.NewRequestWithContext(bounded, http.MethodGet, c.endpoint, nil)
	if err != nil {
		return out, err
	}
	response, err := c.client.Do(request)
	if err != nil {
		slog.Error("ranking visibility request failed", "error", err)
		return out, err
	}
	defer func() {
		if closeErr := response.Body.Close(); closeErr != nil {
			slog.Warn("ranking visibility response close failed", "error", closeErr)
		}
	}()
	if response.StatusCode != 200 {
		slog.Error("ranking visibility response unavailable", "status", response.StatusCode)
		return out, ranker.ErrUnavailable
	}
	raw, err := io.ReadAll(io.LimitReader(response.Body, 64<<20+1))
	if err != nil || len(raw) > 64<<20 {
		slog.Error("ranking visibility body unavailable", "error", err, "oversized", len(raw) > 64<<20)
		return out, ranker.ErrUnavailable
	}
	if json.Unmarshal(raw, &out) != nil || !out.Complete || len(out.Revision) != 64 || out.Pools == nil || len(out.Pools) > 1000000 || out.ObservedAt.IsZero() {
		slog.Error("ranking visibility document invalid or incomplete")
		return out, ranker.ErrUnavailable
	}
	now := c.now()
	if out.ObservedAt.After(now.Add(store.RankingVisibilityClockAllowance)) || now.Sub(out.ObservedAt) > 60*time.Second {
		slog.Error("ranking visibility observation outside freshness window")
		return out, ranker.ErrUnavailable
	}
	return out, nil
}
func (c *rankingVisibilityClient) CurrentRankingRevision(ctx context.Context) (string, time.Time, error) {
	snapshot, err := c.ReadRankingVisibility(ctx)
	return snapshot.Revision, snapshot.ObservedAt, err
}
func rankingBoundBytes(path, digest string) ([]byte, error) {
	info, err := os.Lstat(path)
	if err != nil || !info.Mode().IsRegular() || info.Size() < 1 || info.Size() > 1<<20 || len(digest) != 64 {
		return nil, ranker.ErrUnavailable
	}
	f, err := os.OpenInRoot(filepath.Dir(path), filepath.Base(path))
	if err != nil {
		return nil, ranker.ErrUnavailable
	}
	defer func() {
		if closeErr := f.Close(); closeErr != nil {
			slog.Warn("ranking bound file close failed", "error", closeErr)
		}
	}()
	raw, err := io.ReadAll(io.LimitReader(f, 1<<20+1))
	if err != nil || len(raw) > 1<<20 || fmt.Sprintf("%x", sha256.Sum256(raw)) != digest {
		return nil, ranker.ErrUnavailable
	}
	return raw, nil
}
func newNativeApp(ctx context.Context, cfg config.Config, logger *slog.Logger, pool *pgxpool.Pool, rdb *goredis.Client, tracker *sharedprocess.Tracker, metrics *telemetry.Metrics, checks map[string]sharedhttp.Check, secretStop context.CancelFunc) (*App, error) {
	lifecycle, stop := context.WithCancel(ctx)
	native := &nativeRankingRuntime{ctx: lifecycle, stop: stop, pool: pool, logger: logger, secrets: map[string]string{}, refreshStep: map[string]string{}}
	owned := false
	defer func() {
		if !owned {
			native.close()
		}
	}()
	if err := config.ReadBoundDocument(cfg.RankingRuntimeFile, cfg.RankingRuntimeSHA256, &native.binding); err != nil {
		return nil, err
	}
	b := native.binding
	if b.Version != 2 || b.GatewayDNS == "" || len(b.GatewayCertSHA256) != 64 || b.VisibilityDNS == "" || len(b.VisibilityCertSHA256) != 64 || b.MaxAttempts < 1 || b.MaxAttempts > 100 || b.MaximumReads < 1 || b.MaximumReads > 64 || cfg.TickInterval() != 30*time.Second || cfg.NewTickInterval() != 10*time.Second {
		return nil, errors.New("ranking runtime binding unavailable")
	}
	evidenceEndpoint, err := url.Parse(b.EvidenceEndpoint)
	if err != nil || (evidenceEndpoint.Scheme != "http" && evidenceEndpoint.Scheme != "https") || evidenceEndpoint.Hostname() == "" || evidenceEndpoint.User != nil || strings.ContainsAny(b.EvidenceEndpoint, "?#") || strings.IndexFunc(b.EvidenceEndpoint, func(r rune) bool { return unicode.IsSpace(r) || unicode.IsControl(r) }) >= 0 || evidenceEndpoint.EscapedPath() != "/internal/ranking-evidence" {
		return nil, errors.New("ranking runtime binding evidenceEndpoint unavailable")
	}
	if port := evidenceEndpoint.Port(); port != "" {
		number, parseErr := strconv.Atoi(port)
		if parseErr != nil || number < 1 || number > 65535 {
			return nil, errors.New("ranking runtime binding evidenceEndpoint unavailable")
		}
	} else if strings.HasSuffix(evidenceEndpoint.Host, ":") {
		return nil, errors.New("ranking runtime binding evidenceEndpoint unavailable")
	}
	native.evidenceClient = &http.Client{Transport: &http.Transport{Proxy: nil, MaxIdleConns: 4, MaxIdleConnsPerHost: 4, ResponseHeaderTimeout: 2 * time.Second}, Timeout: 3 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	evidence, err := store.NewHTTPCanonicalEvidence(b.EvidenceEndpoint, native.evidenceClient)
	if err != nil {
		return nil, fmt.Errorf("ranking runtime binding evidenceEndpoint: %w", err)
	}
	provider, err := sharedsecrets.NewChecked(sharedsecrets.Options{Provider: sharedsecrets.ProviderType(cfg.SecretsProvider), CacheTTL: 0})
	if err != nil {
		return nil, err
	}
	native.provider = provider
	secret := func(ref string) (string, error) {
		if ref == "" {
			return "", ranker.ErrUnavailable
		}
		value, err := provider.GetRequired(ctx, ref)
		if err != nil {
			return "", fmt.Errorf("ranking required secret unavailable: %s", ref)
		}
		native.secrets[ref] = value
		return value, nil
	}
	ca, err := rankingBoundBytes(b.CAFile, b.CASHA256)
	if err != nil {
		return nil, err
	}
	roots := x509.NewCertPool()
	if !roots.AppendCertsFromPEM(ca) {
		return nil, ranker.ErrUnavailable
	}
	certificate, err := rankingBoundBytes(b.ClientCertFile, b.ClientCertSHA256)
	if err != nil {
		return nil, err
	}
	key, err := secret(b.ClientKeyReference)
	if err != nil {
		return nil, err
	}
	pair, err := tls.X509KeyPair(certificate, []byte(key))
	if err != nil {
		return nil, err
	}
	clientTLS := &tls.Config{MinVersion: tls.VersionTLS13, RootCAs: roots, Certificates: []tls.Certificate{pair}}
	pinned := clientTLS.Clone()
	pinned.ServerName = b.VisibilityDNS
	pinned.VerifyConnection = func(connection tls.ConnectionState) error {
		if len(connection.PeerCertificates) == 0 || connection.PeerCertificates[0].VerifyHostname(b.VisibilityDNS) != nil || fmt.Sprintf("%x", sha256.Sum256(connection.PeerCertificates[0].Raw)) != b.VisibilityCertSHA256 {
			return ranker.ErrUnavailable
		}
		return nil
	}
	endpoint, err := url.Parse(b.VisibilityEndpoint)
	if err != nil || endpoint.Scheme != "https" || endpoint.Host == "" || endpoint.User != nil || endpoint.RawQuery != "" || endpoint.Fragment != "" || endpoint.Path != "/internal/v2/social/ranking-visibility" {
		return nil, ranker.ErrUnavailable
	}
	native.client = &http.Client{Transport: &http.Transport{TLSClientConfig: pinned, Proxy: nil, MaxIdleConns: 8, MaxIdleConnsPerHost: 4, ResponseHeaderTimeout: 2 * time.Second}, Timeout: 3 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	native.visibility = &rankingVisibilityClient{endpoint: b.VisibilityEndpoint, client: native.client, now: time.Now}
	certificate, err = rankingBoundBytes(b.ServerCertFile, b.ServerCertSHA256)
	if err != nil {
		return nil, err
	}
	key, err = secret(b.ServerKeyReference)
	if err != nil {
		return nil, err
	}
	pair, err = tls.X509KeyPair(certificate, []byte(key))
	if err != nil {
		return nil, err
	}
	native.serverTLS = &tls.Config{MinVersion: tls.VersionTLS13, Certificates: []tls.Certificate{pair}, ClientAuth: tls.RequireAndVerifyClientCert, ClientCAs: roots}
	guard, err := queue.NewEpochGuard(b.RecoverySchema, b.RecoveryEpoch, b.RecoveryRegion)
	if err != nil {
		return nil, err
	}
	native.guard = guard
	native.reader, err = store.NewCanonicalInputReader(b.SourceSchema, b.StatsSchema, b.SourceStream, b.ProjectionVersion, native.visibility)
	if err != nil {
		return nil, err
	}
	native.reader.Evidence = evidence
	native.reader.TrendingMinHourWallets = cfg.TrendingMinHourWallets
	// One definition of a current source gates the write side, readiness,
	// the gauges and the heartbeat.
	sourceConfig, err := canonicalsource.ConfigFromEnv(os.Getenv)
	if err != nil {
		return nil, err
	}
	native.now = time.Now
	native.source = newCanonicalSourceMonitor(pool, b.SourceStream, sourceConfig, logger, native.now)
	native.reader.Freshness = sourceConfig
	native.reader.ObserveSource = native.source.observe
	source, err := store.NewFrozenInputs(pool, native.reader)
	if err != nil {
		return nil, err
	}
	native.publication, err = store.NewPublicationStore(pool, b.RankingSchema, guard)
	if err != nil {
		return nil, err
	}
	native.coordinator, err = ranker.NewCoordinator(source, native.publication)
	if err != nil {
		return nil, err
	}
	native.coordinator.ObserveSnapshot = func(category, runID string, eligible int, exclusions map[string]int) {
		logger.Info("ranking snapshot committed", "category", category, "runId", runID, "eligible", eligible, "exclusions", exclusions)
	}
	native.redis = rdb
	native.published = make(chan struct{}, 1)
	native.cache, err = store.NewSnapshotCache(rdb, b.CacheNamespace)
	if err != nil {
		return nil, err
	}
	cursorRaw, err := secret(b.CursorKeyReference)
	if err != nil {
		return nil, err
	}
	cursorKey, err := base64.RawURLEncoding.Strict().DecodeString(cursorRaw)
	if err != nil || len(cursorKey) > 64 {
		return nil, ranker.ErrUnavailable
	}
	cursor, err := ranker.NewCursorCodec(cursorKey)
	if err != nil {
		return nil, err
	}
	handler, err := httpapi.NewSnapshots(native.publication.SnapshotStore, native.cache, cursor, native.visibility, b.MaximumReads)
	if err != nil {
		return nil, err
	}
	// Category heads are committed to api_stream (append_ranking) and relayed
	// to NATS by the api_stream outbox relay; ranking holds no broker
	// connection, so the binding's NATS fields are not read.
	native.stream = delivery.StreamWriter{Schema: "api_stream"}
	checks["ranking"] = native.ready
	advisories := map[string]sharedhttp.Check{}
	registerSourceAdvisory(advisories, native.source)
	router := sharedhttp.NewRouter(sharedhttp.ServerOptions{CORSOrigins: cfg.CORSAllowedOrigins, Health: sharedhttp.HealthDeps{Custom: checks, Advisory: advisories, State: tracker.Ready, DB: func(c context.Context) error { return cfg.CheckRuntimeSchema(c, pool) }, Redis: func(c context.Context) error { return rdb.Ping(c).Err() }}})
	router.Group(func(gr chi.Router) { httpapi.RegisterSnapshots(gr, handler) })
	router.Get("/internal/v2/rankings/inputs", func(w http.ResponseWriter, request *http.Request) {
		bounded, cancel := context.WithTimeout(request.Context(), 30*time.Second)
		defer cancel()
		raw, err := native.reader.MarshalUniverse(bounded, pool, uuid.NewString())
		if err != nil {
			logger.Error("ranking input read failed", "error", err)
			sharedhttp.WriteJSON(w, 503, map[string]string{"code": "RANKING_INPUT_UNAVAILABLE"})
			return
		}
		w.Header().Set("Cache-Control", "no-store")
		sharedhttp.WriteJSON(w, 200, raw)
	})
	// /metrics is served whether or not request telemetry is configured, so
	// the source gauges are always scrapeable.
	rankingMetrics := &openFillMetrics{reads: metrics}
	native.coordinator.ObserveOpenFillPools = rankingMetrics.observe
	router.Handle(metricsPath, newRankingMetricsHandler(metrics, rankingMetrics, native.source))
	if err = tracker.SetReady(); err != nil {
		return nil, err
	}
	ingress := trustedGatewayIngress(router, b.GatewayDNS, b.GatewayCertSHA256)
	owned = true
	return &App{native: native, secretStop: secretStop, tracker: tracker, Router: runtimeHandler(tracker, ingress, metrics), cfg: cfg, pool: pool, redis: rdb}, nil
}

// An evidence refusal leaves the current public projection in service.
// Keep the original age and all readiness fences other than freshness.
func (r *nativeRankingRuntime) servable(h ranker.Header, now time.Time) bool {
	if !h.Stale(now) {
		return true
	}
	if h.CutoffTime > now.Unix() {
		return false
	}
	kind := "all"
	if h.Category == "new" {
		kind = "new"
	}
	r.refreshMu.Lock()
	defer r.refreshMu.Unlock()
	return r.refreshStep[kind] == "evidence"
}

func (r *nativeRankingRuntime) ready(ctx context.Context) error {
	for ref, old := range r.secrets {
		value, err := r.provider.GetRequired(ctx, ref)
		if err != nil || value != old {
			return fmt.Errorf("ranking secret unavailable or rotated: %s", ref)
		}
	}
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return err
	}
	err = r.guard.Assert(ctx, tx)
	err = errors.Join(err, tx.Rollback(ctx))
	if err != nil {
		return err
	}
	visibility, err := r.visibility.ReadRankingVisibility(ctx)
	if err != nil {
		return err
	}
	now := time.Now().UTC()
	for _, category := range append(ranker.HeavyCategoryNames(), "new") {
		h, err := r.publication.Current(ctx, category)
		if err != nil || !r.servable(h, now) || h.Provenance.ModerationRevision != visibility.Revision {
			return ranker.ErrUnavailable
		}
	}
	health, err := r.publication.PublicationHealth(ctx, now, r.binding.MaxAttempts)
	if err != nil {
		return err
	}
	if health.Exhausted > 0 || health.OldestPendingAgeSeconds > 60 {
		return ranker.ErrUnavailable
	}
	return nil
}
func (r *nativeRankingRuntime) watchMarketCommits(wake chan struct{}) {
	const channel = "launchpad:market:committed:v1"
	for r.ctx.Err() == nil {
		sub := r.redis.Subscribe(r.ctx, channel)
		// Channel hides subscription errors. Check the initial acknowledgement
		// here so an ACL refusal is visible and a corrected grant takes effect.
		if _, err := sub.ReceiveTimeout(r.ctx, 2*time.Second); err != nil {
			_ = sub.Close()
			if r.ctx.Err() != nil {
				return
			}
			r.logger.Warn("ranking wake subscription failed", slog.Any("error", err))
			select {
			case <-r.ctx.Done():
				return
			case <-time.After(30 * time.Second):
				continue
			}
		}
		defer sub.Close()
		messages := sub.Channel()
		for {
			select {
			case <-r.ctx.Done():
				return
			case _, ok := <-messages:
				if !ok {
					return
				}
				signalRefresh(wake)
			}
		}
	}
}

func (r *nativeRankingRuntime) run(parent context.Context) {
	r.workers.Add(3)
	wake := make(chan struct{}, 1)
	if r.redis != nil {
		r.workers.Add(1)
		go func() {
			defer r.workers.Done()
			r.watchMarketCommits(wake)
		}()
	}
	for _, newOnly := range []bool{false, true} {
		go func(newOnly bool) {
			defer r.workers.Done()
			var updates <-chan struct{}
			// The new category is driven by creations, not trades.
			if !newOnly {
				updates = wake
			}
			_ = r.coordinator.RunOn(r.ctx, newOnly, func(err error) {
				if err == nil {
					signalRefresh(r.published)
				}
				r.reportRefresh(newOnly, err)
			}, updates)
		}(newOnly)
	}
	go func() {
		defer r.workers.Done()
		r.runPublication()
	}()
}

func publicationErrorClass(err error) string {
	var databaseError *pgconn.PgError
	switch {
	case errors.Is(err, context.DeadlineExceeded):
		return "deadline"
	case errors.Is(err, context.Canceled):
		return "canceled"
	case errors.As(err, &databaseError):
		return "database"
	default:
		return "unavailable"
	}
}

func (r *nativeRankingRuntime) publishRound() {
	for i := 0; i < 6; i++ {
		result, err := r.publication.CommitStreamOnceWithStatus(r.ctx, r.stream, r.binding.MaxAttempts)
		if err != nil {
			class := publicationErrorClass(err)
			if result.ReachedBound || result.AtBound {
				r.publicationRecoveryCategory = result.Category
				r.publicationRecoveryClass = class
				if result.ReachedBound {
					r.logger.Error("ranking publication attempt bound reached", slog.String("category", result.Category), slog.String("errorClass", class))
				}
			} else {
				r.logger.Error("ranking publication failed", slog.String("code", "RANKING_PUBLICATION_UNAVAILABLE"), slog.String("category", result.Category), slog.String("errorClass", class))
			}
			break
		}
		if result.Published && result.AtBound {
			r.publicationRecoveryCategory = result.Category
			r.publicationRecoveryPending = true
		}
		if !result.Published {
			break
		}
	}
	if r.publicationRecoveryPending {
		health, err := r.publication.PublicationHealth(r.ctx, time.Now().UTC(), r.binding.MaxAttempts)
		if err == nil && health.Exhausted == 0 {
			class := r.publicationRecoveryClass
			if class == "" {
				class = "none"
			}
			r.logger.Info("ranking publication recovered", slog.String("category", r.publicationRecoveryCategory), slog.String("errorClass", class))
			r.publicationRecoveryPending = false
			r.publicationRecoveryClass = ""
		}
	}
}

func signalRefresh(wake chan struct{}) {
	select {
	case wake <- struct{}{}:
	default:
	}
}
func (r *nativeRankingRuntime) runPublication() {
	ticker := time.NewTicker(time.Second)
	defer ticker.Stop()
	r.publishRound()
	tick := 0
	for {
		select {
		case <-r.ctx.Done():
			return
		case <-r.published:
			r.publishRound()
		case <-ticker.C:
			tick++
			if tick%60 == 0 {
				r.prune()
			}
			r.publishRound()
			for _, category := range append(ranker.HeavyCategoryNames(), "new") {
				_ = r.cache.Rebuild(r.ctx, r.publication.SnapshotStore, category)
			}
		}
	}
}

func (r *nativeRankingRuntime) prune() {
	if _, err := r.publication.Prune(r.ctx, time.Now().UTC(), 100); err != nil {
		r.logger.Error("ranking prune failed", slog.String("code", "RANKING_PRUNE_UNAVAILABLE"), slog.Any("error", err))
	}
}

func (r *nativeRankingRuntime) reportRefresh(newOnly bool, err error) {
	if r == nil || r.logger == nil {
		return
	}
	kind := "all"
	if newOnly {
		kind = "new"
	}
	r.refreshMu.Lock()
	defer r.refreshMu.Unlock()
	if err == nil {
		if r.refreshStep != nil {
			if _, wasRefused := r.refreshStep[kind]; wasRefused {
				delete(r.refreshStep, kind)
				r.logger.Info("ranking refresh recovered", slog.String("run", kind), slog.String("step", "success"), slog.String("class", "ok"))
			}
		}
		return
	}
	step, class, ok := ranker.RefreshRefusalDetails(err)
	if !ok {
		step = "unknown"
		class = "error"
		if errors.Is(err, ranker.ErrUnavailable) {
			class = "unavailable"
		}
	}
	if r.refreshStep == nil {
		r.refreshStep = make(map[string]string)
	}
	previous, exists := r.refreshStep[kind]
	if step == "source" {
		// The source refusal repeats every tick while the source is not
		// current; it is logged, with the reading, once per minute.
		now := time.Now()
		if r.now != nil {
			now = r.now()
		}
		if exists && previous == step && now.Sub(r.refusalLogged[kind]) < sourceRefusalLogInterval {
			return
		}
		r.refreshStep[kind] = step
		if r.refusalLogged == nil {
			r.refusalLogged = make(map[string]time.Time)
		}
		r.refusalLogged[kind] = now
		attrs := []any{slog.String("run", kind), slog.String("step", step), slog.String("class", class)}
		var notCurrent *store.SourceNotCurrent
		if errors.As(err, &notCurrent) {
			attrs = append(attrs, canonicalSourceAttrs(notCurrent.Reading)...)
		}
		r.logger.Error("ranking refresh refused", attrs...)
		return
	}
	if exists && previous == step {
		return
	}
	r.refreshStep[kind] = step
	r.logger.Error("ranking refresh refused", slog.String("run", kind), slog.String("step", step), slog.String("class", class))
}

const (
	// sourceRefusalLogInterval spaces the repeated source refusal logs.
	sourceRefusalLogInterval = time.Minute
	// canonicalSourceHeartbeatInterval spaces the source heartbeat logs.
	canonicalSourceHeartbeatInterval = 5 * time.Minute
)

// canonicalSourceMonitor keeps the last reading of the shared current-source
// definition for the gauges, the heartbeat and readiness.
type canonicalSourceMonitor struct {
	querier   canonicalsource.Querier
	stream    string
	cfg       canonicalsource.Config
	logger    *slog.Logger
	now       func() time.Time
	mu        sync.Mutex
	reading   canonicalsource.Freshness
	heartbeat time.Time
}

func newCanonicalSourceMonitor(querier canonicalsource.Querier, stream string, cfg canonicalsource.Config, logger *slog.Logger, now func() time.Time) *canonicalSourceMonitor {
	if logger == nil {
		logger = slog.Default()
	}
	if now == nil {
		now = time.Now
	}
	return &canonicalSourceMonitor{querier: querier, stream: stream, cfg: cfg, logger: logger, now: now, reading: canonicalsource.Freshness{State: canonicalsource.StateUnavailable}}
}

func canonicalSourceAttrs(f canonicalsource.Freshness) []any {
	return []any{slog.Int64("typedHeight", f.TypedHeight), slog.Int64("headHeight", f.HeadHeight), slog.Int64("lagBlocks", f.LagBlocks), slog.Bool("leaseAlive", f.LeaseAlive), slog.String("state", string(f.State))}
}

// observe records a reading and logs the info heartbeat at most once per
// heartbeat interval.
func (m *canonicalSourceMonitor) observe(f canonicalsource.Freshness) {
	if m == nil {
		return
	}
	m.mu.Lock()
	m.reading = f
	now := m.now()
	beat := m.heartbeat.IsZero() || now.Sub(m.heartbeat) >= canonicalSourceHeartbeatInterval
	if beat {
		m.heartbeat = now
	}
	m.mu.Unlock()
	if beat {
		m.logger.Info("canonical source heartbeat", append([]any{slog.String("stream", m.stream)}, canonicalSourceAttrs(f)...)...)
	}
}

// canonicalSourceCheck names the readiness advisory of the canonical source.
const canonicalSourceCheck = "canonical_source"

// registerSourceAdvisory registers the canonical source as a readiness
// advisory: a source that is behind or unavailable is reported without
// failing readiness, while the publication keeps the last good snapshot.
func registerSourceAdvisory(advisories map[string]sharedhttp.Check, monitor *canonicalSourceMonitor) {
	advisories[canonicalSourceCheck] = monitor.ready
}

// ready reads the source and fails, naming the lag, unless it is current. A
// source that is behind is marked as such with its lag for the advisory.
func (m *canonicalSourceMonitor) ready(ctx context.Context) error {
	if m == nil {
		return ranker.ErrUnavailable
	}
	f, err := canonicalsource.Read(ctx, m.querier, m.stream, m.cfg)
	m.observe(f)
	if err != nil {
		return fmt.Errorf("canonical source state=%s: %w", f.State, err)
	}
	if f.State != canonicalsource.StateCurrent {
		err = fmt.Errorf("canonical source not current: typedHeight=%d headHeight=%d lagBlocks=%d leaseAlive=%t state=%s", f.TypedHeight, f.HeadHeight, f.LagBlocks, f.LeaseAlive, f.State)
		if f.State == canonicalsource.StateBehind {
			return sharedhttp.AdvisoryBehind(f.LagBlocks, err)
		}
		return err
	}
	return nil
}

// writePrometheus writes the three source gauges from the last reading.
func (m *canonicalSourceMonitor) writePrometheus(w io.Writer) {
	if m == nil {
		return
	}
	m.mu.Lock()
	f := m.reading
	m.mu.Unlock()
	labels := fmt.Sprintf("service=%q,stream=%q", "rankingd", m.stream)
	_, _ = fmt.Fprintf(w, "# TYPE canonical_source_typed_height gauge\ncanonical_source_typed_height{%s} %d\n", labels, f.TypedHeight)
	_, _ = fmt.Fprintf(w, "# TYPE canonical_source_head_distance_blocks gauge\ncanonical_source_head_distance_blocks{%s} %d\n", labels, f.LagBlocks)
	_, _ = fmt.Fprint(w, "# TYPE canonical_source_state gauge\n")
	for _, state := range []canonicalsource.State{canonicalsource.StateCurrent, canonicalsource.StateBehind, canonicalsource.StateUnavailable} {
		value := 0
		if f.State == state {
			value = 1
		}
		_, _ = fmt.Fprintf(w, "canonical_source_state{%s,state=%q} %d\n", labels, string(state), value)
	}
}

// newRankingMetricsHandler serves request telemetry when configured, the
// open-fill gauges and the source gauges.
func newRankingMetricsHandler(metrics *telemetry.Metrics, fills *openFillMetrics, source *canonicalSourceMonitor) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet {
			w.WriteHeader(http.StatusMethodNotAllowed)
			return
		}
		w.Header().Set("Content-Type", "text/plain; version=0.0.4; charset=utf-8")
		if metrics != nil {
			_ = metrics.WritePrometheus(w)
		}
		if fills != nil {
			_, _ = fmt.Fprintf(w, "# TYPE ranking_open_fill_pools gauge\nranking_open_fill_pools{run=%q} %d\nranking_open_fill_pools{run=%q} %d\n", "all", fills.all.Load(), "new", fills.new.Load())
		}
		source.writePrometheus(w)
	})
}

func (r *nativeRankingRuntime) close() {
	if r.stop != nil {
		r.stop()
	}
	r.workers.Wait()
	if r.client != nil {
		r.client.CloseIdleConnections()
	}
	if r.evidenceClient != nil {
		r.evidenceClient.CloseIdleConnections()
	}
}

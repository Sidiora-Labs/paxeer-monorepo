// Package app wires the core/trading-charts service together (config, migrations,
// pgxpool, Redis, candle builder, swap consumer, gap-fill timer, UDF + webhook +
// WS HTTP, graceful shutdown) and owns its lifecycle.
package app

import (
	"context"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/core/trading-charts/internal/chainread"
	"github.com/Sidiora-Technologies/KindleLaunch/core/trading-charts/internal/config"
	"github.com/Sidiora-Technologies/KindleLaunch/core/trading-charts/internal/consumer"
	"github.com/Sidiora-Technologies/KindleLaunch/core/trading-charts/internal/consumerhealth"
	"github.com/Sidiora-Technologies/KindleLaunch/core/trading-charts/internal/engine"
	"github.com/Sidiora-Technologies/KindleLaunch/core/trading-charts/internal/httpapi"
	"github.com/Sidiora-Technologies/KindleLaunch/core/trading-charts/internal/migrate"
	"github.com/Sidiora-Technologies/KindleLaunch/core/trading-charts/internal/store"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/accounting"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/canonicalsource"
	sharedchain "github.com/Sidiora-Technologies/KindleLaunch/shared/chain"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/chain/profile"
	shareddb "github.com/Sidiora-Technologies/KindleLaunch/shared/db"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/delivery"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/delivery/natsdriver"
	sharedhttp "github.com/Sidiora-Technologies/KindleLaunch/shared/http"
	sharedlog "github.com/Sidiora-Technologies/KindleLaunch/shared/log"
	sharedprocess "github.com/Sidiora-Technologies/KindleLaunch/shared/process"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/queue"
	sharedredis "github.com/Sidiora-Technologies/KindleLaunch/shared/redis"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/storage"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/telemetry"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/ethclient"
	gethrpc "github.com/ethereum/go-ethereum/rpc"
	"github.com/go-chi/chi/v5"
	chimiddleware "github.com/go-chi/chi/v5/middleware"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/nats-io/nats.go"
	goredis "github.com/redis/go-redis/v9"
)

// App is a fully-wired, ready-to-run trading-charts service.
type App struct {
	metadataStop     context.CancelFunc
	metadataDone     chan struct{}
	accounting       *consumer.AccountingConsumer
	transport        *natsdriver.Consumer
	chartPublisher   *natsdriver.Publisher
	chartOutbox      chartOutboxConfig
	chartRelayWake   chan struct{}
	chartRelayStop   context.CancelFunc
	chartRelayDone   chan struct{}
	completenessStop context.CancelFunc
	completenessDone chan struct{}
	sourceGate       *consumer.SourceGate
	nats             *nats.Conn
	rpc              *ethclient.Client
	rpcFallback      *ethclient.Client
	devRPC           *gethrpc.Client
	verifiedRPC      *sharedchain.Client
	exact            *store.ExactStore
	features         config.ChartRuntimeFeatures
	secretStop       context.CancelFunc
	tracker          *sharedprocess.Tracker
	Router           http.Handler
	Builder          *engine.Builder
	Consumer         *consumer.SwapConsumer

	pool  *pgxpool.Pool
	redis *goredis.Client
}

// New runs migrations and builds every component.
func New(ctx context.Context, cfg config.Config, logger *slog.Logger) (*App, error) {
	sharedlog.RegisterNodeURLs(cfg.RPCURL, cfg.RPCURLFallback)
	accountingHealth, err := newConsumerReadiness(cfg, "accounting_consumer", logger, time.Now)
	if err != nil {
		return nil, err
	}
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
	if cfg.NodeEnv == nodeEnvironmentProduction {
		var e error
		metrics, e = telemetry.New("chartsd", cfg.RuntimeMetricsEnvironment, cfg.RuntimeZone)
		if e != nil {
			return nil, e
		}
	}
	secretChecks := map[string]sharedhttp.Check{}
	if secretCheck != nil {
		secretChecks["secrets"] = secretCheck
	}

	if cfg.NodeEnv != nodeEnvironmentProduction {
		if err := migrate.Up(ctx, cfg.DatabaseURL); err != nil {
			return nil, err
		}
	}

	pool, err := cfg.OpenRuntimePool(ctx, "chartsd", shareddb.PoolOptions{
		MaxConns:         30,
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

	defer func() {
		if !secretOwned {
			shareddb.ClosePool(pool)
			_ = rdb.Close()
		}
	}()
	st := store.New(pool)
	builder := engine.New(pool, rdb, st, logger)

	swapConsumer, err := consumer.New(builder, cfg.RedisURL, logger)
	if err != nil {
		shareddb.ClosePool(pool)
		_ = rdb.Close()
		return nil, err
	}

	defer func() {
		if !secretOwned {
			_ = swapConsumer.Close()
		}
	}()
	var verifiedRPC *sharedchain.Client
	var exactStore *store.ExactStore
	var features config.ChartRuntimeFeatures
	var archive *store.ArchiveReader
	var accountingConsumer *consumer.AccountingConsumer
	var chartPublisher *natsdriver.Publisher
	var chartOutbox chartOutboxConfig
	chartRelayWake := make(chan struct{}, 1)
	var transport *natsdriver.Consumer
	var nc *nats.Conn
	var metadata *httpapi.CanonicalPoolMetadataSource
	var rpc *ethclient.Client
	var rpcFallback *ethclient.Client
	var devRPC *gethrpc.Client
	var sourceGate *consumer.SourceGate
	if cfg.NodeEnv == nodeEnvironmentProduction {
		var d chartRuntimeDocument
		if err = config.ReadBoundDocument(cfg.DeliveryConfigFile, cfg.DeliveryConfigSHA256, &d); err != nil {
			return nil, err
		}
		if d.Schema != "candles" || d.SourceStream == "" || d.Owner == "" || d.ConsumerID == "" || d.Generation == "" || d.ProjectionVersion == "" {
			return nil, errors.New("charts: incomplete runtime configuration")
		}
		if err = d.ChartOutbox.validate(d.Policy); err != nil {
			return nil, err
		}
		chartOutbox = d.ChartOutbox
		features, err = cfg.RuntimeFeatures()
		if err != nil {
			return nil, err
		}
		verifiedRPC, err = sharedchain.NewVerifiedClient(ctx, cfg.RPCURL, cfg.RPCURLFallback, sharedchain.VerifiedConfig{Profile: profile.Paxeer(features.EndpointSetVersion, features.DeploymentVersion), AnchorHeight: features.AnchorHeight, AnchorHash: common.HexToHash(features.AnchorHash)})
		if err != nil {
			return nil, err
		}
		defer func() {
			if !secretOwned {
				verifiedRPC.Close()
			}
		}()
		rpc, err = ethclient.DialContext(ctx, cfg.RPCURL)
		if err != nil {
			return nil, err
		}
		defer func() {
			if !secretOwned {
				rpc.Close()
			}
		}()
		if cfg.RPCURLFallback != "" {
			rpcFallback, err = ethclient.DialContext(ctx, cfg.RPCURLFallback)
			if err != nil {
				return nil, err
			}
			defer func() {
				if !secretOwned {
					rpcFallback.Close()
				}
			}()
		}
		guard, e := queue.NewEpochGuard("recovery", d.Epoch, d.Region)
		if e != nil {
			return nil, e
		}
		durable, e := delivery.NewStoreWithEpochGuard(pool, d.Schema, d.Policy, guard.Assert)
		if e != nil {
			return nil, e
		}
		partitions, e := delivery.NewPartitionStore(pool, d.Schema)
		if e != nil {
			return nil, e
		}
		exact, e := store.NewExact(pool, d.Schema)
		if e != nil {
			return nil, e
		}
		exactStore = exact
		if features.Archive != nil {
			if len(cfg.OperatorToken) < 32 {
				return nil, errors.New("charts: archive operator token required")
			}
			objects, archiveErr := storage.New(ctx, storage.Config{Endpoint: features.Archive.Endpoint, Region: features.Archive.Region, Bucket: features.Archive.Bucket, AccessKeyID: cfg.ArchiveAccessKeyID, SecretAccessKey: cfg.ArchiveSecretAccessKey})
			if archiveErr != nil {
				return nil, archiveErr
			}
			archive = &store.ArchiveReader{Objects: objects, Bucket: features.Archive.Bucket, Exact: exact, BlockTime: func(c context.Context, height int64, expected string) (int64, error) {
				return archiveBlockTime(c, rpc, height, expected)
			}}
		}
		accountingConsumer, e = consumer.NewSourceVerifiedAccountingConsumer(consumer.SourceVerifiedAccountingConfig{Pool: pool, Deliveries: durable, Partitions: partitions, Exact: exact, ConsumerID: d.ConsumerID, Generation: d.Generation, ProjectionVersion: d.ProjectionVersion, Owner: d.Owner, SourceStream: d.SourceStream, SourcePartitionSchema: "indexer", RPC: rpc, RPCFallback: rpcFallback, Logger: logger, ProofTimeout: min(5*time.Second, d.Consumer.AckWait/2), MaxReplayBlocks: d.MaxReplayBlocks, MaxReplayFills: d.MaxReplayFills, SeriesV2: true, StreamWriter: &delivery.StreamWriter{Schema: "api_stream"}, AfterCommit: func() {
			select {
			case chartRelayWake <- struct{}{}:
			default:
			}
		}})
		if e != nil {
			return nil, e
		}
		accountingConsumer.RedeliveryDelay, e = redeliveryDelay(os.Getenv("CHART_REDELIVERY_DELAY"), d.Consumer.AckWait)
		if e != nil {
			return nil, e
		}
		sourceConfig, e := sourceGateConfig()
		if e != nil {
			return nil, e
		}
		sourceGate, e = consumer.NewCanonicalSourceGate(pool, d.SourceStream, sourceConfig, logger)
		if e != nil {
			return nil, e
		}
		natsOptions, e := cfg.RuntimeNATSOptions()
		if e != nil {
			return nil, e
		}
		nc, e = nats.Connect(cfg.NATSURL, natsOptions...)
		if e != nil {
			return nil, e
		}
		defer func() {
			if !secretOwned {
				nc.Close()
			}
		}()
		chartPublisher, e = natsdriver.NewPublisher(nc, chartOutbox.Stream)
		if e != nil {
			return nil, e
		}
		secretChecks["verified_rpc"] = func(c context.Context) error {
			return verifyArchiveAnchor(c, rpc, features.AnchorHeight, features.AnchorHash)
		}
		transport, e = natsdriver.NewConsumer(ctx, nc, d.Consumer)
		if e != nil {
			return nil, e
		}
	}
	trustedProxies, err := cfg.TrustedProxies()
	if err != nil {
		return nil, err
	}
	advisories := map[string]sharedhttp.Check{}
	if accountingConsumer != nil {
		accountingConsumer.Progress = accountingHealth
		secretChecks["accounting_consumer"] = accountingHealth.Check
		registerSourceReadiness(advisories, sourceGate)
	}
	router := sharedhttp.NewRouter(sharedhttp.ServerOptions{
		CORSOrigins:    cfg.CORSAllowedOrigins,
		TrustedProxies: trustedProxies,
		Health: sharedhttp.HealthDeps{
			Custom:   secretChecks,
			Advisory: advisories,
			State:    tracker.Ready,
			DB:       func(c context.Context) error { return cfg.CheckRuntimeSchema(c, pool) },
			Redis:    func(c context.Context) error { return rdb.Ping(c).Err() },
		},
	})

	// Register routes (NewRouter returns *chi.Mux, which satisfies chi.Router).
	httpapi.RegisterUDF(router, st)
	// The unversioned store has no bounded history/cursor authority. Retire
	// history explicitly instead of advertising a permanently unavailable read.
	router.Get("/history", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("Link", `</v2/udf/history>; rel="successor-version"`)
		sharedhttp.WriteJSON(w, http.StatusGone, map[string]any{
			"code": "LEGACY_HISTORY_RETIRED", "message": "Use /v2/udf/history with the versioned UDF contract", "retryable": false,
		})
	})
	if cfg.NodeEnv == nodeEnvironmentProduction {
		historyCache, e := httpapi.NewHistoryCache(rdb, httpapi.PostgresHistoryRevision{Pool: pool, Schema: "candles", VerifyPool: true}, features.MaxHistoryOrigins)
		if e != nil {
			return nil, e
		}
		metadata = &httpapi.CanonicalPoolMetadataSource{Pool: pool, Chain: &chainread.Reader{RPC: rpc}, Redis: rdb}
		httpapi.RegisterProductionUDF(router, httpapi.SymbolsHandler{Canonical: metadata, DisplayPrecision: features.DisplayPrecision}, httpapi.ProductionHistoryHandler{Logger: logger, Source: httpapi.CanonicalCandleClient{Endpoint: features.CanonicalAPIOrigin}, Cache: historyCache, Algorithm: features.CanonicalSeriesModel})
		if e = httpapi.RegisterReplayGateway(router, features.ReplayGatewayOrigin); e != nil {
			return nil, e
		}
		registerSeriesRuntime(router, exactStore, archive, cfg.OperatorToken, features.CanonicalSeriesModel)
	}
	if cfg.NodeEnv != nodeEnvironmentProduction {
		// Versioned UDF over the development stores: history from
		// candles.candles, symbols from indexer.pools + the chain RPC.
		// Without RPC_URL symbols answer 503; history needs only Postgres.
		if cfg.RPCURL != "" {
			chain, e := developmentChainClient(ctx, cfg.RPCURL)
			if e != nil {
				return nil, e
			}
			defer func() {
				if !secretOwned {
					chain.Close()
				}
			}()
			devRPC = chain
			swapConsumer.SetDevelopmentSource(consumer.NewDevelopmentSource(pool, chain, builder, logger))
		}
		httpapi.RegisterDevelopmentUDF(router, httpapi.SymbolsHandler{Development: &httpapi.DevelopmentPoolMetadataSource{Pool: pool, Chain: devRPC}}, httpapi.DevelopmentHistoryHandler{Source: httpapi.PostgresHistorySource{Pool: pool}})
		httpapi.RegisterWebhook(router, httpapi.WebhookDeps{
			Builder: builder,
			Logger:  logger,
			Secret:  cfg.WebhookHMACSecret,
		})
	}
	// RegisterWS serves the explicit legacy retirement response before upgrade.
	// Durable delivery is mounted above only through the admitted replay gateway;
	// the raw development builder cannot supply decimal/provenance authority.
	httpapi.RegisterWS(ctx, router, httpapi.WSDeps{})

	if metrics != nil {
		var observed http.Handler = consumerhealth.Metrics(metrics, "chartsd", cfg.RuntimeMetricsEnvironment, cfg.RuntimeZone, accountingHealth)
		if sourceGate != nil {
			observed = sourceGate.Metrics(observed, "chartsd", cfg.RuntimeMetricsEnvironment, cfg.RuntimeZone)
		}
		router.Handle("/metrics", observed)
	}
	if err := tracker.SetReady(); err != nil {
		return nil, err
	}
	secretOwned = true
	app := &App{secretStop: secretStop, tracker: tracker,
		chartPublisher: chartPublisher, chartOutbox: chartOutbox, chartRelayWake: chartRelayWake,
		accounting: accountingConsumer, sourceGate: sourceGate, transport: transport, nats: nc, rpc: rpc, rpcFallback: rpcFallback, devRPC: devRPC, verifiedRPC: verifiedRPC, exact: exactStore, features: features,
		Router:   runtimeHandler(tracker, router, metrics),
		Builder:  builder,
		Consumer: swapConsumer,
		pool:     pool,
		redis:    rdb,
	}
	if metadata != nil {
		metadata.Lifecycle, app.metadataStop = context.WithCancel(ctx)
		app.metadataDone = make(chan struct{})
		go func() {
			defer close(app.metadataDone)
			metadata.Warm(metadata.Lifecycle)
		}()
	}
	return app, nil
}

// sourceReadinessCheck names the readiness advisory that reports the
// canonical source: listed as behind, with the lag, or unavailable unless it
// is current. It never fails readiness: while the source is behind the chart
// loops hold and the reads serve the last good data marked stale.
const sourceReadinessCheck = "source"

// registerSourceReadiness registers the canonical source as an advisory. A
// missing gate stays a missing registration, which fails readiness.
func registerSourceReadiness(advisories map[string]sharedhttp.Check, gate *consumer.SourceGate) {
	if gate == nil {
		advisories[sourceReadinessCheck] = nil
		return
	}
	advisories[sourceReadinessCheck] = func(ctx context.Context) error {
		err := gate.Check(ctx)
		var notCurrent *consumer.SourceNotCurrentError
		if errors.As(err, &notCurrent) && notCurrent.Cause == nil && notCurrent.Freshness.State == canonicalsource.StateBehind {
			return sharedhttp.AdvisoryBehind(notCurrent.Freshness.LagBlocks, err)
		}
		return err
	}
}

// sourceGateConfig reads CANONICAL_MAX_LAG_BLOCKS and CANONICAL_STALL_SECONDS.
func sourceGateConfig() (canonicalsource.Config, error) {
	return canonicalsource.ConfigFromEnv(os.Getenv)
}

func archiveBlockTime(ctx context.Context, rpc *ethclient.Client, height int64, expected string) (int64, error) {
	if height < 0 {
		return 0, errors.New("charts: invalid archive height")
	}
	block, err := (chainread.Reader{RPC: rpc}).Block(ctx, height)
	if err != nil {
		return 0, fmt.Errorf("charts: archive block timestamp unavailable: %w", err)
	}
	if !strings.EqualFold(block.Hash, expected) {
		return 0, errors.New("charts: archive block authority mismatch")
	}
	return block.Time, nil
}

// Check the archive used for symbols directly. Pin would re-read the
// anchor and probe its peer within a single 750 ms endpoint attempt.
func verifyArchiveAnchor(ctx context.Context, client *ethclient.Client, height uint64, expected string) error {
	ctx, cancel := context.WithTimeout(ctx, sharedhttp.ReadinessTimeout)
	defer cancel()
	id, err := client.ChainID(ctx)
	if err != nil {
		return err
	}
	if !id.IsUint64() || id.Uint64() != 125 {
		return errors.New("charts: archive chain mismatch")
	}
	block, err := (chainread.Reader{RPC: client}).Block(ctx, int64(height))
	if err != nil {
		return err
	}
	if !strings.EqualFold(block.Hash, expected) {
		return errors.New("charts: verified RPC anchor changed")
	}
	return nil
}

// Close releases all resources.
func (a *App) Close() {
	if a.metadataStop != nil {
		a.metadataStop()
		<-a.metadataDone
	}
	if a.completenessStop != nil {
		a.completenessStop()
		<-a.completenessDone
	}

	if a.chartRelayStop != nil {
		a.chartRelayStop()
		<-a.chartRelayDone
	}
	if a.transport != nil {
		a.transport.Close()
	}
	if a.nats != nil {
		a.nats.Close()
	}
	if a.verifiedRPC != nil {
		a.verifiedRPC.Close()
	}
	if a.rpc != nil {
		a.rpc.Close()
	}
	if a.rpcFallback != nil {
		a.rpcFallback.Close()
	}
	if a.devRPC != nil {
		a.devRPC.Close()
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
	if a.Consumer != nil {
		_ = a.Consumer.Close()
	}
}

func runRollups(ctx context.Context, ticks <-chan time.Time, logger *slog.Logger, pass func(context.Context) (int, error)) error {
	const maxConsecutiveTimeouts = 3
	var consecutive, total int
	for {
		select {
		case <-ctx.Done():
			return nil
		case <-ticks:
		}
		bounded, stop := context.WithTimeout(ctx, 10*time.Second)
		completed, err := pass(bounded)
		stop()
		if ctx.Err() != nil {
			return nil
		}
		if err == nil {
			consecutive = 0
			continue
		}
		var pg *pgconn.PgError
		if !errors.Is(err, context.DeadlineExceeded) && !(errors.As(err, &pg) && (pg.Code == "57014" || pg.Code == "55P03")) {
			return err
		}
		// Each rollup commits independently. Only count deadlines with no progress.
		if completed > 0 {
			consecutive = 0
		} else {
			consecutive++
		}
		total++
		logger.Warn("chart rollup timed out", slog.Any("err", err), slog.Int("completed", completed), slog.Int("consecutive", consecutive), slog.Int("total", total))
		if consecutive >= maxConsecutiveTimeouts {
			return err
		}
	}
}

// Run loads config, builds the App, serves HTTP, starts the swap consumer and
// gap-fill timer, and blocks until a shutdown signal arrives.
func Run(parent context.Context) error {
	cfg, err := config.Load()
	if err != nil {
		return err
	}
	sharedlog.RegisterNodeURLs(cfg.RPCURL, cfg.RPCURLFallback)
	logger := sharedlog.New("candles", cfg.LogLevel)
	slog.SetDefault(logger)
	logger.Info("starting candles service")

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
	internalFailure := make(chan struct{}, 1)
	failRuntime := func() {
		app.tracker.BeginDrain()
		select {
		case internalFailure <- struct{}{}:
		default:
		}
		cancel()
	}
	if app.chartPublisher != nil {
		if err = app.startChartOutbox(ctx, logger); err != nil {
			return err
		}
	}

	// Start Redis pub/sub swap consumer.
	if app.accounting != nil {
		release, e := app.tracker.Acquire()
		if e != nil {
			return e
		}
		completenessCtx, stop := context.WithCancel(ctx)
		app.completenessStop = stop
		app.completenessDone = make(chan struct{})
		go func() {
			defer close(app.completenessDone)
			defer release()
			if e := app.accounting.RunCompleteness(completenessCtx, logger, app.sourceGate); e != nil && !errors.Is(e, context.Canceled) {
				logger.Error("chart completeness loop failed", slog.Any("err", e))
				failRuntime()
			}
		}()
		go func() {
			release, e := app.tracker.Acquire()
			if e != nil {
				return
			}
			defer release()
			runAccountingConsumer(ctx, func(ctx context.Context) error {
				return app.accounting.Run(engine.WithSeriesModel(ctx, app.features.CanonicalSeriesModel), app.transport)
			}, failRuntime, logger, app.accountingWait, accountingSystemClock())
		}()
	} else if err := app.Consumer.Start(ctx); err != nil {
		return fmt.Errorf("app: start consumer: %w", err)
	}

	if app.exact != nil {
		go func() {
			release, e := app.tracker.Acquire()
			if e != nil {
				return
			}
			defer release()
			ticker := time.NewTicker(time.Duration(app.features.RollupIntervalMillis) * time.Millisecond)
			defer ticker.Stop()
			if err := runRollups(ctx, ticker.C, logger, func(ctx context.Context) (int, error) {
				return engine.RecomputeRollups(ctx, app.exact, app.features.RollupBatch)
			}); err != nil {
				logger.Error("chart rollup failed", slog.Any("err", err))
				failRuntime()
			}
		}()
	}
	// Candles are trade-only: the builder opens each new candle at the prior
	// close via the candle cursor, so empty (zero-trade) buckets produce no
	// candle at all. No gap-fill scheduling (Bug 6b).

	srv := &http.Server{
		Addr:              fmt.Sprintf("%s:%d", cfg.BindAddress, cfg.Port),
		Handler:           app.Router,
		BaseContext:       func(net.Listener) context.Context { return ctx },
		ConnState:         app.tracker.ConnState,
		ReadHeaderTimeout: 10 * time.Second,
	}
	serveErr := make(chan error, 1)
	go func() {
		logger.Info("http server listening", slog.Int("port", cfg.Port))
		if err := startup.Serve(srv); err != nil && !errors.Is(err, http.ErrServerClosed) {
			serveErr <- err
			cancel()
		}
	}()

	lifecycleDone := make(chan error, 1)
	go func() {
		lifecycleDone <- sharedprocess.Run(ctx, sharedprocess.Options{Tracker: app.tracker,
			Logger:     logger,
			OnShutdown: func(sctx context.Context) error { cancel(); return srv.Shutdown(sctx) },
		})
	}()
	var shutErr error
	select {
	case shutErr = <-lifecycleDone:
	case <-internalFailure:
		// An internal provider failure drains current work without a signal
		// propagation delay, so the service can release its listener promptly.
		shutdownCtx, stop := context.WithTimeout(context.Background(), sharedprocess.DefaultTimeout)
		shutErr = errors.Join(ErrInternalFailure, srv.Shutdown(shutdownCtx), app.tracker.Drain(shutdownCtx))
		stop()
	}

	cancel()

	select {
	case <-internalFailure:
		shutErr = errors.Join(ErrInternalFailure, shutErr)
	default:
	}

	select {
	case err := <-serveErr:
		if errors.Is(shutErr, ErrInternalFailure) {
			return errors.Join(err, shutErr)
		}
		return err
	default:
		return shutErr
	}
}

func runtimeHandler(tracker *sharedprocess.Tracker, next http.Handler, metrics *telemetry.Metrics) http.Handler {
	observed := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if metrics == nil || r.Method != http.MethodGet || r.URL.Path == "/metrics" {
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
		if r.URL.Path == "/health" || r.URL.Path == "/health/live" || r.URL.Path == "/health/ready" || r.URL.Path == "/metrics" {
			next.ServeHTTP(w, r)
			return
		}
		tracked.ServeHTTP(w, r)
	})
}

type chartRuntimeDocument struct {
	Schema            string                    `json:"schema"`
	SourceStream      string                    `json:"sourceStream"`
	ConsumerID        string                    `json:"consumerId"`
	Generation        string                    `json:"generation"`
	Owner             string                    `json:"owner"`
	ProjectionVersion string                    `json:"projectionVersion"`
	Epoch             int64                     `json:"epoch"`
	Region            string                    `json:"region"`
	MaxReplayBlocks   int                       `json:"maxReplayBlocks"`
	MaxReplayFills    int                       `json:"maxReplayFills"`
	Policy            delivery.Policy           `json:"policy"`
	Consumer          natsdriver.ConsumerConfig `json:"consumer"`
	ChartOutbox       chartOutboxConfig         `json:"chartOutbox"`
}

type chartOutboxConfig struct {
	Stream         string `json:"stream"`
	Subject        string `json:"subject"`
	Batch          int    `json:"batch"`
	IntervalMillis int    `json:"intervalMillis"`
}

func (c chartOutboxConfig) validate(policy delivery.Policy) error {
	if !policy.Subjects[c.Subject] {
		return errors.New("charts: chart outbox subject is not admitted")
	}
	if !policy.Subjects[accounting.MarketSubject] {
		return errors.New("charts: invalid store configuration: policy.Subjects must enable " + accounting.MarketSubject)
	}
	if !policy.EventTypes[accounting.MarketSubject] {
		return errors.New("charts: invalid store configuration: policy.EventTypes must enable " + accounting.MarketSubject)
	}
	return c.validateBounds()
}

func (c chartOutboxConfig) validateBounds() error {
	if !regexp.MustCompile(`^[A-Za-z0-9_-]{1,128}$`).MatchString(c.Stream) || c.Subject != "candle.updated.v2" || c.Batch < 1 || c.Batch > 64 || c.IntervalMillis < 10 || c.IntervalMillis > 10000 {
		return errors.New("charts: admitted bounded chart outbox configuration required")
	}
	return nil
}

func (a *App) startChartOutbox(parent context.Context, logger *slog.Logger) error {
	if a.exact == nil || a.chartPublisher == nil || a.tracker == nil || logger == nil || a.chartRelayDone != nil {
		return errors.New("charts: chart outbox lifecycle unavailable")
	}
	if err := a.chartOutbox.validateBounds(); err != nil {
		return err
	}
	release, err := a.tracker.Acquire()
	if err != nil {
		return err
	}
	ctx, cancel := context.WithCancel(parent)
	a.chartRelayStop = cancel
	a.chartRelayDone = make(chan struct{})
	go func() {
		defer close(a.chartRelayDone)
		defer release()
		interval := time.Duration(a.chartOutbox.IntervalMillis) * time.Millisecond
		retry := interval
		for ctx.Err() == nil {
			bounded, stop := context.WithTimeout(ctx, 10*time.Second)
			published, publishErr := a.exact.PublishPendingBatch(bounded, a.chartPublisher, a.chartOutbox.Subject, a.chartOutbox.Batch)
			stop()
			if ctx.Err() != nil {
				return
			}
			if publishErr == nil && published {
				continue
			}
			delay := interval
			if publishErr != nil {
				logger.Error("chart outbox publication failed", slog.Any("err", publishErr))
				delay = retry
				retry = min(2*retry, 5*time.Second)
			} else {
				retry = interval
			}
			timer := time.NewTimer(delay)
			if publishErr != nil {
				select {
				case <-ctx.Done():
					timer.Stop()
					return
				case <-timer.C:
				}
				continue
			}
			select {
			case <-ctx.Done():
				timer.Stop()
				return
			case <-a.chartRelayWake:
				timer.Stop()
			case <-timer.C:
			}
		}
	}()
	return nil
}

func registerSeriesRuntime(router chi.Router, exact *store.ExactStore, archive *store.ArchiveReader, operatorToken string, models ...string) {
	model := engine.LegacySeriesAlgorithm
	if len(models) > 0 {
		model = models[0]
	}
	addressPattern := regexp.MustCompile(`^0x[0-9a-f]{40}$`)
	router.Get("/v2/series/{pool}/candles", func(w http.ResponseWriter, r *http.Request) {
		if len(r.URL.RawQuery) > 16384 {
			http.Error(w, "series query too large", http.StatusUnprocessableEntity)
			return
		}
		pool := strings.ToLower(chi.URLParam(r, "pool"))
		query, err := url.ParseQuery(r.URL.RawQuery)
		if err != nil {
			http.Error(w, "invalid query", http.StatusUnprocessableEntity)
			return
		}
		for key, values := range query {
			if len(values) != 1 || (key != "interval" && key != "from" && key != "to" && key != "dense") {
				http.Error(w, "invalid series query", http.StatusUnprocessableEntity)
				return
			}
		}
		from, e1 := strconv.ParseInt(query.Get("from"), 10, 64)
		to, e2 := strconv.ParseInt(query.Get("to"), 10, 64)
		interval := query.Get("interval")
		duration, e3 := engine.IntervalSeconds(interval)
		dense := query.Get("dense") == "true"
		if !addressPattern.MatchString(pool) || e1 != nil || e2 != nil || e3 != nil || from < 0 || to <= from || (to-from-1)/duration+1 > 10000 || (query.Has("dense") && query.Get("dense") != "true" && query.Get("dense") != "false") {
			http.Error(w, "invalid series scope", http.StatusUnprocessableEntity)
			return
		}
		bounded, cancel := context.WithTimeout(r.Context(), 2*time.Second)
		defer cancel()
		bars, e := engine.ReadSeries(bounded, exact, pool, interval, from, to, dense)
		if e != nil && !errors.Is(e, engine.ErrNoData) {
			slog.ErrorContext(bounded, "canonical chart series read failed", "err", e)
			http.Error(w, "canonical series unavailable", http.StatusServiceUnavailable)
			return
		}
		w.Header().Set("Cache-Control", "private, no-cache")
		sharedhttp.WriteJSON(w, 200, map[string]any{"schemaVersion": 2, "algorithmVersion": model, "items": bars, "noData": len(bars) == 0})
	})
	router.Post("/internal/v2/charts/retention:apply", func(w http.ResponseWriter, r *http.Request) {
		if archive == nil || operatorToken == "" {
			http.Error(w, "archive authority unavailable", http.StatusServiceUnavailable)
			return
		}
		authorization := r.Header.Get("Authorization")
		if !strings.HasPrefix(authorization, "Bearer ") || subtle.ConstantTimeCompare([]byte(strings.TrimPrefix(authorization, "Bearer ")), []byte(operatorToken)) != 1 {
			http.Error(w, "unauthorized", http.StatusUnauthorized)
			return
		}
		var request struct {
			Pool     string `json:"pool"`
			Interval string `json:"interval"`
			From     int64  `json:"from"`
			To       int64  `json:"to"`
		}
		decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096))
		decoder.DisallowUnknownFields()
		if decoder.Decode(&request) != nil || decoder.Decode(new(any)) != io.EOF || !addressPattern.MatchString(request.Pool) {
			http.Error(w, "invalid retention range", http.StatusUnprocessableEntity)
			return
		}
		bounded, cancel := context.WithTimeout(r.Context(), 15*time.Second)
		defer cancel()
		deleted, err := exact.DeleteRetainedRange(bounded, request.Pool, request.Interval, request.From, request.To)
		if err != nil {
			slog.ErrorContext(bounded, "chart retention rejected", "err", err)
			http.Error(w, "retention authority rejected range", http.StatusConflict)
			return
		}
		sharedhttp.WriteJSON(w, 200, map[string]any{"deletedRows": deleted})
	})
	jobs := make(chan struct{}, 1)
	router.Post("/internal/v2/charts/archive:rebuild", func(w http.ResponseWriter, r *http.Request) {
		if archive == nil || operatorToken == "" {
			http.Error(w, "archive authority unavailable", http.StatusServiceUnavailable)
			return
		}
		authorization := r.Header.Get("Authorization")
		if !strings.HasPrefix(authorization, "Bearer ") {
			http.Error(w, "unauthorized", http.StatusUnauthorized)
			return
		}
		supplied := strings.TrimPrefix(authorization, "Bearer ")
		if subtle.ConstantTimeCompare([]byte(supplied), []byte(operatorToken)) != 1 {
			http.Error(w, "unauthorized", http.StatusUnauthorized)
			return
		}
		select {
		case jobs <- struct{}{}:
			defer func() { <-jobs }()
		default:
			http.Error(w, "archive rebuild busy", http.StatusTooManyRequests)
			return
		}
		var request struct {
			RunID     string                  `json:"runId"`
			Pool      string                  `json:"pool"`
			From      int64                   `json:"from"`
			To        int64                   `json:"to"`
			Manifests []store.ArchiveManifest `json:"manifests"`
		}
		decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1024*1024))
		decoder.DisallowUnknownFields()
		if decoder.Decode(&request) != nil || decoder.Decode(new(any)) != io.EOF || !addressPattern.MatchString(request.Pool) || !regexp.MustCompile(`^[a-zA-Z0-9_-]{1,128}$`).MatchString(request.RunID) {
			http.Error(w, "invalid archive rebuild", http.StatusUnprocessableEntity)
			return
		}
		bounded, cancel := context.WithTimeout(r.Context(), 4*time.Minute)
		defer cancel()
		report, err := engine.ReconstructArchive(engine.WithSeriesModel(bounded, model), exact, *archive, request.RunID, request.Pool, request.From, request.To, request.Manifests)
		if err != nil {
			slog.ErrorContext(bounded, "chart archive reconstruction failed", "err", err)
			http.Error(w, "archive reconstruction failed", http.StatusServiceUnavailable)
			return
		}
		sharedhttp.WriteJSON(w, 200, report)
	})
}

// developmentChainClient dials the chain RPC for the development symbols
// resolver with bounded HTTP timeouts and no redirects.
func developmentChainClient(ctx context.Context, rawURL string) (*gethrpc.Client, error) {
	u, err := url.Parse(rawURL)
	if err != nil || u.Host == "" || u.User != nil || u.Fragment != "" || (u.Scheme != "https" && u.Scheme != "http") {
		return nil, errors.New("charts: development chain RPC URL invalid")
	}
	client := &http.Client{Timeout: 3 * time.Second, Transport: &http.Transport{ResponseHeaderTimeout: 3 * time.Second, MaxIdleConnsPerHost: 8}, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	return gethrpc.DialOptions(ctx, rawURL, gethrpc.WithHTTPClient(client))
}

// Package app wires the media/metadata service together (config, migrations,
// pgxpool, redis, R2 object store, HTTP router, health, graceful shutdown) and
// owns its lifecycle. Keeping the wiring here (rather than in main) makes the
// whole service testable end-to-end against external test servers + MinIO.
package app

import (
	"bytes"
	"context"
	"crypto/ed25519"
	"crypto/sha256"
	"crypto/tls"
	"crypto/x509"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	"image/png"
	"io"
	"log/slog"
	"math/big"
	"net"
	"net/http"
	"net/netip"
	"os"
	"reflect"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	raster "github.com/Sidiora-Technologies/KindleLaunch/media/metadata/internal/image"
	sharedauth "github.com/Sidiora-Technologies/KindleLaunch/shared/auth"
	sharedsecrets "github.com/Sidiora-Technologies/KindleLaunch/shared/secrets"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/telemetry"
	"github.com/aws/aws-sdk-go-v2/aws"
	awsconfig "github.com/aws/aws-sdk-go-v2/config"
	"github.com/aws/aws-sdk-go-v2/credentials"
	"github.com/aws/aws-sdk-go-v2/service/s3"
	"github.com/aws/smithy-go"
	"github.com/ethereum/go-ethereum/ethclient"
	gethrpc "github.com/ethereum/go-ethereum/rpc"
	chimiddleware "github.com/go-chi/chi/v5/middleware"
	"github.com/jackc/pgx/v5"

	"github.com/caarlos0/env/v11"
	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	goredis "github.com/redis/go-redis/v9"

	shareddb "github.com/Sidiora-Technologies/KindleLaunch/shared/db"
	sharedhttp "github.com/Sidiora-Technologies/KindleLaunch/shared/http"
	sharedlog "github.com/Sidiora-Technologies/KindleLaunch/shared/log"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/process"
	sharedredis "github.com/Sidiora-Technologies/KindleLaunch/shared/redis"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/storage"

	"github.com/Sidiora-Technologies/KindleLaunch/media/metadata/internal/config"
	"github.com/Sidiora-Technologies/KindleLaunch/media/metadata/internal/db/sqlcdb"
	"github.com/Sidiora-Technologies/KindleLaunch/media/metadata/internal/metadata"
	"github.com/Sidiora-Technologies/KindleLaunch/media/metadata/internal/migrate"
)

// rateLimitMax / rateLimitWindow mirror the TS registerRateLimit(app, {max:100,
// windowSeconds:60}) configuration.
const (
	rateLimitMax    = 100
	rateLimitWindow = 60 * time.Second
)

func (d developmentChainReceipts) ChainID(ctx context.Context) (*big.Int, error) {
	if d.client == nil {
		return nil, metadata.ErrChainUnavailable
	}
	return d.client.ChainID(ctx)
}

// App is a fully-wired, ready-to-serve metadata service.
type App struct {
	secretStop              context.CancelFunc
	mediaStop               context.CancelFunc
	mediaDone               <-chan struct{}
	tlsConfig               *tls.Config
	tlsCertFile, tlsKeyFile string
	rpc                     *ethclient.Client
	tracker                 *process.Tracker
	Router                  http.Handler

	pool   *pgxpool.Pool
	redis  *goredis.Client
	logger *slog.Logger
	// devMediaPool is the development connected-media pool (schema-pinned
	// search_path); nil in production.
	devMediaPool *pgxpool.Pool
	// batchPool is the production batch-class pool of the media retention
	// worker; nil when the worker shares the interactive pool.
	batchPool *pgxpool.Pool
}

// New runs migrations, opens the DB + Redis pools + R2 client, and builds the
// HTTP router with health endpoints and rate-limited metadata routes.
func New(ctx context.Context, cfg config.Config, logger *slog.Logger) (*App, error) {
	secretCheck, secretStop, err := cfg.ResolveProductionSecrets(ctx)
	if err != nil {
		return nil, startupStage("secrets_resolve", err)
	}
	owned := false
	defer func() {
		if !owned {
			secretStop()
		}
	}()
	if err = cfg.ValidateMediaRuntime(); err != nil {
		return nil, startupStage("runtime_validate", err)
	}
	tracker := process.NewTracker()
	var metrics *telemetry.Metrics
	if cfg.NodeEnv == metadataProductionEnv {
		metrics, err = telemetry.New("metadatad", cfg.RuntimeMetricsEnvironment, cfg.RuntimeZone)
		if err != nil {
			return nil, err
		}
	}
	checks := map[string]sharedhttp.Check{}
	if secretCheck != nil {
		checks["secrets"] = secretCheck
	}
	if cfg.NodeEnv != metadataProductionEnv {
		if err = migrate.Up(ctx, cfg.DatabaseURL); err != nil {
			return nil, err
		}
	}
	pool, err := cfg.OpenRuntimePool(ctx, "metadatad", shareddb.PoolOptions{})
	if err != nil {
		return nil, startupStage("db_connect", err)
	}
	defer func() {
		if !owned {
			pool.Close()
		}
	}()
	batch, err := cfg.OpenBatchRuntimePool(ctx, "metadatad", pool)
	if err != nil {
		return nil, startupStage("db_connect", err)
	}
	defer func() {
		if !owned && batch != pool {
			batch.Close()
		}
	}()
	rdb, err := sharedredis.NewClient(cfg.RedisURL)
	if err != nil {
		return nil, startupStage("redis_connect", err)
	}
	defer func() {
		if !owned {
			if closeErr := rdb.Close(); closeErr != nil {
				logger.Error("metadata Redis close", "error", closeErr)
			}
		}
	}()
	return newRuntimeWithBatch(ctx, cfg, logger, secretStop, pool, batch, rdb, tracker, metrics, checks, &owned)
}

func newRuntime(ctx context.Context, cfg config.Config, logger *slog.Logger, secretStop context.CancelFunc, pool *pgxpool.Pool, rdb *goredis.Client, tracker *process.Tracker, metrics *telemetry.Metrics, checks map[string]sharedhttp.Check, owned *bool) (*App, error) {
	return newRuntimeWithBatch(ctx, cfg, logger, secretStop, pool, pool, rdb, tracker, metrics, checks, owned)
}

// newRuntimeWithBatch builds the runtime with the interactive pool serving the
// HTTP handlers and the batch pool carrying the media retention worker. The
// two are the same pool outside production.
func newRuntimeWithBatch(ctx context.Context, cfg config.Config, logger *slog.Logger, secretStop context.CancelFunc, pool, batch *pgxpool.Pool, rdb *goredis.Client, tracker *process.Tracker, metrics *telemetry.Metrics, checks map[string]sharedhttp.Check, owned *bool) (*App, error) {
	var err error
	var rpc *ethclient.Client
	var connected *metadata.ConnectedMedia
	var publication *metadata.PublicationService
	var serverTLS *tls.Config
	var workerMu sync.Mutex
	var workerError error
	checks["media_retention"] = func(c context.Context) error {
		if err := c.Err(); err != nil {
			return err
		}
		workerMu.Lock()
		defer workerMu.Unlock()
		return workerError
	}
	var legacyReads *metadata.ProductionLegacyReads
	edge := cfg.NodeEnv == metadataProductionEnv && cfg.Ingress == config.IngressEdge
	if cfg.NodeEnv == metadataProductionEnv {
		if strings.TrimSpace(cfg.CanonicalStreamID) == "" {
			return nil, fmt.Errorf("metadata_canonical_stream_required: CANONICAL_STREAM_ID is required")
		}
		if !edge {
			serverTLS, err = metadataServerTLS(cfg)
			if err != nil {
				return nil, startupStage("tls_load", err)
			}
		}
		if pool.Config().MaxConns < 3 {
			return nil, fmt.Errorf("metadata_runtime_pool_requires_three_connections")
		}
		chainClient, e := gethrpc.DialContext(ctx, cfg.RPCURL)
		if e != nil {
			return nil, startupStage("rpc_connect", fmt.Errorf("metadata_rpc_unavailable"))
		}
		rpc = ethclient.NewClient(chainClient)
		defer func() {
			if !*owned {
				rpc.Close()
			}
		}()
		startup, cancel := context.WithTimeout(ctx, 30*time.Second)
		defer cancel()
		chain, e := rpc.ChainID(startup)
		if e != nil || chain == nil || chain.Cmp(big.NewInt(125)) != 0 {
			return nil, startupStage("rpc_connect", fmt.Errorf("metadata_chain_authority_unavailable"))
		}
		// Paxeer reports CometBFT-derived block hashes, so every
		// block-pinned read goes through the node-reported hash.
		v2, e := metadata.NewV2ProductionHandlers(pool, cfg.MetadataSchema, cfg.IdentityAudience, sharedauth.NewReportedHashBackend(chainClient), metadata.PostgresCanonicalSource{Schema: cfg.CanonicalSchema, CanonicalStreamID: cfg.CanonicalStreamID}, time.Now)
		if e != nil {
			return nil, e
		}
		provider, e := sharedsecrets.NewChecked(sharedsecrets.Options{Provider: sharedsecrets.ProviderType(cfg.SecretsProvider), CacheTTL: 0})
		if e != nil {
			return nil, e
		}
		awsCfg, e := awsconfig.LoadDefaultConfig(startup, awsconfig.WithRegion(cfg.S3Region), awsconfig.WithCredentialsProvider(credentials.NewStaticCredentialsProvider(cfg.S3AccessKeyID, cfg.S3SecretAccessKey, "")))
		if e != nil {
			return nil, fmt.Errorf("metadata_object_configuration_unavailable")
		}
		client := s3.NewFromConfig(awsCfg, func(o *s3.Options) { o.BaseEndpoint = aws.String(cfg.S3Endpoint); o.UsePathStyle = true })
		worker := raster.ProcessWorker{Executable: cfg.RasterExecutable, CgroupParent: cfg.RasterCgroupParent, Isolation: cfg.RasterIsolation}
		var identity metadata.RequestIdentityAuthority
		var identityEndpoint string
		var identityReady sharedhttp.Check
		var clientTLS *tls.Config
		if edge {
			identityEndpoint = strings.TrimRight(strings.TrimSpace(cfg.IdentityServiceURL), "/")
			identity = sharedauth.HTTPIdentityAuthority{Endpoint: identityEndpoint, ServiceToken: cfg.IdentityServiceToken, AllowPlainHTTP: strings.HasPrefix(identityEndpoint, "http://")}
			identityReady = func(c context.Context) error { return probeServiceReady(c, identityEndpoint, nil) }
		} else {
			clientTLS = serverTLS.Clone()
			clientTLS.ClientAuth = tls.NoClientCert
			clientTLS.ClientCAs = nil
			clientTLS.RootCAs = serverTLS.ClientCAs
			privateKey, e := hex.DecodeString(cfg.MetadataAssertionPrivateKeyHex)
			if e != nil || len(privateKey) != ed25519.PrivateKeySize {
				return nil, fmt.Errorf("metadata_signer_unavailable")
			}
			mtlsIdentity, e := sharedauth.NewMTLSIdentityAuthority(cfg.IdentityEndpoint, cfg.IdentityPeerCertSHA256, &http.Client{Timeout: 2 * time.Second, Transport: &http.Transport{TLSClientConfig: clientTLS}}, sharedauth.ServiceRequestIssuer{Issuer: "metadata", Audience: "identity", Key: ed25519.PrivateKey(privateKey), Transport: sharedauth.AssertionTransport{AssertionHeader: sharedauth.IdentityAssertionHeader, SignatureHeader: sharedauth.IdentitySignatureHeader}})
			if e != nil {
				return nil, fmt.Errorf("metadata_identity_transport_unavailable")
			}
			identity, identityReady = mtlsIdentity, mtlsIdentity.Probe
		}
		var moderation metadata.VisibilityAuthority
		var moderationReady sharedhttp.Check
		if cfg.ModerationSource == config.ModerationDatabase {
			authority := metadata.PostgresVisibilityAuthority{Pool: pool, Schema: cfg.ModerationSchema}
			moderation, moderationReady = authority, authority.Ready
		} else {
			service := metadata.D12VisibilityClient{Endpoint: cfg.ModerationEndpoint, Secrets: provider, TokenKey: cfg.ModerationBearerKey, Client: metadataPinnedClient(clientTLS, cfg.ModerationPeerCertSHA256)}
			moderation = service
			moderationReady = func(c context.Context) error { return probeServiceReady(c, cfg.ModerationEndpoint, service.Client) }
		}
		instance := metadata.ConnectedMedia{Metadata: v2, Identity: identity, Objects: metadata.S3AssetObjects{Client: client, QuarantineBucket: cfg.QuarantineBucket, PublicBucket: cfg.ApprovedBucket, PublicOrigin: cfg.PublicURL, Endpoint: cfg.S3Endpoint}, Scanner: sharedhttp.ScanOptions{Host: cfg.ClamAVHost, Port: cfg.ClamAVPort, Timeout: 2 * time.Second}, Worker: worker, Moderation: moderation}
		if e = instance.Ready(startup); e != nil {
			return nil, mediaStartupError(e)
		}
		var probe bytes.Buffer
		if e = png.Encode(&probe, image.NewNRGBA(image.Rect(0, 0, 1, 1))); e != nil {
			return nil, e
		}
		if _, e = worker.Decode(startup, probe.Bytes()); e != nil {
			return nil, fmt.Errorf("metadata_worker_os_authority_unavailable")
		}
		if e = moderationReady(startup); e != nil {
			return nil, fmt.Errorf("metadata_moderation_authority_unavailable")
		}
		if cfg.ModerationSource != config.ModerationDatabase {
			moderationToken, e := provider.GetRequired(startup, cfg.ModerationBearerKey)
			if e != nil {
				return nil, fmt.Errorf("metadata_moderation_identity_unavailable")
			}
			request, e := http.NewRequestWithContext(startup, http.MethodGet, cfg.ModerationEndpoint+"/internal/v2/safety/visibility", nil)
			if e != nil {
				return nil, e
			}
			request.Header.Set("Authorization", "Bearer "+moderationToken)
			if _, e = identity.AuthenticateRequest(startup, request); e != nil {
				return nil, fmt.Errorf("metadata_moderation_identity_unavailable")
			}
		}
		checks["media_objects"] = mediaReadinessCheck(logger, "media_objects", instance.Objects.Ready)
		checks["media_scanner"] = mediaReadinessCheck(logger, "media_scanner", mediaScannerReady(instance.Scanner))
		checks["media_worker"] = mediaReadinessCheck(logger, "media_worker", mediaRasterReady(worker))
		checks["media_identity"] = mediaReadinessCheck(logger, "media_identity", identityReady)
		checks["media_moderation"] = moderationReady
		checks["media_rpc"] = func(c context.Context) error {
			chain, e := rpc.ChainID(c)
			if e != nil || chain == nil || chain.Cmp(big.NewInt(125)) != 0 {
				return fmt.Errorf("metadata_chain_authority_unavailable")
			}
			return nil
		}
		publicationRuntime, auditKey, e := cfg.ReadPublicationRuntime()
		if e != nil {
			return nil, startupStage("runtime_document_read", e)
		}
		committed := metadata.ReportedCommittedProofVerifier{RPC: chainClient, Blocks: sharedauth.PostgresCommittedBlockProvider{Pool: pool}}
		operations := sharedauth.OperationAuthorizer{Ledger: sharedauth.Ledger{Pool: pool, Environment: publicationRuntime.Environment, AuditKey: auditKey}, Verifier: committed, Transport: sharedauth.OperationTransport{EnvelopeHeader: publicationRuntime.EnvelopeHeader, SignatureHeader: publicationRuntime.SignatureHeader}}
		var publishing metadata.PublicationService
		if edge {
			// Edge ingress confirms publication identities with the same
			// identity service that authenticates the requests.
			publishing, e = metadata.NewSessionCheckedPublicationService(instance, operations, metadata.SessionCheckIdentities{Authority: sharedauth.HTTPStreamAuthority(identity.(sharedauth.HTTPIdentityAuthority))})
		} else {
			publishing, e = metadata.NewPublicationService(instance, operations, sharedauth.PostgresIdentityResolver{Pool: pool, GuardFunction: "users.identity_guard_v2"})
		}
		if e != nil {
			return nil, e
		}
		publicationReady := func(c context.Context) error {
			var searchPath string
			if e := pool.QueryRow(c, "SELECT current_setting('search_path')").Scan(&searchPath); e != nil || (searchPath != cfg.MetadataSchema+",pg_catalog" && searchPath != pgx.Identifier{cfg.MetadataSchema}.Sanitize()+",pg_catalog") {
				return fmt.Errorf("metadata_publication_search_path_unavailable")
			}
			if e := committed.CheckCommittedHead(c); e != nil {
				return fmt.Errorf("metadata_publication_committed_authority_unavailable")
			}
			if !edge {
				var guarded bool
				if e := pool.QueryRow(c, "SELECT to_regprocedure('users.identity_guard_v2(uuid,text)') IS NOT NULL AND has_function_privilege('users.identity_guard_v2(uuid,text)','EXECUTE')").Scan(&guarded); e != nil || !guarded {
					return fmt.Errorf("metadata_publication_identity_authority_unavailable")
				}
			}
			for _, table := range []string{"operation_ledger", "security_audit_outbox", "metadata_publication_intents_v3", "metadata_publication_jobs_v3", "metadata_publication_grants_v3"} {
				rows, e := pool.Query(c, "SELECT 1 FROM "+pgx.Identifier{cfg.MetadataSchema, table}.Sanitize()+" LIMIT 0")
				if e != nil {
					return fmt.Errorf("metadata_publication_storage_unavailable")
				}
				rows.Close()
				if rows.Err() != nil {
					return fmt.Errorf("metadata_publication_storage_unavailable")
				}
			}
			return nil
		}
		if e = publicationReady(startup); e != nil {
			return nil, e
		}
		checks["metadata_publication"] = publicationReady
		publication = &publishing
		connected = &instance
		legacyReads = metadata.NewProductionLegacyReads(instance, cfg.PublicURL)
	}
	// Development: the production creator-media surface (token image upload,
	// /v3 metadata publication) with development dependencies, and the v2
	// read adapter that serves its published documents.
	var devReads *metadata.DevelopmentV2Reads
	var devMedia *developmentMedia
	var devStore *storage.Client
	if cfg.NodeEnv != metadataProductionEnv {
		var chain *gethrpc.Client
		var receipts metadata.DevelopmentReceipts
		if cfg.RPCURL != "" {
			chain, err = gethrpc.DialContext(ctx, cfg.RPCURL)
			if err != nil {
				return nil, fmt.Errorf("metadata_development_rpc_invalid")
			}
			rpc = ethclient.NewClient(chain)
			defer func() {
				if !*owned {
					rpc.Close()
				}
			}()
			if err = requireMetadataChain(ctx, rpc); err != nil {
				return nil, startupStage("rpc_connect", err)
			}
			receipts = developmentChainReceipts{client: rpc}
		}
		devStore, err = storage.New(ctx, storage.Config{Endpoint: cfg.S3Endpoint, Region: cfg.S3Region, AccessKeyID: cfg.S3AccessKeyID, SecretAccessKey: cfg.S3SecretAccessKey, Bucket: cfg.S3Bucket})
		if err != nil {
			return nil, err
		}
		if err = metadata.EnsureDevelopmentConnectedSchema(ctx, pool, metadata.DevelopmentConnectedSchema); err != nil {
			return nil, err
		}
		canonicalStore, err := metadata.NewProductionStore(pool, metadata.DevelopmentConnectedSchema, nil)
		if err != nil {
			return nil, err
		}
		devReads = metadata.NewDevelopmentV2Reads(pool, receipts, time.Now, canonicalStore)
		checks["media_rpc"] = devReads.CheckChain
		if cfg.RPCURL != "" {
			if err := devReads.CheckChain(ctx); err != nil {
				return nil, startupStage("rpc_connect", fmt.Errorf("metadata_chain_authority_unavailable"))
			}
		}
		devMedia, err = newDevelopmentMedia(ctx, cfg, logger, devReads, chain)
		if err != nil {
			return nil, err
		}
		if devMedia != nil {
			defer func() {
				if !*owned {
					devMedia.pool.Close()
				}
			}()
			devReads.Connected = devMedia.connected
			connected, publication = devMedia.connected, devMedia.publication
		}
	}
	// Development runs behind Railway's edge, which is the TCP peer of every
	// request: without trusting it the per-IP rate limit would be one bucket
	// shared by every browser (same choice as the development gateway).
	var trustedProxies []netip.Prefix
	if cfg.NodeEnv != metadataProductionEnv {
		trustedProxies = []netip.Prefix{netip.MustParsePrefix("0.0.0.0/0"), netip.MustParsePrefix("::/0")}
	} else if edge {
		if trustedProxies, err = cfg.TrustedProxies(); err != nil {
			return nil, err
		}
	}
	mux := sharedhttp.NewRouter(sharedhttp.ServerOptions{TrustedProxies: trustedProxies, CORSOrigins: cfg.CORSAllowedOrigins, Health: sharedhttp.HealthDeps{Custom: checks, State: tracker.Ready, DB: func(c context.Context) error { return cfg.CheckRuntimeSchema(c, pool) }, Redis: func(c context.Context) error { return rdb.Ping(c).Err() }}})
	mux.Group(func(gr chi.Router) {
		gr.Use(sharedhttp.RateLimit(sharedhttp.RateLimitOptions{
			Namespace: "metadata",
			Max:       rateLimitMax, Window: rateLimitWindow, Redis: rdb}))
		if cfg.NodeEnv == metadataProductionEnv {
			if edge {
				gr.Use(metadata.SessionChannel(connected.Identity))
			} else {
				gr.Use(metadataPrivateChannel(cfg, connected.Identity))
			}
			connected.RegisterRoutes(gr)
			publication.RegisterRoutes(gr)
			legacyReads.RegisterRoutes(gr)
			return
		}
		// Creator uploads authenticate the v2 identity session through the
		// gateway's private introspection; without it the upload stays a 503.
		// The scanner is clamd from CLAMAV_HOST/CLAMAV_PORT and fails closed
		// (503) when unset or unreachable, as in every other upload path.
		var identity metadata.SessionAuthority
		if strings.TrimSpace(cfg.IdentityServiceURL) != "" && len(cfg.IdentityServiceToken) >= 32 {
			identity = sharedauth.HTTPIdentityAuthority{Endpoint: strings.TrimRight(strings.TrimSpace(cfg.IdentityServiceURL), "/"), ServiceToken: cfg.IdentityServiceToken, AllowPlainHTTP: true}
		} else if logger != nil {
			logger.Warn("development metadata uploads disabled: IDENTITY_SERVICE_URL and IDENTITY_SERVICE_TOKEN (>= 32 chars) are required")
		}
		scanner := sharedhttp.ScanOptions{Host: cfg.ClamAVHost, Port: cfg.ClamAVPort, Timeout: 5 * time.Second}
		metadata.New(metadata.Deps{Queries: sqlcdb.New(pool), LegacyDB: pool, Redis: rdb, Store: devStore, PublicURL: cfg.PublicURL, MaxLogoSize: cfg.MaxLogoSizeBytes, MaxBanner: cfg.MaxBannerSizeBytes, Logger: logger, Identity: identity, Scan: func(c context.Context, data []byte) sharedhttp.ScanResult {
			return sharedhttp.ScanBuffer(c, data, scanner)
		}}).RegisterRoutes(gr)
		// Creator token images + /v3 metadata publication: the production
		// handlers on development dependencies (development_connected.go).
		registerDevelopmentMedia(gr, devMedia)
		// Development adapter for the public v2 reads production serves from
		// the canonical stream (V2ContractHandlers/ConnectedMedia): backed by
		// the legacy tables above plus the creation receipt on RPC_URL, and by
		// the production read handlers once a document is published.
		devReads.RegisterRoutes(gr)
	})
	if edge {
		// Immutable approved variants: this service is the public origin
		// (PUBLIC_URL) in front of the approved bucket. The internal account
		// authority (user -> metadata) needs the mTLS private channel and is
		// not served on edge ingress.
		connected.RegisterApprovedObjects(mux)
	} else if cfg.NodeEnv == metadataProductionEnv {
		mux.Group(func(gr chi.Router) { gr.Use(metadataAccountChannel(cfg)); connected.RegisterAccountAuthority(gr) })
	} else if devMedia != nil {
		// Immutable approved variants (the production CDN's role), outside
		// the per-IP rate limit like any static object.
		devMedia.connected.RegisterDevelopmentApprovedObjects(mux)
	}
	// On edge ingress the listener is the public internet: metrics are
	// recorded but not exposed there.
	if metrics != nil && !edge {
		mux.Handle("/metrics", metrics)
	}
	if err = tracker.SetReady(); err != nil {
		return nil, err
	}
	mediaContext, mediaStop := context.WithCancel(ctx)
	mediaDone := make(chan struct{})
	if connected == nil {
		close(mediaDone)
	} else {
		worker := mediaWorker{interval: time.Duration(cfg.MediaScanIntervalSeconds) * time.Second, expiry: time.Duration(cfg.MediaExpiryIntervalSeconds) * time.Second,
			pool: batch, schema: cfg.MetadataSchema, media: *connected, publication: *publication, tracker: tracker, logger: logger, production: cfg.NodeEnv == metadataProductionEnv,
			record: func(e error) {
				workerMu.Lock()
				workerError = e
				workerMu.Unlock()
			}}
		if batch != pool {
			// The HTTP handlers keep the interactive stores built above.
			worker.media, worker.publication = backgroundMedia(batch, *connected, *publication)
		}
		if devStore != nil {
			worker.legacy = func(job context.Context) error {
				return connected.ProjectDevelopmentLegacy(job, sqlcdb.New(pool), devStore, time.Now)
			}
		}
		go func() {
			defer close(mediaDone)
			worker.run(mediaContext)
		}()
	}
	*owned = true
	instance := &App{secretStop: secretStop, mediaStop: mediaStop, mediaDone: mediaDone, tlsConfig: serverTLS, tlsCertFile: cfg.TLSCertFile, tlsKeyFile: cfg.TLSKeyFile, tracker: tracker, Router: runtimeHandler(tracker, mux, metrics), rpc: rpc, pool: pool, redis: rdb, logger: logger}
	if devMedia != nil {
		instance.devMediaPool = devMedia.pool
	}
	if batch != pool {
		instance.batchPool = batch
	}
	return instance, nil
}

func probeServiceReady(ctx context.Context, endpoint string, configured *http.Client) error {
	bounded, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	request, e := http.NewRequestWithContext(bounded, http.MethodGet, endpoint+"/health/ready", nil)
	if e != nil {
		return fmt.Errorf("media_authority_unavailable")
	}
	client := http.Client{Timeout: 2 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	if configured != nil {
		client.Transport = configured.Transport
	}
	response, e := client.Do(request)
	if e != nil {
		return fmt.Errorf("media_authority_unavailable")
	}
	if closeErr := response.Body.Close(); closeErr != nil {
		return fmt.Errorf("media_authority_unavailable")
	}
	if response.StatusCode != http.StatusOK {
		return fmt.Errorf("media_authority_unavailable")
	}
	return nil
}

func mediaScannerReady(scanner sharedhttp.ScanOptions) sharedhttp.Check {
	return func(ctx context.Context) error {
		if _, err := sharedhttp.ScannerVersion(ctx, scanner); err != nil {
			return &metadata.MediaReadinessError{Part: metadata.MediaPartScanner, Err: err}
		}
		return nil
	}
}

func mediaRasterReady(worker metadata.MediaWorker) sharedhttp.Check {
	return func(ctx context.Context) error {
		if err := ctx.Err(); err != nil {
			return &metadata.MediaReadinessError{Part: metadata.MediaPartRaster, Err: err}
		}
		if err := worker.Ready(); err != nil {
			return &metadata.MediaReadinessError{Part: metadata.MediaPartRaster, Err: err}
		}
		return nil
	}
}

func mediaReadinessCheck(logger *slog.Logger, name string, check sharedhttp.Check) sharedhttp.Check {
	return func(ctx context.Context) error {
		err := check(ctx)
		if err == nil || logger == nil {
			return err
		}
		_, reason := StartupFailure(err)
		attrs := []slog.Attr{slog.String("check", name), slog.String("reason", reason)}
		var mediaErr *metadata.MediaReadinessError
		if errors.As(err, &mediaErr) {
			attrs = append(attrs, slog.String("part", mediaErr.Part), slog.String("step", mediaErr.Step))
		}
		metadata.LogFailure(logger, "metadata readiness check failed", err, attrs...)
		return err
	}
}

func mediaStartupError(err error) error {
	var mediaErr *metadata.MediaReadinessError
	if !errors.As(err, &mediaErr) {
		return fmt.Errorf("metadata_media_dependencies_unavailable")
	}
	switch mediaErr.Part {
	case metadata.MediaPartRaster:
		return fmt.Errorf("metadata_media_raster_unavailable: %w", err)
	case metadata.MediaPartScanner:
		return fmt.Errorf("metadata_media_scanner_unavailable: %w", err)
	case metadata.MediaPartObjects:
		return fmt.Errorf("metadata_media_objects_unavailable: %w", err)
	default:
		return fmt.Errorf("metadata_media_dependencies_unavailable")
	}
}
func runMediaMaintenance(ctx context.Context, pool *pgxpool.Pool, schema string, media metadata.ConnectedMedia, publication metadata.PublicationService, expire bool) error {
	connection, e := pool.Acquire(ctx)
	if e != nil {
		return e
	}
	defer connection.Release()
	key := schema + ":metadata-rejected-retention-v2"
	var leader bool
	if e = connection.QueryRow(ctx, "SELECT pg_try_advisory_lock(hashtextextended($1,0))", key).Scan(&leader); e != nil {
		return e
	}
	if !leader {
		return nil
	}
	defer func() {
		cleanup, cancel := context.WithTimeout(context.Background(), time.Second)
		defer cancel()
		if _, e := connection.Exec(cleanup, "SELECT pg_advisory_unlock(hashtextextended($1,0))", key); e != nil {
			if closeErr := connection.Conn().Close(cleanup); closeErr != nil {
				slog.Error("metadata database connection close", "error", closeErr)
			}
		}
	}()
	// Each class owns its deadline, so a blocked object read cannot spend
	// the account, publication or retention budget. Keep every failure visible.
	type workClass struct {
		budget time.Duration
		run    func(context.Context) error
	}
	classes := []workClass{
		{12 * time.Second, func(c context.Context) error { return scanPendingMedia(c, connection, media) }},
		{12 * time.Second, func(c context.Context) error { return media.MaintainAccountAssets(c, expire) }},
		{15 * time.Second, func(c context.Context) error { _, err := publication.RunPublicationBatch(c, 1); return err }},
	}
	if expire {
		classes = append(classes, workClass{4 * time.Second, media.ExpireRejected})
	}
	results := make(chan error, len(classes))
	for _, class := range classes {
		go func(class workClass) {
			bounded, cancel := context.WithTimeout(ctx, class.budget)
			defer cancel()
			results <- class.run(bounded)
		}(class)
	}
	var failures []error
	for range classes {
		failures = append(failures, <-results)
	}
	return errors.Join(failures...)
}
func (a *App) stopMediaWorkers(ctx context.Context) error {
	if a.mediaStop != nil {
		a.mediaStop()
	}
	if a.mediaDone == nil {
		return nil
	}
	select {
	case <-a.mediaDone:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}

// Close releases the DB and Redis pools.
func (a *App) Close() {
	closeCtx, cancel := context.WithTimeout(context.Background(), process.DefaultTimeout)
	defer cancel()
	_ = a.stopMediaWorkers(closeCtx)
	if a.secretStop != nil {
		a.secretStop()
	}
	if a.rpc != nil {
		a.rpc.Close()
	}
	if a.devMediaPool != nil {
		a.devMediaPool.Close()
	}
	if a.batchPool != nil {
		a.batchPool.Close()
	}
	a.pool.Close()
	if err := a.redis.Close(); err != nil && a.logger != nil {
		a.logger.Warn("redis close", slog.String("err", err.Error()))
	}
}

// newServiceLogger builds the service's JSON logger on stdout and makes it the
// process default, so package-level slog calls share its handler and level.
func newServiceLogger(level string) *slog.Logger {
	logger := sharedlog.New("metadata", level)
	slog.SetDefault(logger)
	return logger
}

// Run loads config from the environment, builds the App, serves HTTP, and blocks
// until ctx is cancelled or a shutdown signal arrives, then drains gracefully.
func Run(parent context.Context) error {
	cfg, err := config.Load()
	if err != nil {
		return startupStage("config_load", err)
	}
	logger := newServiceLogger(cfg.LogLevel)
	logger.Info("starting metadata service")

	ctx, cancel := context.WithCancel(parent)
	defer cancel()

	app, err := New(ctx, cfg, logger)
	if err != nil {
		return startupStage("app_init", err)
	}
	defer app.Close()

	serveErr := make(chan error, 2)
	var healthSrv, tlsSrv *http.Server
	if app.tlsConfig != nil {
		healthSrv = &http.Server{Addr: fmt.Sprintf("%s:%d", cfg.BindAddress, cfg.Port), Handler: healthOnlyHandler(app.Router), ConnState: app.tracker.ConnState, ReadHeaderTimeout: 10 * time.Second}
		tlsSrv = &http.Server{Addr: cfg.PrivateListenAddress, Handler: app.Router, TLSConfig: app.tlsConfig.Clone(), ConnState: app.tracker.ConnState, ReadHeaderTimeout: 10 * time.Second}
		go func() {
			logger.Info("http health listener", slog.Int("port", cfg.Port))
			if err := healthSrv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
				serveErr <- startupStage("http_health_listen", err)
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
				serveErr <- startupStage("http_tls_listen", err)
				cancel()
			}
		}()
	} else {
		srv := &http.Server{Addr: fmt.Sprintf("%s:%d", cfg.BindAddress, cfg.Port), Handler: app.Router, ConnState: app.tracker.ConnState, ReadHeaderTimeout: 10 * time.Second}
		go func() {
			logger.Info("http server listening", slog.Int("port", cfg.Port))
			if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
				serveErr <- startupStage("http_listen", err)
				cancel()
			}
		}()
		healthSrv = srv
	}

	shutErr := process.Run(ctx, process.Options{Tracker: app.tracker,
		Logger: logger,
		OnShutdown: func(sctx context.Context) error {
			cancel()
			if tlsSrv != nil {
				return errors.Join(app.stopMediaWorkers(sctx), tlsSrv.Shutdown(sctx), healthSrv.Shutdown(sctx))
			}
			return errors.Join(app.stopMediaWorkers(sctx), healthSrv.Shutdown(sctx))
		},
	})

	select {
	case err := <-serveErr:
		return err
	default:
		return shutErr
	}
}

func healthOnlyHandler(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/health/live" && r.URL.Path != "/health/ready" && r.URL.Path != "/health/build" {
			http.NotFound(w, r)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func runtimeHandler(tracker *process.Tracker, next http.Handler, metrics *telemetry.Metrics) http.Handler {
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

func metadataServerTLS(cfg config.Config) (*tls.Config, error) {
	if err := cfg.ValidateTLSMaterials(); err != nil {
		return nil, err
	}
	if cfg.TLSKeyFile != "" {
		info, e := os.Stat(cfg.TLSKeyFile)
		if e != nil || !info.Mode().IsRegular() || info.Mode().Perm()&0077 != 0 {
			return nil, fmt.Errorf("metadata_tls_key_authority_unavailable")
		}
	}
	cert, e := metadataTLSMaterial(cfg.TLSCertFile, cfg.TLSCertPEM)
	if e != nil {
		return nil, fmt.Errorf("metadata_tls_keypair_unavailable")
	}
	key, e := metadataTLSMaterial(cfg.TLSKeyFile, cfg.TLSKeyPEM)
	if e != nil {
		return nil, fmt.Errorf("metadata_tls_keypair_unavailable")
	}
	pair, e := tls.X509KeyPair(cert, key)
	if e != nil {
		return nil, fmt.Errorf("metadata_tls_keypair_unavailable")
	}
	roots, e := metadataTLSMaterial(cfg.TLSClientCAFile, cfg.TLSClientCAPEM)
	if e != nil || len(roots) > 1048576 {
		return nil, fmt.Errorf("metadata_tls_client_authority_unavailable")
	}
	ca := x509.NewCertPool()
	if !ca.AppendCertsFromPEM(roots) {
		return nil, fmt.Errorf("metadata_tls_client_authority_unavailable")
	}
	return &tls.Config{MinVersion: tls.VersionTLS13, Certificates: []tls.Certificate{pair}, ClientCAs: ca, ClientAuth: tls.RequireAndVerifyClientCert}, nil
}

func metadataTLSMaterial(path, inline string) ([]byte, error) {
	if inline != "" {
		return []byte(inline), nil
	}
	return os.ReadFile(path) //nolint:gosec // TLS material paths come from deployment configuration, not requests.
}

func metadataPrivateChannel(cfg config.Config, identity metadata.RequestIdentityAuthority) func(http.Handler) http.Handler {
	key, _ := hex.DecodeString(cfg.GatewayPublicKeyHex)
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			deny := func(status int) {
				w.Header().Set("Content-Type", "application/json")
				w.Header().Set("Cache-Control", "no-store")
				w.WriteHeader(status)
				writeJSON(w, map[string]string{"code": "media_channel_unavailable"})
			}
			if r.TLS == nil || len(r.TLS.VerifiedChains) == 0 || len(r.TLS.PeerCertificates) == 0 {
				deny(403)
				return
			}
			peer := sha256.Sum256(r.TLS.PeerCertificates[0].Raw)
			if hex.EncodeToString(peer[:]) != cfg.GatewayPeerCertSHA256 {
				deny(403)
				return
			}
			protected := r.Method != http.MethodGet || strings.Contains(r.URL.Path, "/assets/")
			if !protected {
				next.ServeHTTP(w, r)
				return
			}
			limit := int64(32768)
			if r.Method == http.MethodPost && strings.HasSuffix(r.URL.Path, "/metadata-publications") {
				limit = metadata.PublicationBodyLimit
			}
			if r.Method == http.MethodPut && strings.Contains(r.URL.Path, "/assets/") {
				limit = 6 << 20
			}
			body, e := io.ReadAll(http.MaxBytesReader(w, r.Body, limit))
			if e != nil {
				deny(413)
				return
			}
			r.Body = io.NopCloser(bytes.NewReader(body))
			values := r.Header.Values("X-Internal-Assertion")
			signatures := r.Header.Values("X-Internal-Signature")
			if len(values) != 1 || len(signatures) != 1 || len(values[0]) > 12000 {
				deny(403)
				return
			}
			raw, e := base64.RawURLEncoding.Strict().DecodeString(values[0])
			if e != nil || len(raw) > 8192 {
				deny(403)
				return
			}
			signature, e := base64.RawURLEncoding.Strict().DecodeString(signatures[0])
			if e != nil || len(signature) != ed25519.SignatureSize {
				deny(403)
				return
			}
			var assertion sharedauth.ServiceAssertion
			decoder := json.NewDecoder(bytes.NewReader(raw))
			decoder.DisallowUnknownFields()
			if decoder.Decode(&assertion) != nil || decoder.Decode(new(any)) != io.EOF {
				deny(403)
				return
			}
			canonical, e := json.Marshal(assertion)
			if e != nil || !bytes.Equal(canonical, raw) {
				deny(403)
				return
			}
			principal, e := sharedauth.VerifyServiceAssertion(assertion, signature, ed25519.PublicKey(key), r.TLS, cfg.GatewayPeerCertSHA256, "gateway", "metadata", sharedauth.RequestDigest(r.Method, r.URL.RequestURI(), body), time.Now())
			if e != nil {
				deny(403)
				return
			}
			authenticated, e := identity.AuthenticateRequest(r.Context(), r)
			if e != nil {
				if metadata.PublicationSessionFailure(w, r, e) {
					return
				}
				status := 503
				if errors.Is(e, sharedauth.ErrScopeDenied) {
					status = 403
				}
				deny(status)
				return
			}
			if authenticated.Wallet != principal.Wallet || authenticated.SessionID != principal.SessionID {
				deny(403)
				return
			}
			next.ServeHTTP(w, r)
		})
	}
}

func scanPendingMedia(ctx context.Context, connection *pgxpool.Conn, media metadata.ConnectedMedia) error {
	store := media.Metadata.Store
	if store == nil {
		return fmt.Errorf("metadata_scan_store_unavailable")
	}
	table := func(name string) string { return pgx.Identifier{store.Schema, name}.Sanitize() }
	rows, e := store.Pool.Query(ctx, "SELECT a.id,a.pool,a.hash,a.size,a.object_key,a.state,d.mime FROM "+table("assets")+" a JOIN "+table("asset_details_v2")+" d ON d.asset_id=a.id WHERE (a.state IN('UPLOADING','QUARANTINED','VALIDATING') OR(a.state='APPROVED' AND d.variants='{}'::jsonb)) AND (d.rejected_until IS NULL OR d.rejected_until<=clock_timestamp()) ORDER BY d.rejected_until NULLS FIRST,d.created_at,a.id LIMIT 10")
	if e != nil {
		return e
	}
	type pending struct {
		id, pool, hash, key, state, mime string
		size                             int64
	}
	var items []pending
	for rows.Next() {
		var asset pending
		if e = rows.Scan(&asset.id, &asset.pool, &asset.hash, &asset.size, &asset.key, &asset.state, &asset.mime); e != nil {
			rows.Close()
			return e
		}
		items = append(items, asset)
	}
	e = rows.Err()
	rows.Close()
	if e != nil {
		return e
	}
	var failures []error
	for _, asset := range items {
		if ctx.Err() != nil {
			return errors.Join(append(failures, ctx.Err())...)
		}
		lock := store.Schema + ":" + asset.id
		var locked bool
		if e = connection.QueryRow(ctx, "SELECT pg_try_advisory_lock(hashtextextended($1,0))", lock).Scan(&locked); e != nil {
			return e
		}
		if !locked {
			continue
		}
		e = func() error {
			ctx, cancel := context.WithTimeout(ctx, 6*time.Second)
			defer cancel()
			defer func() {
				cleanup, cancel := context.WithTimeout(context.Background(), time.Second)
				defer cancel()
				if _, e := connection.Exec(cleanup, "SELECT pg_advisory_unlock(hashtextextended($1,0))", lock); e != nil {
					if closeErr := connection.Conn().Close(cleanup); closeErr != nil {
						slog.Error("metadata database connection close", "error", closeErr)
					}
				}
			}()
			// Pending assets use the private-until timestamp as their retry
			// deadline; rejected assets use it for the retention TTL. Claim
			// before IO so timeout or process loss also defers this item.
			tag, e := store.Pool.Exec(ctx, "UPDATE "+table("asset_details_v2")+" SET rejected_until=clock_timestamp()+interval '30 seconds' WHERE asset_id=$1 AND (rejected_until IS NULL OR rejected_until<=clock_timestamp())", asset.id)
			if e != nil {
				return e
			}
			if tag.RowsAffected() != 1 {
				return nil
			}
			visibility, e := media.Moderation.Read(ctx, asset.pool)
			if e != nil {
				return fmt.Errorf("metadata_scan_moderation_unavailable")
			}
			if e = store.Restrict(ctx, asset.pool, strconv.FormatInt(visibility.Revision, 10), visibility.Status == "removed"); e != nil {
				return e
			}
			if visibility.Status == "removed" {
				return nil
			}
			var current string
			if e = store.Pool.QueryRow(ctx, "SELECT state FROM "+table("assets")+" WHERE id=$1", asset.id).Scan(&current); e != nil {
				return e
			}
			if current != metadataUploadingState && current != metadataQuarantinedState && current != metadataValidatingState && current != metadataApprovedState {
				return nil
			}
			if current == metadataQuarantinedState {
				if e = store.TransitionAsset(ctx, asset.id, current, metadataValidatingState); e != nil {
					return e
				}
				current = metadataValidatingState
			}
			reject := func(engine, revision string) error {
				tag, err := store.Pool.Exec(ctx, "WITH rejected AS(UPDATE "+table("assets")+" SET state='REJECTED',scanner_engine=$2,scanner_revision=$3 WHERE id=$1 AND state=$4 RETURNING id) UPDATE "+table("asset_details_v2")+" SET rejected_until=clock_timestamp()+interval '24 hours' WHERE asset_id IN(SELECT id FROM rejected)", asset.id, engine, revision, current)
				if err != nil {
					return err
				}
				if tag.RowsAffected() != 1 {
					return fmt.Errorf("metadata_rejection_conflict")
				}
				return nil
			}
			key := asset.key
			if current == metadataApprovedState {
				key = "quarantine/" + asset.id
			}
			if key != "quarantine/"+asset.id {
				return reject("", "")
			}
			object, e := media.Objects.Client.GetObject(ctx, &s3.GetObjectInput{Bucket: aws.String(media.Objects.QuarantineBucket), Key: aws.String(key)})
			if e != nil {
				var api smithy.APIError
				if current == metadataUploadingState && errors.As(e, &api) && api.ErrorCode() == "NoSuchKey" {
					return nil
				}
				return fmt.Errorf("metadata_quarantine_unavailable")
			}
			original, e := raster.ReadBounded(object.Body)
			if closeErr := object.Body.Close(); closeErr != nil && e == nil {
				e = closeErr
			}
			if e != nil {
				if errors.Is(e, raster.ErrLimit) {
					return reject("", "")
				}
				return e
			}
			digest := sha256.Sum256(original)
			if int64(len(original)) != asset.size || hex.EncodeToString(digest[:]) != asset.hash || http.DetectContentType(original) != asset.mime {
				return reject("", "")
			}
			decoded, e := media.Worker.Decode(ctx, original)
			if e != nil {
				if errors.Is(e, raster.ErrInvalid) || errors.Is(e, raster.ErrLimit) {
					return reject("", "")
				}
				return e
			}
			if current == metadataUploadingState {
				if e = store.TransitionAsset(ctx, asset.id, metadataUploadingState, metadataQuarantinedState); e != nil {
					return e
				}
				if e = store.TransitionAsset(ctx, asset.id, metadataQuarantinedState, metadataValidatingState); e != nil {
					return e
				}
				current = metadataValidatingState
			}
			scan := sharedhttp.ScanVerifiedBuffer(ctx, original, media.Scanner)
			if scan.Verdict == sharedhttp.ScanInfected {
				return reject(scan.Engine, scan.SignatureRevision)
			}
			if scan.Verdict != sharedhttp.ScanClean {
				return fmt.Errorf("metadata_scanner_unavailable")
			}
			production := *store
			production.RasterWorker = media.Worker
			if e = production.Promote(ctx, asset.id, original, decoded.Variants, scan, media.Objects); e != nil {
				return e
			}
			variants := map[string]string{}
			for _, size := range []int{256, 512, 1024} {
				hash := sha256.Sum256(decoded.Variants[size])
				variants[strconv.Itoa(size)] = fmt.Sprintf("approved/%s/%d/%s.png", asset.hash, size, hex.EncodeToString(hash[:]))
			}
			raw, _ := json.Marshal(variants)
			tag, e = store.Pool.Exec(ctx, "UPDATE "+table("asset_details_v2")+" SET variants=$2::jsonb,rejected_until=NULL WHERE asset_id=$1 AND mime=$3 AND width=$4 AND height=$5", asset.id, string(raw), asset.mime, decoded.Width, decoded.Height)
			if e != nil {
				return e
			}
			if tag.RowsAffected() != 1 {
				return fmt.Errorf("metadata_asset_details_conflict")
			}
			return nil
		}()
		if e != nil {
			failures = append(failures, e)
		}
	}
	return errors.Join(failures...)
}

func metadataAccountChannel(cfg config.Config) func(http.Handler) http.Handler {
	key, _ := hex.DecodeString(cfg.UserAssertionPublicKeyHex)
	verify := sharedauth.ServiceRequestVerifier{Issuer: "user", Audience: "metadata", PeerCertSHA256: cfg.UserPeerCertSHA256, Key: ed25519.PublicKey(key), Transport: sharedauth.AssertionTransport{AssertionHeader: sharedauth.IdentityAssertionHeader, SignatureHeader: sharedauth.IdentitySignatureHeader}}
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			body, e := io.ReadAll(http.MaxBytesReader(w, r.Body, 16384))
			if e != nil {
				http.Error(w, "media_channel_unavailable", http.StatusRequestEntityTooLarge)
				return
			}
			r.Body = io.NopCloser(bytes.NewReader(body))
			if e = verify.Authenticate(r, body); e != nil {
				http.Error(w, "media_channel_unavailable", http.StatusForbidden)
				return
			}
			next.ServeHTTP(w, r)
		})
	}
}

func metadataPinnedClient(config *tls.Config, pin string) *http.Client {
	cloned := config.Clone()
	cloned.VerifyConnection = func(state tls.ConnectionState) error {
		if len(state.VerifiedChains) == 0 || len(state.PeerCertificates) == 0 {
			return sharedauth.ErrScopeDenied
		}
		digest := sha256.Sum256(state.PeerCertificates[0].Raw)
		if hex.EncodeToString(digest[:]) != pin {
			return sharedauth.ErrScopeDenied
		}
		return nil
	}
	return &http.Client{Timeout: 2 * time.Second, Transport: &http.Transport{TLSClientConfig: cloned}, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
}

// StartupError tags a Run failure with the operation that failed.
type StartupError struct {
	Op  string
	Err error
}

func (e *StartupError) Error() string { return e.Op + ": " + e.Err.Error() }
func (e *StartupError) Unwrap() error { return e.Err }

// startupStage keeps the innermost operation when err is already tagged.
func startupStage(op string, err error) error {
	var tagged *StartupError
	if errors.As(err, &tagged) {
		return err
	}
	return &StartupError{Op: op, Err: err}
}

var stableErrorCode = regexp.MustCompile(`^[a-z][a-z0-9]*(_[a-z0-9]+)+$`)

// configVariables is the set of environment variable names the metadata
// config reads. Names are public; values never are.
var configVariables = func() map[string]struct{} {
	names := map[string]struct{}{}
	t := reflect.TypeOf(config.Config{})
	for i := 0; i < t.NumField(); i++ {
		if name, _, _ := strings.Cut(t.Field(i).Tag.Get("env"), ","); name != "" {
			names[name] = struct{}{}
		}
	}
	return names
}()

// StartupVariables returns the sorted config variable names an error names.
// Only tokens that are known variable names are kept, so a value quoted in
// the error can never be returned.
func StartupVariables(err error) []string {
	seen := map[string]struct{}{}
	for _, token := range strings.FieldsFunc(err.Error(), func(r rune) bool {
		return (r < 'A' || r > 'Z') && (r < '0' || r > '9') && r != '_'
	}) {
		if _, ok := configVariables[token]; ok {
			seen[token] = struct{}{}
		}
	}
	names := make([]string, 0, len(seen))
	for name := range seen {
		names = append(names, name)
	}
	sort.Strings(names)
	return names
}

// StartupFailure returns the failing operation and the stable snake_case
// error code. Raw messages are never returned: wrapped driver or dial errors
// can carry connection strings or tokens, so they collapse to
// unclassified_failure. A config error without a code is classified as
// required_variable_missing or variable_invalid by the variables it names.
func StartupFailure(err error) (op, code string) {
	op, code = "runtime", "unclassified_failure"
	var tagged *StartupError
	if errors.As(err, &tagged) {
		op = tagged.Op
	}
	for _, line := range strings.Split(err.Error(), "\n") {
		for _, part := range strings.Split(line, ": ") {
			if stableErrorCode.MatchString(part) && part != op {
				return op, part
			}
		}
	}
	if len(StartupVariables(err)) > 0 {
		var unset env.VarIsNotSetError
		var empty env.EmptyVarError
		if errors.As(err, &unset) || errors.As(err, &empty) || strings.Contains(err.Error(), " is required") {
			return op, "required_variable_missing"
		}
		return op, "variable_invalid"
	}
	return op, code
}

// LogStartupFailure logs the operation and stable code of a Run failure.
func LogStartupFailure(logger *slog.Logger, err error) {
	op, code := StartupFailure(err)
	attrs := []any{slog.String("op", op), slog.String("reason", code), slog.String("variables", strings.Join(StartupVariables(err), ","))}
	var mediaErr *metadata.MediaReadinessError
	if errors.As(err, &mediaErr) {
		attrs = append(attrs, slog.String("part", mediaErr.Part), slog.String("step", mediaErr.Step))
	}
	logger.Error("metadata service exited with error", attrs...)
}

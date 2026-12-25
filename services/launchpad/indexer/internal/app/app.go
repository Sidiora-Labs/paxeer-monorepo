// Package app wires the core/indexer service together (config, migrations,
// pgxpool, Redis, chain client, log sources, decoder, store, webhook publisher,
// block + backfill processors, status HTTP, graceful shutdown) and owns its
// lifecycle. Keeping the wiring here (not in main) makes the service testable
// end-to-end against external test servers + httptest RPC.
package app

import (
	"context"
	"crypto/ed25519"
	"crypto/sha256"
	"crypto/tls"
	"crypto/x509"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"math"

	"net/http"
	"net/http/httptest"
	"os"
	"regexp"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/core/indexer/internal/checked"
	"github.com/Sidiora-Technologies/KindleLaunch/core/indexer/internal/kernel"
	"github.com/Sidiora-Technologies/KindleLaunch/core/indexer/internal/preview"
	"github.com/Sidiora-Technologies/KindleLaunch/core/indexer/internal/receipt"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/accounting"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/auth"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/delivery"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/delivery/natsdriver"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/queue"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/secrets"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/storage"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/telemetry"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/ethclient"
	chimiddleware "github.com/go-chi/chi/v5/middleware"
	"github.com/nats-io/nats.go"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	goredis "github.com/redis/go-redis/v9"

	"github.com/Sidiora-Technologies/KindleLaunch/shared/chain"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/chain/nodechoice"
	shareddb "github.com/Sidiora-Technologies/KindleLaunch/shared/db"
	sharedhttp "github.com/Sidiora-Technologies/KindleLaunch/shared/http"
	sharedlog "github.com/Sidiora-Technologies/KindleLaunch/shared/log"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/process"
	sharedredis "github.com/Sidiora-Technologies/KindleLaunch/shared/redis"

	"github.com/Sidiora-Technologies/KindleLaunch/core/indexer/internal/chainreader"
	"github.com/Sidiora-Technologies/KindleLaunch/core/indexer/internal/config"
	"github.com/Sidiora-Technologies/KindleLaunch/core/indexer/internal/decode"
	"github.com/Sidiora-Technologies/KindleLaunch/core/indexer/internal/httpapi"
	"github.com/Sidiora-Technologies/KindleLaunch/core/indexer/internal/migrate"
	"github.com/Sidiora-Technologies/KindleLaunch/core/indexer/internal/processor"
	"github.com/Sidiora-Technologies/KindleLaunch/core/indexer/internal/publisher"
	"github.com/Sidiora-Technologies/KindleLaunch/core/indexer/internal/source"
	"github.com/Sidiora-Technologies/KindleLaunch/core/indexer/internal/store"
)

// App is a fully-wired, ready-to-run indexer service.
type App struct {
	streamStop      context.CancelFunc
	runStop         context.CancelFunc
	workers         *runtimeWorkers
	pauseWorkers    *runtimeWorkers
	canonicalSource *canonicalSourceReadiness
	history         *source.HistoricalSource
	webhook         *delivery.WebhookBridge
	archive         *processor.Archive
	rawArchive      *delivery.Archive
	replay          *processor.ReplayRunner
	lifecycle       lifecycleRuntimeDocument
	transport       *http.Transport
	choiceCancel    context.CancelFunc

	runtimeRPC      *ethclient.Client
	runtimeRPCClose func()
	nats            *nats.Conn
	relay           *delivery.Relay
	secretStop      context.CancelFunc
	tracker         *process.Tracker
	Router          http.Handler
	Processor       *processor.Processor
	Backfill        *processor.Backfill
	Publisher       *publisher.Publisher

	cfg     config.Config
	pool    *pgxpool.Pool
	redis   *goredis.Client
	chain   *chain.Client
	sources *source.Bundle
	logger  *slog.Logger
}

func (a *App) SourceCapacityProviders() source.CapacityProviders {
	if a == nil || a.history == nil || a.history.RPC == nil || a.sources == nil || a.sources.Head == nil || a.Processor == nil || a.pool == nil {
		return source.CapacityProviders{}
	}
	return source.CapacityProviders{Live: a.history.RPC, Historical: a.history, Head: a.sources.Head, Processor: a.Processor, Pool: a.pool}
}

func (p *pauseObservations) configureInventoryCoverage(realm string, batchSource processor.QualifiedBatchSource) {
	recovery, ok := batchSource.(*recoveringQualifiedSource)
	p.inventoryCovered = realm == valueProduction && ok && recovery != nil
}

// New runs migrations and builds every component for the configured run mode.
func New(ctx context.Context, cfg config.Config, logger *slog.Logger) (*App, error) {
	cfgChainIDInt32, conversionErr := checked.Convert[int32](cfg.ChainID)
	if conversionErr != nil {
		return nil, conversionErr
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
	tracker := process.NewTracker()
	var metrics *telemetry.Metrics
	if cfg.NodeEnv == valueProduction {
		var e error
		metrics, e = telemetry.New("indexerd", cfg.RuntimeMetricsEnvironment, cfg.RuntimeZone)
		if e != nil {
			return nil, e
		}
	}
	secretChecks := map[string]sharedhttp.Check{}
	if secretCheck != nil {
		secretChecks["secrets"] = secretCheck
	}

	if cfg.NodeEnv != valueProduction {
		if err := migrate.Up(ctx, cfg.DatabaseURL); err != nil {
			return nil, err
		}
	}

	pool, err := cfg.OpenRuntimePool(ctx, "indexerd", shareddb.PoolOptions{
		MaxConns:         30,
		MaxConnIdleTime:  10 * time.Second,
		ConnectTimeout:   3 * time.Second,
		StatementTimeout: 15 * time.Second,
	})
	if err != nil {
		return nil, err
	}

	defer func() {
		if !secretOwned {
			shareddb.ClosePool(pool)
		}
	}()
	rdb, err := sharedredis.NewClient(cfg.RedisURL)
	if err != nil {
		return nil, err
	}

	defer func() {
		if !secretOwned {
			_ = rdb.Close()
		}
	}()
	choiceCtx, choiceCancel := context.WithCancel(ctx)
	choice := nodechoice.New(cfg.RPCURL, cfg.RPCURLFallback, nodechoice.Options{Logger: logger})
	go choice.Run(choiceCtx)
	// Make the initial committed reads observe the chooser's opening decision.
	// The timeout preserves the legacy first-node startup when the fallback is
	// absent or unavailable.
	openingCtx, openingCancel := context.WithTimeout(ctx, 3*time.Second)
	choice.WaitOpening(openingCtx)
	openingCancel()

	chainClient, err := chain.NewClientWithTransport(ctx, cfg.RPCURL, cfg.RPCURLFallback, choice.Transport(nil))
	if err != nil {
		choiceCancel()
		return nil, err
	}

	defer func() {
		if !secretOwned {
			choiceCancel()
			chainClient.Close()
		}
	}()
	nftReader, err := chainreader.NewNFTReader(chainClient, cfg.PoolRegistryAddress)
	if err != nil {
		return nil, err
	}

	var sources *source.Bundle
	if cfg.NodeEnv == valueProduction {
		sources = &source.Bundle{}
	} else {
		sources, err = source.Create(ctx, cfg, logger)
	}
	if err != nil {
		return nil, err
	}

	defer func() {
		if !secretOwned {
			_ = sources.Close()
		}
	}()
	_, err = publisher.BuildTargets(cfg.WebhookURLs, cfg.WebhookHMACSecret, cfg.WebhookHMACSecrets)
	if err != nil {
		return nil, err
	}

	st := store.New(pool)
	pub := publisher.New(publisher.Options{Logger: logger, Redis: rdb})
	canonicalReadTimeout, err := cfg.CanonicalReadTimeout()
	if err != nil {
		return nil, err
	}

	deps := processor.Deps{
		Source:               sources.Log,
		Head:                 sources.Head,
		Store:                st,
		Publisher:            pub,
		Decoder:              decode.NewDecoder(),
		NFT:                  nftReader,
		EventEmitterAddress:  cfg.EventEmitterAddress,
		ChainID:              cfgChainIDInt32,
		StartBlock:           cfg.IndexerStartBlock,
		BatchSize:            cfg.IndexerBatchSize,
		Concurrency:          cfg.IndexerConcurrency,
		PollInterval:         time.Duration(cfg.IndexerPollIntervalMS) * time.Millisecond,
		CanonicalReadTimeout: canonicalReadTimeout,
		Logger:               logger,
	}
	var runtimeRPC *ethclient.Client
	var runtimeRPCClose func()
	var nc *nats.Conn
	var relay *delivery.Relay
	var lifecycle lifecycleRuntimeDocument
	var history *source.HistoricalSource
	var webhook *delivery.WebhookBridge
	var typedArchive *processor.Archive
	var rawArchive *delivery.Archive
	var replay *processor.ReplayRunner
	var webhookTransport *http.Transport
	workers := newRuntimeWorkers(logger)
	var canonicalSource *canonicalSourceReadiness
	var selectionAuthority *source.SelectionAuthority
	var pauses *pauseObservations
	var pauseWorkers *runtimeWorkers
	status := httpapi.StatusDeps{Mode: httpapi.StatusLegacy}
	var runtimeHead *canonicalRuntimeHead

	defer func() {
		if !secretOwned {
			if canonicalSource != nil {
				canonicalSource.Close()
			}
			workers.Close()
			if pauseWorkers != nil {
				pauseWorkers.Close()
			}
			if history != nil {
				_ = history.Close()
			}
			if webhookTransport != nil {
				webhookTransport.CloseIdleConnections()
			}
		}
	}()
	if cfg.NodeEnv == valueProduction {
		if cfg.IndexerBatchSize < 1 || cfg.IndexerBatchSize > 64 {
			return nil, errors.New("indexer: qualified batch size outside 1..64")
		}
		var doc receiptRuntimeDocument
		if err = config.ReadBoundDocument(cfg.ReceiptConfigFile, cfg.ReceiptConfigSHA256, &doc); err != nil {
			return nil, err
		}
		var d deliveryRuntimeDocument
		if err = config.ReadBoundDocument(cfg.DeliveryConfigFile, cfg.DeliveryConfigSHA256, &d); err != nil {
			return nil, err
		}
		if err = d.validateStatus(); err != nil {
			return nil, err
		}
		if err = d.validateIdentity(); err != nil {
			return nil, err
		}
		archiveTuning, err := cfg.ArchiveTuning()
		if err != nil {
			return nil, err
		}
		runtimeRPC, runtimeRPCClose, err = receipt.NewBoundedRPCClientWithArchive(ctx, cfg.RPCURL, cfg.HistoricalRPCURL, receipt.ArchiveOptions{Concurrency: archiveTuning.Concurrency, AttemptTimeout: archiveTuning.AttemptTimeout, ThrottleBudget: archiveTuning.ThrottleBudget, Transport: choice.Transport})
		if err != nil {
			return nil, err
		}
		defer func() {
			if !secretOwned {
				runtimeRPCClose()
			}
		}()
		var qualified *receipt.RPCQualification
		switch doc.Realm {
		case valueProduction:
			// A pruned node cannot serve the chain-identity anchor forever; once
			// the anchor leaves every source's window, identity is proven by the
			// durable anchor-descended ingestion instead.
			qualified, err = receipt.NewRPCQualificationWithAttestation(ctx, runtimeRPC, doc.Production, func(c context.Context, anchor receipt.BlockAnchor) error {
				return attestDurableAnchor(c, pool, d.CanonicalStreamID, anchor)
			})
		case valuePrivateFixture:
			if cfg.RuntimeProfile != "owned_local" {
				return nil, errors.New("indexer: private fixture requires owned local profile")
			}
			evidence, e := cfg.PrivateFixtureEvidence()
			if e != nil {
				return nil, e
			}
			if evidence.Deployment.DeploymentVersion != doc.PrivateFixture.DeploymentVersion || evidence.Deployment.ActivationHeight != doc.PrivateFixture.ActivationHeight || evidence.GenesisHash != doc.PrivateFixture.GenesisHash.Hex() || len(evidence.Deployment.Roles) != len(doc.PrivateFixture.Roles) || len(evidence.CreationTransactions) != len(doc.PrivateFixture.CreationTransactions) {
				return nil, errors.New("indexer: fixture receipt manifest binding mismatch")
			}
			for role, id := range evidence.Deployment.Roles {
				if doc.PrivateFixture.Roles[role] != id {
					return nil, errors.New("indexer: fixture role binding mismatch")
				}
			}
			for address, tx := range doc.PrivateFixture.CreationTransactions {
				if evidence.CreationTransactions[strings.ToLower(address.Hex())] != strings.ToLower(tx.Hex()) {
					return nil, errors.New("indexer: fixture creation binding mismatch")
				}
			}
			qualified, err = receipt.NewPrivateFixtureRPCQualification(ctx, runtimeRPC, doc.PrivateFixture)
		default:
			return nil, errors.New("indexer: explicit receipt realm required")
		}
		if err != nil {
			return nil, err
		}
		if err = qualified.ConfigureArchiveReads(archiveTuning.Concurrency, archiveTuning.Readahead); err != nil {
			return nil, err
		}
		guard, e := queue.NewEpochGuard("recovery", d.Epoch, d.Region)
		if e != nil {
			return nil, e
		}
		guardedCanonical, e := store.NewLifecycleStore(pool, guard.Assert)
		if e != nil {
			return nil, e
		}
		guardedCanonical.SetLeaseLogger(logger)
		st = guardedCanonical
		deps.Store = guardedCanonical
		durable, e := delivery.NewStoreWithEpochGuard(pool, d.Schema, d.Policy, guard.Assert)
		if e != nil {
			return nil, e
		}
		status.Mode = httpapi.StatusCanonical
		status.Delivery = durable
		status.CanonicalStreamID = d.CanonicalStreamID
		status.MaxDeliveryLag = time.Duration(d.MaxDeliveryLagMS) * time.Millisecond
		if policy := d.DeadLetters; policy != nil {
			status.DeadLetters = httpapi.AuditedDeadLetters{Logger: logger, DB: pool, DeliverySchema: d.Schema, SecuritySchema: policy.SecuritySchema, Audience: policy.Audience, PolicyVersion: policy.PolicyVersion, Verifier: policy.verifier()}
		}
		partitions, e := delivery.NewPartitionStore(pool, d.Schema)
		if e != nil {
			return nil, e
		}
		if e = config.ReadBoundDocument(cfg.LifecycleConfigFile, cfg.LifecycleConfigSHA256, &lifecycle); e != nil {
			return nil, e
		}
		if e = lifecycle.validate(d, cfg); e != nil {
			return nil, e
		}
		provider, e := secrets.NewChecked(secrets.Options{Provider: secrets.ProviderType(cfg.SecretsProvider), CacheTTL: 0})
		if e != nil {
			return nil, e
		}
		lifecycleSecrets := map[string]string{}
		lifecycle.logEndpointReferences(logger)
		for endpoint, reference := range lifecycle.EndpointSecretReferences {
			value, e := provider.GetRequired(ctx, reference)
			if e != nil {
				return nil, fmt.Errorf("indexer: committed endpoint secret unavailable: %s", endpoint)
			}
			lifecycle.Committed.Endpoints[endpoint] = value
			lifecycleSecrets[reference] = value
		}
		secretChecks["lifecycle_secrets"] = func(c context.Context) error {
			for reference, original := range lifecycleSecrets {
				current, e := provider.GetRequired(c, reference)
				if e != nil {
					return errors.New("indexer: lifecycle secret unavailable")
				}
				if current != original {
					return errors.New("indexer: lifecycle secret rotated; restart required")
				}
			}
			return nil
		}
		if lifecycle.Committed.GenesisHash != doc.Production.GenesisHash && doc.Realm == valueProduction || lifecycle.Committed.GenesisHash != doc.PrivateFixture.GenesisHash && doc.Realm == valuePrivateFixture {
			return nil, errors.New("indexer: committed provider genesis disagrees with receipt authority")
		}
		if doc.Realm == valueProduction {
			if e = bindRuntimeAnchor(&lifecycle, doc.Production); e != nil {
				return nil, e
			}
			if lifecycle.Committed.Anchor != nil {
				anchor := receipt.BlockAnchor{Height: lifecycle.Committed.Anchor.Height, Hash: lifecycle.Committed.Anchor.Hash}
				if _, pinned := lifecycle.Committed.Endpoints[historicalEndpointID]; pinned {
					return nil, errors.New("indexer: historical endpoint id is reserved")
				}
				if cfg.HistoricalRPCURL != "" {
					if lifecycle.Committed.HistoricalEndpoints == nil {
						lifecycle.Committed.HistoricalEndpoints = map[string]string{}
					}
					lifecycle.Committed.HistoricalEndpoints[historicalEndpointID] = cfg.HistoricalRPCURL
				}
				lifecycle.Committed.AnchorAttested = attestDurableAnchor(ctx, pool, d.CanonicalStreamID, anchor) == nil
			}
		}
		lifecycle.Committed.HistoricalConcurrency = archiveTuning.Concurrency
		lifecycle.Committed.HistoricalReadahead = archiveTuning.Readahead
		lifecycle.Committed.HistoricalAttemptTimeout = archiveTuning.AttemptTimeout
		lifecycle.Committed.Transport = choice.Transport
		if len(lifecycle.SourceSelectionKeys) > 0 {
			selectionAuthority, e = source.NewSelectionAuthority(d.CanonicalStreamID, lifecycle.SourceSelectionKeys)
			if e != nil {
				return nil, e
			}
			lifecycle.Committed.SelectionAuthority = selectionAuthority
		}
		history, e = source.CreateHistorical(ctx, lifecycle.Committed, cfg.PaxscanDatabaseURL, lifecycle.Explorer)
		if e != nil {
			return nil, e
		}
		workers.AddPeriodic("source_recovery", 5*time.Second, false, history.RPC.RecoverEndpoints)
		if e = seedCanonicalWatermark(ctx, pool, d.CanonicalStreamID, lifecycle); e != nil {
			return nil, e
		}
		watermark, e := st.GetCanonicalWatermark(ctx, 125, d.CanonicalStreamID)
		if e != nil {
			return nil, fmt.Errorf("indexer: source-issued canonical bootstrap checkpoint unavailable: %w", e)
		}
		var durableHeight atomic.Uint64
		watermarkUint64, conversionErr := checked.Convert[uint64](watermark)
		if conversionErr != nil {
			return nil, conversionErr
		}
		durableHeight.Store(watermarkUint64)
		choice.SetCommittedHeight(durableHeight.Load)
		runtimeHead = &canonicalRuntimeHead{source: history.RPC, store: st, stream: d.CanonicalStreamID, height: &durableHeight}
		deps.Head = runtimeHead
		deps.Source = history.RPC
		sources.Log = history
		sources.Head = deps.Head
		if e = startCanonicalHead(ctx, pool, runtimeHead, watermark, lifecycle, time.Second, 15*time.Second); e != nil {
			return nil, e
		}
		var historicalQualified processor.QualifiedBatchSource = &source.HistoricalQualifiedSource{History: history, Authority: qualified, DurableHeight: durableHeight.Load}
		var liveQualified processor.QualifiedBatchSource = &source.LiveQualifiedSource{RPC: history.RPC, Authority: qualified, DurableHeight: durableHeight.Load, PriorHash: func(c context.Context, height uint64) (common.Hash, error) {
			return durableBlockHash(c, pool, d.CanonicalStreamID, height, lifecycle)
		}}
		deps.Reserves = qualified
		discoveredEpochs := qualified.DiscoveredEpochs
		if doc.Realm == valueProduction {
			inventory := postgresMarketInventory{pool: pool}
			newAuthority := func(c context.Context) (*receipt.RPCQualification, error) {
				a, e := receipt.NewRPCQualificationWithAttestation(c, runtimeRPC, doc.Production, func(c context.Context, anchor receipt.BlockAnchor) error {
					return attestDurableAnchor(c, pool, d.CanonicalStreamID, anchor)
				})
				if e != nil {
					return nil, e
				}
				// Each range owns this authority; keep background readahead on the durable source.
				if e = a.ConfigureArchiveReads(archiveTuning.Concurrency, -1); e != nil {
					return nil, e
				}
				return a, nil
			}
			reserves := &recoveringReserveReader{inventory: inventory, newAuthority: newAuthority}
			recovery := recoveringQualifiedSource{reserves: reserves, inventory: inventory, client: runtimeRPC, newAuthority: newAuthority, history: history, durableHeight: durableHeight.Load, blockIdentity: doc.Production.BlockIdentity, priorHash: func(c context.Context, height uint64) (common.Hash, error) {
				return durableBlockHash(c, pool, d.CanonicalStreamID, height, lifecycle)
			}}
			liveQualified = &recovery
			historicalRecovery := recovery
			historicalRecovery.historical = true
			historicalRecovery.reserves = nil
			historicalQualified = &historicalRecovery
			deps.Reserves = reserves
			discoveredEpochs = reserves.DiscoveredEpochs
		}
		deps.Quarantine = &processor.QuarantinePolicy{Registry: qualified.Registry(), SourceStream: d.CanonicalStreamID, OptionalEmitterTopics: lifecycle.OptionalEmitterTopics}
		authorize := func(c context.Context, action string) error {
			scope, ok := lifecycle.Operations[action]
			if !ok {
				return errors.New("indexer: private operation has no issued authorization")
			}
			return authorizeRuntimeOperation(c, pool, scope)
		}
		var stager *publisher.DurableStager
		if len(lifecycle.Webhooks.Targets) > 0 {
			webhookTransport, e = runtimeWebhookTransport(lifecycle.Webhooks)
			if e != nil {
				return nil, e
			}
			webhook, e = delivery.NewWebhookBridge(durable, lifecycle.Webhooks.Targets, &http.Client{Transport: webhookTransport}, provider, authorize, d.Owner, time.Duration(lifecycle.Webhooks.LeaseMS)*time.Millisecond, time.Duration(lifecycle.Webhooks.TimeoutMS)*time.Millisecond, time.Duration(lifecycle.Webhooks.RetryMS)*time.Millisecond, lifecycle.Webhooks.MaxAttempts)
			if e != nil {
				return nil, e
			}
			stager, e = publisher.NewDurableStagerWithWebhook(durable, d.DeploymentID, d.Subjects, webhook, lifecycle.Webhooks.Generation)
		} else {
			stager, e = publisher.NewDurableStager(durable, d.DeploymentID, d.Subjects)
		}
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
		secretChecks["broker"] = func(c context.Context) error {
			if err := c.Err(); err != nil {
				return err
			}
			if !nc.IsConnected() {
				return errors.New("indexer: durable broker disconnected")
			}
			return nil
		}
		brokerPublisher, e := natsdriver.NewPublisher(nc, d.Stream)
		if e != nil {
			return nil, e
		}
		var persistentPublisher delivery.PersistentPublisher = brokerPublisher
		if cfg.FixturePubAckBarrier != "" {
			if cfg.RuntimeProfile != "owned_local" || doc.Realm != valuePrivateFixture {
				return nil, errors.New("indexer: fixture barrier forbidden")
			}
			persistentPublisher = fixturePublishBarrier{Publisher: brokerPublisher, Path: cfg.FixturePubAckBarrier}
		}
		relay = &delivery.Relay{Store: durable, Publisher: persistentPublisher, Owner: d.Owner, Batch: 32, LeaseDuration: 30 * time.Second, PublishTimeout: 5 * time.Second, RetryDelay: time.Second, MaxAttempts: 5, Optimized: true}
		replay = &processor.ReplayRunner{Store: st, Source: historicalQualified, Deliveries: durable, Owner: d.Owner, DeliverySchema: d.Schema, BatchSize: lifecycle.ReplayBatchSize, ReadTimeout: canonicalReadTimeout}
		if lifecycle.Archive.Enabled {
			catalog := doc.Production.CatalogJSON
			if doc.Realm == valuePrivateFixture {
				catalog = doc.PrivateFixture.CatalogJSON
			}
			binary, e := runtimeBinaryDigest()
			if e != nil {
				return nil, e
			}
			if lifecycle.Archive.DecoderDigest != binary || lifecycle.Archive.CodeDigest != binary || lifecycle.Archive.ABIDigest != delivery.Hash(catalog) {
				return nil, errors.New("indexer: archive provenance pins do not match actual executable and qualified ABI catalog")
			}
			access, e := provider.GetRequired(ctx, lifecycle.Archive.AccessKeyReference)
			if e != nil {
				return nil, errors.New("indexer: archive access key unavailable")
			}
			secret, e := provider.GetRequired(ctx, lifecycle.Archive.SecretKeyReference)
			if e != nil {
				return nil, errors.New("indexer: archive secret key unavailable")
			}
			lifecycleSecrets[lifecycle.Archive.AccessKeyReference] = access
			lifecycleSecrets[lifecycle.Archive.SecretKeyReference] = secret
			objects, e := storage.New(ctx, storage.Config{Endpoint: lifecycle.Archive.Endpoint, Region: lifecycle.Archive.Region, Bucket: lifecycle.Archive.Bucket, AccessKeyID: access, SecretAccessKey: secret})
			if e != nil {
				return nil, e
			}
			typedArchive = &processor.Archive{Store: st, Objects: objects, Source: historicalQualified}
			replay.Archive = typedArchive
			rawArchive, e = delivery.NewArchive(durable, objects, lifecycle.Archive.Prefix, d.CanonicalStreamID, d.DeploymentID, lifecycle.Archive.DecoderDigest, lifecycle.Archive.ABIDigest, lifecycle.Archive.CodeDigest)
			if e != nil {
				return nil, e
			}
			secretChecks["archive"] = func(c context.Context) error {
				info, e := objects.Head(c, lifecycle.Archive.ReadinessObject)
				if e != nil {
					return e
				}
				if info.Size != lifecycle.Archive.ReadinessObjectBytes {
					return errors.New("indexer: archive readiness object mismatch")
				}
				return nil
			}
		}
		webhookBudget, e := delivery.NewWorkBudget(lifecycle.WorkConcurrency, lifecycle.EventsPerSecond, lifecycle.WorkBurst)
		if e != nil {
			return nil, e
		}
		if webhook != nil {
			workers.AddPeriodic("webhooks", time.Duration(lifecycle.Webhooks.PollMS)*time.Millisecond, false, func(c context.Context) error { return webhook.RunOnceWithBudget(c, webhookBudget) })
		}
		replaySlots := make(chan struct{}, lifecycle.WorkConcurrency)
		for index, request := range lifecycle.ReplayRequests {
			request := request
			workers.AddOnce(fmt.Sprintf("replay_%d", index), func(c context.Context) error {
				return withRuntimeSlot(c, replaySlots, func() error { return replay.Run(c, request) })
			})
		}
		for index, rebuild := range lifecycle.Rebuilds {
			rebuild := rebuild
			projector, e := processor.NewGenerationReplayProjection(replay, rebuild.Request)
			if e != nil {
				return nil, e
			}
			rebuildBudget, e := delivery.NewWorkBudget(lifecycle.WorkConcurrency, lifecycle.EventsPerSecond, lifecycle.WorkBurst)
			if e != nil {
				return nil, e
			}
			engine, e := delivery.NewReplayEngine(rawArchive, rebuild.ConsumerID, rebuild.Request.Generation, d.Owner, projector, authorize, 30*time.Second)
			if e != nil {
				return nil, e
			}
			workers.AddOnce(fmt.Sprintf("rebuild_%d", index), func(c context.Context) error {
				return engine.Rebuild(c, rebuild.ManifestDigest, rebuildBudget, rebuild.Promote, rebuild.ExpectedAliasRevision)
			})
		}
		if typedArchive != nil {
			workers.AddPeriodic("archive", time.Duration(lifecycle.Archive.PollMS)*time.Millisecond, true, func(c context.Context) error {
				return captureArchiveBatch(c, pool, st, typedArchive, rawArchive, lifecycle.Archive, d.CanonicalStreamID)
			})
		}
		if cfg.IndexerMode == config.ModeBackfill {
			request := lifecycle.BackfillRequest
			if request == nil && len(lifecycle.BackfillRequests) == 0 {
				return nil, errors.New("indexer: authorized backfill request unavailable")
			}
			deps.HistoricalReplay = replay
			deps.HistoricalRequest = request
			deps.HistoricalRequests = lifecycle.BackfillRequests
		}
		pauses = &pauseObservations{pool: pool, rpc: runtimeRPC, stream: d.CanonicalStreamID, epochs: lifecycle.Committed.Epochs, discoveredEpochs: discoveredEpochs}
		pauses.configureInventoryCoverage(doc.Realm, liveQualified)
		pauseWorkers = newRuntimeWorkers(logger)
		pauseWorkers.AddPeriodic("pause_observations", time.Second, false, pauses.refresh)
		secretChecks["workers"] = workers.Ready
		canonicalSource = newCanonicalSourceReadiness(st, pool, history.RPC, d.CanonicalStreamID, lifecycle, time.Now, logger)
		secretChecks["canonical_source"] = canonicalSource.Ready
		if cfg.IndexerMode != config.ModeBackfill {
			canonicalSource.Start(ctx)
		}
		deps.QualifiedBatchSource = liveQualified
		deps.CanonicalOwner = d.Owner
		deps.CanonicalStreamID = d.CanonicalStreamID
		deps.AccountingPartitions = partitions
		deps.Durable = stager
		deps.AccountingProjectionVersion = d.ProjectionVersion
		deps.InventoryGeneration = d.Generation
		deps.InventoryProjectionVersion = d.InventoryProjectionVersion
		deps.LegacyProjection = doc.Realm == valueProduction
	}
	overlay := configureStream(cfg.EventEmitterAddress, &deps, logger)
	proc := processor.New(deps)
	if cfg.NodeEnv == valueProduction {
		secretChecks["ingestion"] = proc.Ready
	}
	backfill := processor.NewBackfill(proc, cfg.BackfillFromBlock, cfg.BackfillBatchSize)

	router := sharedhttp.NewRouter(sharedhttp.ServerOptions{
		CORSOrigins: cfg.CORSAllowedOrigins,
		Health: sharedhttp.HealthDeps{
			Custom: secretChecks,
			State:  tracker.Ready,
			DB:     func(c context.Context) error { return cfg.CheckRuntimeSchema(c, pool) },
			Redis:  func(c context.Context) error { return rdb.Ping(c).Err() },
		},
	})
	status.Store, status.ChainID, status.Publisher, status.StartTime = st, cfgChainIDInt32, pub, time.Now()
	status.Logger = logger
	if runtimeHead != nil {
		status.Progress = runtimeIngestionProgress(proc, runtimeHead)
	}
	httpapi.RegisterStatus(router, status)
	if overlay != nil && os.Getenv("KERNEL_STREAM_SHADOW") == "false" {
		overlay.EnableDisplay()
		router.Handle("/internal/trade-preview", overlay)
	}

	router.Handle("/internal/ranking-evidence", pauses)
	if selectionAuthority != nil {
		router.Handle("/internal/source-selection", selectionAuthority.HandlerWithLogger(history.RPC, logger))
	}
	if metrics != nil {
		router.Handle("/metrics", proc.MetricsHandler(metrics))
	}
	if err := tracker.SetReady(); err != nil {
		return nil, err
	}
	var streamStop context.CancelFunc
	if overlay != nil {
		var streamCtx context.Context
		streamCtx, streamStop = context.WithCancel(ctx)
		go overlay.Run(streamCtx, kernel.Reader{URL: os.Getenv("KERNEL_STREAM_URL"), Token: os.Getenv("KERNEL_STREAM_TOKEN")})
	}
	secretOwned = true
	return &App{workers: workers, pauseWorkers: pauseWorkers, canonicalSource: canonicalSource, history: history, webhook: webhook, archive: typedArchive, rawArchive: rawArchive, replay: replay, lifecycle: lifecycle, transport: webhookTransport, choiceCancel: choiceCancel, secretStop: secretStop, tracker: tracker,
		runtimeRPC: runtimeRPC, runtimeRPCClose: runtimeRPCClose, nats: nc, relay: relay, streamStop: streamStop,
		Router:    runtimeHandlerWithIngestionState(tracker, router, metrics, proc.LeaseState),
		Processor: proc,
		Backfill:  backfill,
		Publisher: pub,
		cfg:       cfg,
		pool:      pool,
		redis:     rdb,
		chain:     chainClient,
		sources:   sources,
		logger:    logger,
	}, nil
}

func configureStream(emitter string, deps *processor.Deps, logger *slog.Logger) *preview.Overlay {
	if os.Getenv("KERNEL_STREAM_URL") == "" || deps.QualifiedBatchSource == nil {
		return nil
	}
	overlay := preview.New(emitter, logger)
	deps.AfterCommit = overlay.Commit
	return overlay
}

// Close releases all resources.
func (a *App) Close() {
	if a.choiceCancel != nil {
		a.choiceCancel()
	}
	if a.streamStop != nil {
		a.streamStop()
	}
	drain, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	if a.runStop != nil {
		a.runStop()
	}
	if a.canonicalSource != nil {
		a.canonicalSource.Close()
	}
	if a.workers != nil {
		a.workers.Stop()
	}
	if a.pauseWorkers != nil {
		a.pauseWorkers.Stop()
	}
	if a.tracker != nil {
		if err := a.tracker.Drain(drain); err != nil && a.logger != nil {
			a.logger.Error("indexer in-flight drain failed", slog.Any("error", err))
		}
	}
	if a.workers != nil {
		a.workers.CloseContext(drain)
	}
	if a.pauseWorkers != nil {
		a.pauseWorkers.CloseContext(drain)
	}
	if a.history != nil {
		_ = a.history.Close()
	}
	if a.transport != nil {
		a.transport.CloseIdleConnections()
	}
	if a.nats != nil {
		a.nats.Close()
	}
	if a.runtimeRPCClose != nil {
		a.runtimeRPCClose()
	} else if a.runtimeRPC != nil {
		a.runtimeRPC.Close()
	}
	if a.secretStop != nil {
		a.secretStop()
	}
	_ = a.sources.Close()
	a.chain.Close()
	shareddb.ClosePool(a.pool)
	if err := a.redis.Close(); err != nil && a.logger != nil {
		a.logger.Warn("redis close", slog.String("err", err.Error()))
	}
}

// Run loads config, builds the App, serves the status HTTP server, runs the
// configured mode (backfill then live, or live directly), and blocks until ctx
// is cancelled or a signal arrives, then drains gracefully.
func Run(parent context.Context) error {
	cfg, err := config.Load()
	if err != nil {
		return err
	}
	logger := sharedlog.New(valueIndexer, cfg.LogLevel)
	logger.Info("starting indexer service",
		slog.String("mode", cfg.IndexerMode), slog.String("logSource", cfg.IndexerLogSource))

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
	app.runStop = cancel
	defer app.Close()

	srv := &http.Server{
		Addr:              fmt.Sprintf("%s:%d", cfg.BindAddress, cfg.Port),
		Handler:           app.Router,
		ConnState:         app.tracker.ConnState,
		ReadHeaderTimeout: 10 * time.Second,
	}
	defer func() { _ = srv.Close() }()
	serveErr := make(chan error, 2)
	go func() {
		logger.Info("http server listening", slog.Int("port", cfg.Port))
		if err := startup.Serve(srv); err != nil && !errors.Is(err, http.ErrServerClosed) {
			serveErr <- err
			cancel()
		}
	}()

	if err = app.workers.Start(ctx); err != nil {
		return err
	}
	if app.pauseWorkers != nil {
		if err = app.pauseWorkers.Start(ctx); err != nil {
			return err
		}
	}
	if app.relay != nil {
		go func() {
			release, e := app.tracker.Acquire()
			if e != nil {
				return
			}
			defer release()
			// Transient relay failures are retried with backoff inside the loop;
			// it returns an error only when the process must end.
			if e := runRelayLoop(ctx, app.relay, systemRelayClock{}, logger); e != nil {
				serveErr <- fmt.Errorf("indexer: durable relay: %w", e)
				app.tracker.BeginDrain()
				cancel()
			}
		}()
	}
	// Backfill mode: run the historical replay first.
	if cfg.IndexerMode == config.ModeBackfill {
		if err := app.Backfill.Run(ctx); err != nil {
			return err
		}
		if cfg.BackfillOnly {
			logger.Info("backfill complete — BACKFILL_ONLY=true, exiting")
			if err := shutdownServer(ctx, srv); err != nil {
				logger.Warn("graceful shutdown error", slog.Any("err", err))
			}
			return firstNonShutdownErr(serveErr)
		}
		logger.Info("backfill complete — transitioning to live mode")
		if app.canonicalSource != nil {
			app.canonicalSource.Start(ctx)
		}
	}

	procErr := make(chan error, 1)
	go func() {
		release, e := app.tracker.Acquire()
		if e != nil {
			procErr <- e
			return
		}
		defer release()
		e = app.Processor.Run(ctx)
		procErr <- e
		if e != nil && !errors.Is(e, context.Canceled) {
			app.tracker.BeginDrain()
			cancel()
		}
	}()

	shutErr := process.Run(ctx, process.Options{Tracker: app.tracker,
		Logger:     logger,
		OnShutdown: func(sctx context.Context) error { cancel(); return srv.Shutdown(sctx) },
	})

	cancel()
	app.Publisher.Disconnect()

	select {
	case err := <-serveErr:
		return err
	default:
	}
	select {
	case err := <-serveErr:
		return err
	case err := <-procErr:
		if err != nil && !errors.Is(err, context.Canceled) {
			return err
		}
		return shutErr
	default:
		return shutErr
	}
}

func shutdownServer(ctx context.Context, srv *http.Server) error {
	sctx, scancel := context.WithTimeout(ctx, 10*time.Second)
	defer scancel()
	return srv.Shutdown(sctx)
}

func firstNonShutdownErr(serveErr <-chan error) error {
	select {
	case err := <-serveErr:
		return err
	default:
		return nil
	}
}

func runtimeHandler(tracker *process.Tracker, next http.Handler, metrics *telemetry.Metrics) http.Handler {
	return runtimeHandlerWithIngestionState(tracker, next, metrics, nil)
}

func runtimeHandlerWithIngestionState(tracker *process.Tracker, next http.Handler, metrics *telemetry.Metrics, ingestionState func() string) http.Handler {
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
			if r.URL.Path == "/health/ready" && r.Method == http.MethodGet && ingestionState != nil {
				writeReadinessWithIngestionState(w, r, next, ingestionState)
				return
			}
			next.ServeHTTP(w, r)
			return
		}
		tracked.ServeHTTP(w, r)
	})
}

func writeReadinessWithIngestionState(w http.ResponseWriter, r *http.Request, next http.Handler, ingestionState func() string) {
	recorded := httptest.NewRecorder()
	next.ServeHTTP(recorded, r)
	state := ingestionState()
	if state == "standby" {
		var body struct {
			Status string            `json:"status"`
			Checks map[string]string `json:"checks"`
		}
		if err := json.Unmarshal(recorded.Body.Bytes(), &body); err == nil && body.Checks != nil {
			if body.Checks["ingestion"] == "ok" {
				body.Checks["ingestion"] = "standby"
			}
			payload, err := json.Marshal(body)
			if err == nil {
				for key, values := range recorded.Header() {
					w.Header()[key] = values
				}
				w.Header().Set("Content-Type", "application/json")
				w.WriteHeader(recorded.Code)
				_, _ = w.Write(payload)
				return
			}
		}
	}
	for key, values := range recorded.Header() {
		w.Header()[key] = values
	}
	w.WriteHeader(recorded.Code)
	_, _ = w.Write(recorded.Body.Bytes())
}

type receiptRuntimeDocument struct {
	Realm          string                           `json:"realm"`
	Production     receipt.RPCOptions               `json:"production"`
	PrivateFixture receipt.PrivateFixtureRPCOptions `json:"privateFixture"`
}
type deliveryRuntimeDocument struct {
	MaxDeliveryLagMS           int64                 `json:"maxDeliveryLagMs"`
	DeadLetters                *DeadLetterParameters `json:"deadLetters,omitempty"`
	Schema                     string                `json:"schema"`
	Owner                      string                `json:"owner"`
	Epoch                      int64                 `json:"epoch"`
	Region                     string                `json:"region"`
	Stream                     string                `json:"stream"`
	CanonicalStreamID          string                `json:"canonicalStreamId"`
	DeploymentID               string                `json:"deploymentId"`
	ProjectionVersion          string                `json:"projectionVersion"`
	InventoryProjectionVersion string                `json:"inventoryProjectionVersion"`
	Generation                 string                `json:"generation"`
	Policy                     delivery.Policy       `json:"policy"`
	Subjects                   map[string]string     `json:"subjects"`
}

func (d deliveryRuntimeDocument) validateIdentity() error {
	if d.Schema != valueIndexer || d.Owner == "" || d.CanonicalStreamID == "" || d.ProjectionVersion == "" || !delivery.ValidDeploymentVersion(d.DeploymentID) {
		return errors.New("indexer: incomplete durable source configuration")
	}
	return nil
}

func (d deliveryRuntimeDocument) validateStatus() error {
	if d.MaxDeliveryLagMS <= 0 || d.MaxDeliveryLagMS > math.MaxInt64/int64(time.Millisecond) {
		return errors.New("indexer: explicit positive bounded delivery lag budget required")
	}
	if d.DeadLetters != nil {
		return d.DeadLetters.validate()
	}
	return nil
}

func (p DeadLetterParameters) verifier() auth.ServiceAssertionVerifier {
	return auth.ServiceAssertionVerifier{Transport: auth.AssertionTransport{AssertionHeader: p.AssertionHeader, SignatureHeader: p.SignatureHeader}, Issuer: p.Issuer, Audience: p.Audience, PeerCertSHA256: p.PeerCertSHA256, Key: append(ed25519.PublicKey(nil), p.PublicKey...)}
}

var statusSchema = regexp.MustCompile(`^[a-z][a-z0-9_]{0,62}$`)
var statusToken = regexp.MustCompile(`^[A-Za-z0-9_-]{1,128}$`)
var statusDigest = regexp.MustCompile(`^[0-9a-f]{64}$`)
var statusHeader = regexp.MustCompile(`^[!#$%&'*+.^_` + "`" + `|~0-9A-Za-z-]{1,128}$`)

func (p DeadLetterParameters) validate() error {
	if !statusSchema.MatchString(p.SecuritySchema) || !statusToken.MatchString(p.Audience) || !statusToken.MatchString(p.Issuer) || !statusToken.MatchString(p.PolicyVersion) || !statusDigest.MatchString(p.PeerCertSHA256) || len(p.PublicKey) != ed25519.PublicKeySize || !statusHeader.MatchString(p.AssertionHeader) || !statusHeader.MatchString(p.SignatureHeader) || strings.EqualFold(p.AssertionHeader, p.SignatureHeader) || strings.EqualFold(p.AssertionHeader, "X-Request-ID") || strings.EqualFold(p.SignatureHeader, "X-Request-ID") {
		return errors.New("indexer: incomplete or invalid dead-letter policy")
	}
	return nil
}

var inventoryToken = regexp.MustCompile(`^[A-Za-z0-9_-]{1,128}$`)

// validateInventory binds inventory enrichment as one unit: a generation needs
// the inventory projection version and the accounting.inventory.v1 policy and
// subject mapping, and none of them may appear without a generation, so a
// partially enabled document fails at boot instead of at the first fill.
func (d deliveryRuntimeDocument) validateInventory() error {
	subject := accounting.InventorySubject
	approved := d.Policy.Subjects[subject] || d.Policy.EventTypes[subject] || d.Subjects[subject] != ""
	if d.Generation == "" {
		if d.InventoryProjectionVersion != "" || approved {
			return errors.New("indexer: inventory publication requires an inventory generation")
		}
		return nil
	}
	if !inventoryToken.MatchString(d.Generation) || d.InventoryProjectionVersion == "" || len(d.InventoryProjectionVersion) > 128 || d.InventoryProjectionVersion == d.ProjectionVersion {
		return errors.New("indexer: bounded inventory generation and distinct projection version required")
	}
	if !d.Policy.Subjects[subject] || !d.Policy.EventTypes[subject] || d.Subjects[subject] != subject {
		return errors.New("indexer: inventory delivery policy unavailable")
	}
	return nil
}

type fixturePublishBarrier struct {
	Publisher delivery.PersistentPublisher
	Path      string
}

func (b fixturePublishBarrier) Publish(ctx context.Context, subject, eventID string, wire []byte) (delivery.PersistenceAck, error) {
	ack, err := b.Publisher.Publish(ctx, subject, eventID, wire)
	if err != nil {
		return ack, err
	}
	marker, err := os.OpenFile(b.Path+".reached", os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
	if err != nil {
		return ack, err
	}
	_, err = fmt.Fprintf(marker, "%s %s %d\n", eventID, ack.Stream, ack.Sequence)
	closeErr := marker.Close()
	if err != nil {
		return ack, err
	}
	if closeErr != nil {
		return ack, closeErr
	}
	ticker := time.NewTicker(10 * time.Millisecond)
	defer ticker.Stop()
	for {
		if info, e := os.Lstat(b.Path + ".release"); e == nil {
			if !info.Mode().IsRegular() {
				return ack, errors.New("fixture barrier release invalid")
			}
			return ack, nil
		} else if !os.IsNotExist(e) {
			return ack, e
		}
		select {
		case <-ctx.Done():
			return ack, ctx.Err()
		case <-ticker.C:
		}
	}
}

type lifecycleWebhookDocument struct {
	Targets                                          []delivery.WebhookTarget `json:"targets"`
	Generation                                       string                   `json:"generation"`
	LeaseMS, TimeoutMS, RetryMS, PollMS, MaxAttempts int
	CAFile, CASHA256                                 string
}
type lifecycleArchiveDocument struct {
	Enabled                                                                  bool `json:"enabled"`
	Endpoint, Region, Bucket, Prefix, AccessKeyReference, SecretKeyReference string
	DecoderDigest, ABIDigest, CodeDigest                                     string
	ReadinessObject                                                          string
	ReadinessObjectBytes                                                     int64
	FromHeight                                                               int64
	BatchBlocks, PollMS                                                      int
}
type lifecycleRebuildDocument struct {
	ConsumerID, ManifestDigest string
	Request                    store.ReplayRequest
	Promote                    bool
	ExpectedAliasRevision      int64
}
type lifecycleRuntimeDocument struct {
	Version                    int                                       `json:"version"`
	Committed                  source.CommittedOptions                   `json:"committed"`
	SourceSelectionKeys        map[string][]byte                         `json:"sourceSelectionKeys,omitempty"`
	EndpointSecretReferences   map[string]string                         `json:"endpointSecretReferences"`
	Explorer                   *source.CommittedPaxscanOptions           `json:"explorer,omitempty"`
	OptionalEmitterTopics      map[string]processor.OptionalFamilyPolicy `json:"optionalEmitterTopics"`
	Webhooks                   lifecycleWebhookDocument                  `json:"webhooks"`
	Archive                    lifecycleArchiveDocument                  `json:"archive"`
	ReplayBatchSize            int                                       `json:"replayBatchSize"`
	WorkConcurrency, WorkBurst int
	EventsPerSecond            float64
	ReplayRequests             []store.ReplayRequest           `json:"replayRequests"`
	BackfillRequest            *store.ReplayRequest            `json:"backfillRequest,omitempty"`
	BackfillRequests           []store.ReplayRequest           `json:"backfillRequests,omitempty"`
	Rebuilds                   []lifecycleRebuildDocument      `json:"rebuilds"`
	Operations                 map[string]store.OperationScope `json:"operations"`
	InitialCheckpointHeight    int64
	InitialCheckpointHash      string
}

func (d *lifecycleRuntimeDocument) validate(deliveryDoc deliveryRuntimeDocument, cfg config.Config) error {
	if cfg.ChainID != 125 {
		return errors.New("indexer: lifecycle chain authority must be 125")
	}
	if d.Version != 2 || d.ReplayBatchSize < 1 || d.ReplayBatchSize > 64 || len(d.ReplayRequests) > 16 || len(d.Rebuilds) > 16 || len(d.OptionalEmitterTopics) > 4096 || len(d.EndpointSecretReferences) > 8 || d.InitialCheckpointHeight < 0 || len(d.InitialCheckpointHash) != 66 {
		return errors.New("indexer: bounded version2 lifecycle configuration required")
	}
	if d.Committed.Endpoints == nil {
		d.Committed.Endpoints = map[string]string{}
	}
	if d.Explorer != nil && d.Explorer.RPC != nil {
		return errors.New("indexer: explorer RPC provider must be constructed locally")
	}
	if deliveryDoc.Subjects[publisher.CanonicalCreationEventType] != publisher.CanonicalCreationSubject || !deliveryDoc.Policy.Subjects[publisher.CanonicalCreationSubject] || !deliveryDoc.Policy.EventTypes[publisher.CanonicalCreationEventType] {
		return errors.New("indexer: canonical creation delivery policy unavailable")
	}
	if !deliveryDoc.Policy.Subjects[processor.ReplaySubjectV2] || !deliveryDoc.Policy.EventTypes[processor.ReplaySubjectV2] {
		return errors.New("indexer: version2 replay subject policy unavailable")
	}
	if err := deliveryDoc.validateInventory(); err != nil {
		return err
	}
	if cfg.IndexerMode == config.ModeBackfill && (d.BackfillRequest == nil && len(d.BackfillRequests) == 0 || cfg.BackfillBatchSize < 1 || cfg.BackfillBatchSize > 64) {
		return errors.New("indexer: explicit bounded authorized backfill configuration required")
	}
	if len(d.BackfillRequests) > 16 || d.BackfillRequest != nil && len(d.BackfillRequests) > 0 {
		return errors.New("indexer: bounded exclusive backfill request sources required")
	}
	for i, request := range d.BackfillRequests {
		if err := store.ValidateReplayRequest(request); err != nil {
			return err
		}
		if request.SourceStream != deliveryDoc.CanonicalStreamID || request.Mode != valueBackfill || request.Target != valueIndexer || request.Generation != deliveryDoc.Generation || request.ProjectionRevision != deliveryDoc.ProjectionVersion || request.CheckpointHeight != d.InitialCheckpointHeight || request.CheckpointHash != d.InitialCheckpointHash {
			return errors.New("indexer: historical backfill source or checkpoint mismatch")
		}
		if i > 0 && request.FromHeight != d.BackfillRequests[i-1].ToHeight+1 {
			return errors.New("indexer: contiguous ordered backfill requests required")
		}
	}
	if len(d.BackfillRequests) > 0 && d.BackfillRequests[len(d.BackfillRequests)-1].ToHeight != d.InitialCheckpointHeight {
		return errors.New("indexer: backfill must finish at the initial checkpoint")
	}
	for _, request := range d.ReplayRequests {
		if err := store.ValidateReplayRequest(request); err != nil {
			return err
		}
		if request.SourceStream != deliveryDoc.CanonicalStreamID || request.Mode == valueBackfill {
			return errors.New("indexer: replay request source or mode mismatch")
		}
	}
	if d.BackfillRequest != nil {
		if err := store.ValidateReplayRequest(*d.BackfillRequest); err != nil {
			return err
		}
		if d.BackfillRequest.SourceStream != deliveryDoc.CanonicalStreamID || d.BackfillRequest.Mode != valueBackfill {
			return errors.New("indexer: historical backfill source mismatch")
		}
	}
	if len(d.Webhooks.Targets) > 0 && (d.Webhooks.Generation == "" || d.Webhooks.PollMS < 100 || d.Webhooks.PollMS > 60000) {
		return errors.New("indexer: bounded durable webhook configuration required")
	}
	if d.Archive.Enabled {
		a := d.Archive
		if a.Endpoint == "" || a.Bucket == "" || a.AccessKeyReference == "" || a.SecretKeyReference == "" || a.ReadinessObject == "" || a.ReadinessObjectBytes < 0 || a.FromHeight < 0 || a.BatchBlocks < 1 || a.BatchBlocks > 64 || a.PollMS < 1000 || a.PollMS > 3600000 {
			return errors.New("indexer: actual archive credentials, readiness object and bounded policy required")
		}
	} else if len(d.Rebuilds) > 0 {
		return errors.New("indexer: raw archive required for generation reconstruction")
	}
	for _, rebuild := range d.Rebuilds {
		if err := store.ValidateReplayRequest(rebuild.Request); err != nil {
			return err
		}
		if rebuild.Request.Mode != "reconstruct" || rebuild.Request.SourceStream != deliveryDoc.CanonicalStreamID || rebuild.ConsumerID == "" || len(rebuild.ManifestDigest) != 64 || rebuild.ExpectedAliasRevision < 0 {
			return errors.New("indexer: isolated generation reconstruction configuration invalid")
		}
		if rebuild.Promote {
			if _, ok := d.Operations["replay.promote"]; !ok {
				return errors.New("indexer: issued private promotion authorization required")
			}
		}
	}
	return nil
}
func authorizeRuntimeOperation(ctx context.Context, pool *pgxpool.Pool, scope store.OperationScope) error {
	if pool == nil || scope.AuthorizationID == "" || scope.Operator == "" || scope.From < 0 || scope.To < scope.From {
		return errors.New("indexer: authenticated operational scope unavailable")
	}
	var allowed bool
	err := pool.QueryRow(ctx, `SELECT operator_identity=$2 AND action=$3 AND target=$4 AND generation=$5 AND projection_revision=$6 AND from_height<=$7 AND to_height>=$8 AND expires_at>clock_timestamp() AND revoked_at IS NULL AND authorization_evidence~'^[0-9a-f]{64}$' FROM indexer.indexer_replay_authorizations WHERE authorization_id=$1`, scope.AuthorizationID, scope.Operator, scope.Action, scope.Target, scope.Generation, scope.Revision, scope.From, scope.To).Scan(&allowed)
	if err != nil {
		return err
	}
	if !allowed {
		return errors.New("indexer: operational authorization denied")
	}
	return nil
}
func runtimeWebhookTransport(doc lifecycleWebhookDocument) (*http.Transport, error) {
	base, ok := http.DefaultTransport.(*http.Transport)
	if !ok {
		return nil, errors.New("indexer: verified HTTP transport unavailable")
	}
	transport := base.Clone()
	transport.TLSClientConfig = &tls.Config{MinVersion: tls.VersionTLS12}
	if doc.CAFile != "" {
		info, err := os.Lstat(doc.CAFile)
		if err != nil {
			return nil, err
		}
		if !info.Mode().IsRegular() || info.Size() > 1<<20 {
			return nil, errors.New("indexer: webhook CA file invalid")
		}
		pem, err := os.ReadFile(doc.CAFile)
		if err != nil {
			return nil, err
		}
		if len(doc.CASHA256) != 64 || fmt.Sprintf("%x", sha256.Sum256(pem)) != doc.CASHA256 {
			return nil, errors.New("indexer: webhook CA digest mismatch")
		}
		roots, err := x509.SystemCertPool()
		if err != nil {
			roots = x509.NewCertPool()
		}
		if !roots.AppendCertsFromPEM(pem) {
			return nil, errors.New("indexer: webhook CA cannot be parsed")
		}
		transport.TLSClientConfig.RootCAs = roots
	} else if doc.CASHA256 != "" {
		return nil, errors.New("indexer: webhook CA path required for configured digest")
	}
	return transport, nil
}

type canonicalRuntimeHead struct {
	source *source.CommittedSource
	store  *store.Store
	stream string
	height *atomic.Uint64
	// observed keeps the last committed head with the durable height it was
	// observed against, for readiness and status.
	observed atomic.Pointer[observedRuntimeHead]
}

type observedRuntimeHead struct{ head, durable int64 }

// ObservedProgress reports the last observed head and its durable height.
func (h *canonicalRuntimeHead) ObservedProgress() (head, durable int64, observed bool) {
	if h == nil {
		return 0, 0, false
	}
	last := h.observed.Load()
	if last == nil {
		return 0, 0, false
	}
	return last.head, last.durable, true
}

// historicalPaused reports whether historical reads are paused for live work.
func (h *canonicalRuntimeHead) historicalPaused() bool {
	return h != nil && h.source != nil && h.source.TransportMetrics().HistoricalPaused
}

// runtimeIngestionProgress joins the processor's progress with the source's
// historical pause state for /status.
func runtimeIngestionProgress(proc *processor.Processor, head *canonicalRuntimeHead) func() httpapi.IngestionProgress {
	return func() httpapi.IngestionProgress {
		progress := proc.Progress()
		return httpapi.IngestionProgress{Observed: progress.Observed, HeadHeight: progress.HeadHeight, StandingHeightPasses: progress.StandingHeightPasses, HistoricalPaused: head.historicalPaused()}
	}
}

func (h *canonicalRuntimeHead) Head(ctx context.Context) (int64, error) {
	durable, err := h.store.GetCanonicalWatermark(ctx, 125, h.stream)
	if err != nil {
		return 0, err
	}
	if durable < 0 {
		return 0, errors.New("indexer: durable checkpoint must be nonnegative")
	}
	durableUint64, conversionErr := checked.Convert[uint64](durable)
	if conversionErr != nil {
		return 0, conversionErr
	}
	h.height.Store(durableUint64)
	head, err := h.source.ObserveHead(ctx, durableUint64)
	if err != nil {
		if ctx.Err() != nil {
			return 0, ctx.Err()
		}
		if !source.IsHeadContradiction(err) {
			return 0, err
		}
		cleanup, cancel := context.WithTimeout(context.WithoutCancel(ctx), 2*time.Second)
		defer cancel()
		return 0, errors.Join(err, h.store.QuarantineCommittedHead(cleanup, h.stream))
	}
	if head.Height > ^uint64(0)>>1 {
		return 0, errors.New("indexer: committed head exceeds durable integer range")
	}
	headHeightInt64, conversionErr := checked.Convert[int64](head.Height)
	if conversionErr != nil {
		return 0, conversionErr
	}
	writeStart := time.Now()
	defer func() { source.RecordHeadWrite(ctx, time.Since(writeStart)) }()
	if err = h.store.RetainCommittedHead(ctx, h.stream, headHeightInt64, strings.ToLower(head.Hash.Hex()), head.SourceID); err != nil {
		return 0, err
	}
	if err = h.source.ReportDurableHeight(time.Now().UTC(), durableUint64); err != nil {
		return 0, err
	}
	h.observed.Store(&observedRuntimeHead{head: headHeightInt64, durable: durable})
	return headHeightInt64, nil
}
func (h *canonicalRuntimeHead) Name() string { return "durable-pinned-committed-rpc" }
func (h *canonicalRuntimeHead) Close() error { return nil }

type runtimeWorker struct {
	name        string
	interval    time.Duration
	once, fatal bool
	run         func(context.Context) error
}
type runtimeWorkerState struct {
	started, completed bool
	failure            error
}
type runtimeWorkers struct {
	mu      sync.Mutex
	items   []runtimeWorker
	states  map[string]runtimeWorkerState
	cancel  context.CancelFunc
	wg      sync.WaitGroup
	close   sync.Once
	logger  *slog.Logger
	started bool
}

func newRuntimeWorkers(logger *slog.Logger) *runtimeWorkers {
	return &runtimeWorkers{states: map[string]runtimeWorkerState{}, logger: logger}
}
func (w *runtimeWorkers) AddOnce(name string, run func(context.Context) error) {
	w.items = append(w.items, runtimeWorker{name: name, once: true, run: run})
	w.states[name] = runtimeWorkerState{}
}
func (w *runtimeWorkers) AddPeriodic(name string, interval time.Duration, fatal bool, run func(context.Context) error) {
	w.items = append(w.items, runtimeWorker{name: name, interval: interval, fatal: fatal, run: run})
	w.states[name] = runtimeWorkerState{}
}
func (w *runtimeWorkers) Start(parent context.Context) error {
	w.mu.Lock()
	if w.started {
		w.mu.Unlock()
		return errors.New("indexer: runtime workers already started")
	}
	ctx, cancel := context.WithCancel(parent)
	w.cancel = cancel
	w.started = true
	w.mu.Unlock()
	for _, item := range w.items {
		item := item
		w.wg.Add(1)
		go func() {
			defer w.wg.Done()
			for {
				if ctx.Err() != nil {
					return
				}
				err := item.run(ctx)
				w.mu.Lock()
				w.states[item.name] = runtimeWorkerState{started: true, completed: item.once && err == nil, failure: err}
				w.mu.Unlock()
				if err != nil && !errors.Is(err, context.Canceled) && w.logger != nil {
					w.logger.Error("indexer provider worker failed", slog.String("worker", item.name), slog.Any("error", err))
				}
				if item.once || item.fatal && err != nil {
					return
				}
				timer := time.NewTimer(item.interval)
				select {
				case <-ctx.Done():
					timer.Stop()
					return
				case <-timer.C:
				}
			}
		}()
	}
	return nil
}
func (w *runtimeWorkers) Ready(ctx context.Context) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	w.mu.Lock()
	defer w.mu.Unlock()
	if !w.started {
		return errors.New("indexer: provider workers not started")
	}
	for name, state := range w.states {
		if !state.started {
			return fmt.Errorf("indexer: provider worker has no successful run: %s", name)
		}
		if state.failure != nil {
			return fmt.Errorf("indexer: provider worker unavailable: %s", name)
		}
	}
	return nil
}
func (w *runtimeWorkers) Stop() {
	w.mu.Lock()
	cancel := w.cancel
	w.mu.Unlock()
	if cancel != nil {
		cancel()
	}
}
func (w *runtimeWorkers) Close() {
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	w.CloseContext(ctx)
}
func (w *runtimeWorkers) CloseContext(ctx context.Context) {
	w.close.Do(func() {
		w.Stop()
		done := make(chan struct{})
		go func() { w.wg.Wait(); close(done) }()
		select {
		case <-done:
		case <-ctx.Done():
			if w.logger != nil {
				w.logger.Error("indexer provider worker shutdown deadline exceeded")
			}
		}
	})
}

func captureArchiveBatch(ctx context.Context, pool *pgxpool.Pool, st *store.Store, typed *processor.Archive, raw *delivery.Archive, policy lifecycleArchiveDocument, stream string) error {
	durable, err := st.GetCanonicalWatermark(ctx, 125, stream)
	if err != nil {
		return err
	}
	next := policy.FromHeight
	rows, err := pool.Query(ctx, `SELECT DISTINCT t.from_height,t.to_height FROM indexer.indexer_archive_segments t JOIN indexer.delivery_archive_manifests r ON r.source_stream=t.source_stream AND r.from_height=t.from_height AND r.to_height=t.to_height WHERE t.source_stream=$1 AND t.from_height>=$2 ORDER BY t.from_height,t.to_height`, stream, policy.FromHeight)
	if err != nil {
		return err
	}
	for rows.Next() {
		var from, to int64
		if err = rows.Scan(&from, &to); err != nil {
			rows.Close()
			return err
		}
		if from > next {
			break
		}
		if to >= next {
			next = to + 1
		}
	}
	rows.Close()
	if err = rows.Err(); err != nil {
		return err
	}
	if next > durable {
		return nil
	}
	policyBatchBlocksInt64, conversionErr := checked.Convert[int64](policy.BatchBlocks)
	if conversionErr != nil {
		return conversionErr
	}
	to := next + policyBatchBlocksInt64 - 1
	if to > durable {
		to = durable
	}
	if _, err = typed.Produce(ctx, stream, next, to); err != nil {
		return err
	}
	_, _, err = raw.Capture(ctx, next, to)
	return err
}

// Both startup reads share one catch-up budget. Keep the last lag error if
// that budget expires, including when it expires during an RPC.
func startCanonicalHead(parent context.Context, pool *pgxpool.Pool, head *canonicalRuntimeHead, watermark int64, doc lifecycleRuntimeDocument, interval, limit time.Duration) error {
	ctx, cancel := context.WithTimeout(parent, limit)
	defer cancel()
	var lag error
	for {
		err := verifyCanonicalRuntimeCheckpoint(ctx, pool, head.source, head.stream, watermark, doc)
		var behind bool
		if err != nil {
			behind = head.source.CheckpointBehind(ctx, err, head.height.Load())
		} else {
			_, err = head.Head(ctx)
			var failure *source.SourceError
			behind = errors.As(err, &failure) && failure.Kind == source.BehindError
		}
		if parent.Err() != nil {
			return parent.Err()
		}
		if ctx.Err() != nil && lag != nil {
			return lag
		}
		if !behind {
			return err
		}
		lag = err
		select {
		case <-ctx.Done():
			if parent.Err() != nil {
				return parent.Err()
			}
			return lag
		case <-time.After(interval):
		}
	}
}

func verifyCanonicalRuntimeCheckpoint(ctx context.Context, pool *pgxpool.Pool, provider *source.CommittedSource, stream string, height int64, doc lifecycleRuntimeDocument) error {
	if height < 0 || provider == nil {
		return errors.New("indexer: canonical checkpoint authority unavailable")
	}
	var expected string
	err := pool.QueryRow(ctx, `SELECT block_hash FROM indexer.indexer_block_completeness WHERE chain_id=125 AND stream_id=$1 AND height=$2 AND fetch_complete AND required_decode_complete`, stream, height).Scan(&expected)
	if errors.Is(err, pgx.ErrNoRows) {
		if height != doc.InitialCheckpointHeight {
			return errCanonicalCheckpointIncomplete
		}
		expected = doc.InitialCheckpointHash
	} else if err != nil {
		return err
	}
	heightUint64, conversionErr := checked.Convert[uint64](height)
	if conversionErr != nil {
		return conversionErr
	}
	original, err := provider.CheckpointBlockAt(ctx, heightUint64)
	if err != nil {
		return err
	}
	if strings.ToLower(original.Hash.Hex()) != expected {
		return errCanonicalCheckpointMismatch
	}
	return nil
}
func runtimeBinaryDigest() (string, error) {
	executable, err := os.Open("/proc/self/exe")
	if err != nil {
		return "", err
	}
	defer checked.Close(executable)
	hash := sha256.New()
	if _, err = io.Copy(hash, executable); err != nil {
		return "", err
	}
	return fmt.Sprintf("%x", hash.Sum(nil)), nil
}
func withRuntimeSlot(ctx context.Context, slots chan struct{}, run func() error) error {
	select {
	case slots <- struct{}{}:
	case <-ctx.Done():
		return ctx.Err()
	}
	defer func() { <-slots }()
	return run()
}

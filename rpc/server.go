package evmrpc

import (
	"errors"
	"fmt"
	"slices"
	"strings"
	"sync"

	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/rpc"

	tmutils "github.com/Sidiora-Labs/Paxeer-X-Network/consensus/libs/utils"
	evmCfg "github.com/Sidiora-Labs/Paxeer-X-Network/modules/evm/config"
	"github.com/Sidiora-Labs/Paxeer-X-Network/modules/evm/keeper"
	chainstypes "github.com/Sidiora-Labs/Paxeer-X-Network/modules/layerxchains/types"
	"github.com/Sidiora-Labs/Paxeer-X-Network/node/legacyabci"
	evmrpcconfig "github.com/Sidiora-Labs/Paxeer-X-Network/rpc/config"
	"github.com/Sidiora-Labs/Paxeer-X-Network/rpc/stats"
	"github.com/Sidiora-Labs/Paxeer-X-Network/sdk/baseapp"
	"github.com/Sidiora-Labs/Paxeer-X-Network/sdk/client"
	storetypes "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/store/types"
	sdk "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/types"
	"github.com/Sidiora-Labs/Paxeer-X-Network/storage/db_engine/types"
)

type ConnectionType string

var ConnectionTypeWS ConnectionType = "websocket"
var ConnectionTypeHTTP ConnectionType = "http"

const LocalAddress = "0.0.0.0"
const DefaultWebsocketMaxMessageSize = 10 * 1024 * 1024

type EVMServer interface {
	Start() error
	Stop()
}

func newRPCEndpointConfig(config evmrpcconfig.Config) RPCEndpointConfig {
	return RPCEndpointConfig{
		batchItemLimit:         config.BatchRequestLimit,
		batchResponseSizeLimit: config.BatchResponseMaxSize,
		ipRateLimitRPS:         config.IPRateLimitRPS,
		ipRateLimitBurst:       config.IPRateLimitBurst,
	}
}

// ServerOption configures NewEVMHTTPServer (a TraceContextProvider, SequencerReceiptOption,
// SequencerOption, PendingOption, pxIndexerOption, pxInferenceOption or SequencerForwardOption) and NewEVMWebSocketServer
// (a SequencerReceiptOption, SequencerOption, PendingOption, pxIndexerOption, pxInferenceOption or SequencerForwardOption).
type ServerOption interface{ serverOption() }

// WithPxInferenceProgram selects the deployed ai-market and a bound EVM identity
// for read-only native program simulation. Supply the same option to both servers.
func WithPxInferenceProgram(program [32]byte, reader common.Address) ServerOption {
	return pxInferenceOption{program: program, reader: reader}
}

type pxInferenceOption struct {
	program [32]byte
	reader  common.Address
}

func (pxInferenceOption) serverOption() {}
func pxInferenceForServer(opts []ServerOption) (*pxInferenceOption, error) {
	var configured *pxInferenceOption
	for _, opt := range opts {
		if value, ok := opt.(pxInferenceOption); ok {
			if configured != nil || value.program == ([32]byte{}) || value.reader == (common.Address{}) {
				return nil, errors.New("inference option requires one nonzero program and reader")
			}
			copy := value
			configured = &copy
		}
	}
	return configured, nil
}

func (TraceContextProvider) serverOption()   {}
func (SequencerReceiptOption) serverOption() {}
func (SequencerOption) serverOption()        {}

// SequencerOption runs the sequencer's HTTP and WebSocket servers: raw transactions are accepted
// through the accepter, and pending logs, filters and subscriptions are served from the receipt log
// feed. Build it once with NewSequencerOption and hand the same option to both servers, so that a
// hash receipted through either server reaches every newPendingTransactions subscriber.
type SequencerOption struct {
	accepter    SequencerAccepter
	receiptLogs *ReceiptLogFeed
	pendingTxs  *pendingTxFeed1315
}

// NewSequencerOption builds the option holding the one pending-hash feed both servers share.
func NewSequencerOption(accepter SequencerAccepter, feed *ReceiptLogFeed) SequencerOption {
	return SequencerOption{
		accepter:    accepter,
		receiptLogs: feed,
		pendingTxs:  &pendingTxFeed1315{listeners: make(map[rpc.ID]*pendingTxListener1315)},
	}
}

func (o SequencerOption) SendConfig(config evmrpcconfig.Config) (*SendConfig, error) {
	return o.sendConfig(config, nil)
}

// sendConfig configures the sequencer, forwarding or mempool send path of a server.
func (o *SequencerOption) sendConfig(config evmrpcconfig.Config, forward *SequencerForwardOption) (*SendConfig, error) {
	if o != nil && forward != nil {
		return nil, errors.New("sequencer and sequencer forwarding options are mutually exclusive")
	}
	sendConfig := &SendConfig{slow: config.Slow, keyringEnabled: config.EnableUnsafeKeyringRPC, syncTimeout: config.SendRawTxSyncTimeout}
	if o != nil {
		sendConfig.Sequencer = o.accepter
		sendConfig.pendingTxs = o.pendingTxs
		sendConfig.receiptLogs = o.receiptLogs
	}
	if forward != nil {
		if forward.url == nil {
			return nil, errors.New("sequencer forwarding option needs a URL; build it with NewSequencerForwardOption")
		}
		sendConfig.SequencerURL = forward.url
	}
	return sendConfig, nil
}

// sequencerOption takes opt as a server's SequencerOption; current is the one already taken, if
// any, since a server takes at most one.
func sequencerOption(opt SequencerOption, current *SequencerOption) (*SequencerOption, error) {
	if current != nil {
		return nil, errors.New("more than one sequencer option")
	}
	if opt.accepter == nil || opt.receiptLogs == nil || opt.pendingTxs == nil {
		return nil, errors.New("sequencer option needs an accepter and a receipt log feed; build it with NewSequencerOption")
	}
	return &opt, nil
}

func domainResolverForServer(app *baseapp.BaseApp, k *keeper.Keeper, ctxProvider func(int64) sdk.Context, opts []ServerOption) (DomainResolver, error) {
	var resolver DomainResolver
	for _, opt := range opts {
		if o, ok := opt.(domainResolverOption); ok {
			if o.resolver == nil || resolver != nil {
				return nil, errors.New("domain resolver option needs exactly one non-nil resolver")
			}
			resolver = o.resolver
		}
	}
	if resolver != nil {
		return resolver, nil
	}
	chains, err := chainsKeeperForDomainIndex(ctxProvider(LatestCtxHeight), k)
	if err != nil {
		return nil, err
	}
	return func(id uint32) (DomainScope, bool) {
		if id == 0 {
			return DomainScope{}, false
		}
		domain, ok := chains.GetDomain(ctxProvider(LatestCtxHeight), id)
		if !ok || domain.Status == chainstypes.StatusRetired {
			return DomainScope{}, false
		}
		return DomainScope{ID: id, ChainID: chainstypes.ChainIDOf(id)}, true
	}, nil
}

func NewEVMHTTPServer(
	config evmrpcconfig.Config,
	tmClient client.LocalClient,
	k *keeper.Keeper,
	beginBlockKeepers legacyabci.BeginBlockKeepers,
	app *baseapp.BaseApp,
	antehandler sdk.AnteHandler,
	ctxProvider func(int64) sdk.Context,
	txConfigProvider func(int64) client.TxConfig,
	homeDir string,
	stateStore types.StateStore,
	opts ...ServerOption,
) (EVMServer, error) {
	if tmClient == nil || k == nil || ctxProvider == nil || txConfigProvider == nil || app == nil {
		return nil, errors.New("EVM HTTP server dependencies are not configured")
	}
	if err := config.Pools.Validate(); err != nil {
		return nil, err
	}
	inference, err := pxInferenceForServer(opts)
	if err != nil {
		return nil, err
	}
	pxIndexer, err := pxIndexerForServer(config.PxIndexerURL, opts)
	if err != nil {
		return nil, err
	}
	domainResolver, err := domainResolverForServer(app, k, ctxProvider, opts)
	if err != nil {
		return nil, err
	}
	ctx := ctxProvider(LatestCtxHeight)
	if config.EnableUnsafeKeyringRPC && evmCfg.IsLiveChainID(ctx) {
		return nil, errors.New("unsafe keyring RPC cannot be enabled on a live chain")
	}

	// Initialize global worker pool with configuration (metrics are embedded in pool)
	InitGlobalWorkerPool(config.WorkerPoolSize, config.WorkerQueueSize)

	// Get pool for logging and DB semaphore setup
	pool := GetGlobalWorkerPool()
	workerCount := pool.WorkerCount()
	queueSize := pool.QueueSize()

	// Set DB semaphore capacity in metrics (aligned with worker count)
	// Only set once to avoid races when multiple test servers start in parallel.
	pool.Metrics.DBSemaphoreCapacity.CompareAndSwap(0, int32(workerCount)) //nolint:gosec // G115: safe, max is 64

	debugEnabled := IsDebugMetricsEnabled()
	logger.Info("Started EVM RPC metrics exporter (interval: 5s)", "workers", workerCount, "queue", queueSize, "db_semaphore", workerCount, "debug_stdout", debugEnabled)
	if !debugEnabled {
		logger.Info("To enable debug metrics output to stdout, set EVM_DEBUG_METRICS=true")
	}

	httpServer := NewHTTPServer(rpc.HTTPTimeouts{
		ReadTimeout:       config.ReadTimeout,
		ReadHeaderTimeout: config.ReadHeaderTimeout,
		WriteTimeout:      config.WriteTimeout,
		IdleTimeout:       config.IdleTimeout,
	})
	configured := false
	defer func() {
		if !configured {
			httpServer.Stop()
		}
	}()
	httpServer.domainResolver = domainResolver
	methodTimeout := tmutils.Some(httpServer.timeouts.WriteTimeout)
	if err := httpServer.SetListenAddr(config.HTTPAddress, config.HTTPPort); err != nil {
		return nil, err
	}
	simulateConfig := &SimulateConfig{
		GasCap:                       config.SimulationGasLimit,
		EVMTimeout:                   config.SimulationEVMTimeout,
		MaxConcurrentSimulationCalls: config.MaxConcurrentSimulationCalls,
	}
	watermarks := NewWatermarkManager(tmClient, ctxProvider, stateStore, k.ReceiptStore())

	traceCtxProvider := defaultTraceContextProvider(ctxProvider)
	var sequencerReceipts SequencerReceiptOption
	var seq *SequencerOption
	var forward *SequencerForwardOption
	for _, opt := range opts {
		switch o := opt.(type) {
		case TraceContextProvider:
			if o != nil {
				traceCtxProvider = o
			}
		case SequencerReceiptOption:
			sequencerReceipts = o
		case PendingOption:
			if o.source == nil {
				return nil, errors.New("pending option needs a snapshot source; build it with NewPendingOption")
			}
			watermarks.SetPendingSnapshot(o.source)
		case SequencerForwardOption:
			forward = &o
		case SequencerOption:
			var err error
			if seq, err = sequencerOption(o, seq); err != nil {
				return nil, err
			}
		}
	}
	sendCfg, err := seq.sendConfig(config, forward)
	if err != nil {
		return nil, err
	}
	sendCfg.SequencerSource = sequencerReceipts.Source

	globalBlockCache := NewBlockCache(3000)
	cacheCreationMutex := &sync.Mutex{}
	sendAPI := NewSendAPI(tmClient, txConfigProvider, sendCfg, k, beginBlockKeepers, ctxProvider, homeDir, simulateConfig, app, antehandler, ConnectionTypeHTTP, methodTimeout, globalBlockCache, cacheCreationMutex, watermarks)
	sequencerReceiptAPI, err := newSequencerReceiptAPI(tmClient, ctxProvider, sequencerReceipts, ConnectionTypeHTTP)
	if err != nil {
		return nil, err
	}
	txAPI := NewTransactionAPI(tmClient, k, ctxProvider, txConfigProvider, homeDir, ConnectionTypeHTTP, methodTimeout, watermarks, globalBlockCache, cacheCreationMutex, config.EnableUnsafeKeyringRPC)
	debugAPI := NewDebugAPI(tmClient, k, beginBlockKeepers, ctxProvider, txConfigProvider, simulateConfig, app, antehandler, ConnectionTypeHTTP, config, globalBlockCache, cacheCreationMutex, watermarks)
	debugAPI.backend.SetTraceContextProvider(traceCtxProvider)
	if config.TraceBakeEnabled {
		startServerTraceBaker(httpServer, debugAPI, TraceBakerConfig{
			Workers:      config.TraceBakeWorkers,
			QueueSize:    config.TraceBakeQueueSize,
			Tracers:      config.TraceBakeTracers,
			WindowBlocks: config.TraceBakeWindowBlocks,
			TipFn:        func() int64 { return ctxProvider(LatestCtxHeight).BlockHeight() },
		})
	}
	isPanicOrSyntheticTxFunc := debugAPI.isPanicOrSyntheticTx
	paxLegacyAllowlist := BuildPaxLegacyEnabledSet(config.EnabledLegacyPaxApis)

	paxTxAPI := NewPaxTransactionAPI(tmClient, k, ctxProvider, txConfigProvider, homeDir, ConnectionTypeHTTP, methodTimeout, isPanicOrSyntheticTxFunc, watermarks, globalBlockCache, cacheCreationMutex, config.EnableUnsafeKeyringRPC)
	paxDebugAPI := NewPaxDebugAPI(tmClient, k, beginBlockKeepers, ctxProvider, txConfigProvider, simulateConfig, app, antehandler, ConnectionTypeHTTP, config, globalBlockCache, cacheCreationMutex, watermarks)
	paxDebugAPI.backend.SetTraceContextProvider(traceCtxProvider)

	// DB semaphore aligned with worker count
	dbReadSemaphore := make(chan struct{}, workerCount)
	globalLogSlicePool := NewLogSlicePool()
	filterAPI := func(namespace string) *FilterAPI {
		api := NewFilterAPI(
			tmClient,
			k,
			ctxProvider,
			txConfigProvider,
			&FilterConfig{timeout: config.FilterTimeout, maxLog: config.MaxLogNoBlock, maxBlock: config.MaxBlocksForLog},
			ConnectionTypeHTTP,
			namespace,
			dbReadSemaphore,
			globalBlockCache,
			cacheCreationMutex,
			globalLogSlicePool,
			watermarks,
		)
		if seq != nil {
			api.setReceiptLogFeed(seq.receiptLogs)
		}
		httpServer.addStopHook(api.shutdown)
		return api
	}
	stateAPI := NewStateAPI(tmClient, k, ctxProvider, ConnectionTypeHTTP, watermarks, app.CommitMultiStore().(storetypes.Queryable))
	simulationAPI := NewSimulationAPI(ctxProvider, k, beginBlockKeepers, txConfigProvider, tmClient, simulateConfig, app, antehandler, ConnectionTypeHTTP, globalBlockCache, cacheCreationMutex, watermarks)
	pxAPI := &pxAccountAPI{inference: inference, state: stateAPI, tx: txAPI, simulation: simulationAPI, indexer: pxIndexer, methods: httpServer.HTTPMethods}
	apis := []rpc.API{
		{Namespace: "px", Service: pxAPI},
		{Namespace: "px", Service: &pxOracleAPI{account: pxAPI}},
		{Namespace: "px", Service: &pxPoolsAPI{account: pxAPI, config: config.Pools, logs: filterAPI("eth").logFetcher}},
		{Namespace: "px", Service: &pxInferenceAPI{account: pxAPI}},
		{Namespace: "px", Service: &pxHistoryAPI{account: pxAPI}},
		{Namespace: "px", Service: &pxKernelAPI{tmClient: tmClient, txConfigProvider: txConfigProvider, ctxProvider: ctxProvider, connectionType: stateAPI.connectionType}},
		{
			Namespace: "echo",
			Service:   NewEchoAPI(),
		},
		{
			Namespace: "eth",
			Service:   NewBlockAPI(tmClient, k, ctxProvider, txConfigProvider, ConnectionTypeHTTP, watermarks, globalBlockCache, cacheCreationMutex),
		},
		{
			Namespace: "pax",
			Service:   NewPaxBlockAPI(tmClient, k, ctxProvider, txConfigProvider, ConnectionTypeHTTP, watermarks, globalBlockCache, cacheCreationMutex),
		},
		{
			Namespace: "pax2",
			Service:   NewPax2BlockAPI(tmClient, k, ctxProvider, txConfigProvider, ConnectionTypeHTTP, watermarks, globalBlockCache, cacheCreationMutex),
		},
		{
			Namespace: "eth",
			Service:   txAPI,
		},
		{
			Namespace: "eth",
			Service:   NewRawTransactionAPI(tmClient, k, ctxProvider, txConfigProvider, homeDir, ConnectionTypeHTTP, methodTimeout, watermarks, globalBlockCache, cacheCreationMutex, config.EnableUnsafeKeyringRPC),
		},
		{
			Namespace: "eth",
			Service:   NewUncleAPI(tmClient, watermarks, ConnectionTypeHTTP),
		},
		{
			Namespace: "pax",
			Service:   paxTxAPI,
		},
		{
			Namespace: "pax",
			Service:   sequencerReceiptAPI,
		},
		{
			Namespace: "px",
			Service:   &receiptKeysAPI{receipts: sequencerReceiptAPI},
		},
		{
			Namespace: "eth",
			Service:   stateAPI,
		},
		{
			Namespace: "eth",
			Service:   NewInfoAPI(tmClient, k, ctxProvider, txConfigProvider, homeDir, config.MaxBlocksForLog, ConnectionTypeHTTP, txConfigProvider(LatestCtxHeight).TxDecoder(), watermarks, config.EnableUnsafeKeyringRPC),
		},
		{
			Namespace: "eth",
			Service:   sendAPI,
		},
		{
			Namespace: "eth",
			Service:   simulationAPI,
		},
		{
			Namespace: "net",
			Service:   &domainNetAPI{NetAPI: NewNetAPI(tmClient, k, ctxProvider, ConnectionTypeHTTP)},
		},
		{
			Namespace: "eth",
			Service:   filterAPI("eth"),
		},
		{
			Namespace: "pax",
			Service:   NewPaxFilterAPI(filterAPI("pax")),
		},
		{
			Namespace: "pax",
			Service:   NewAssociationAPI(tmClient, k, ctxProvider, txConfigProvider, ConnectionTypeHTTP, watermarks),
		},
		{
			Namespace: "txpool",
			Service:   NewTxPoolAPI(tmClient, k, ctxProvider, txConfigProvider, &TxPoolConfig{maxNumTxs: int(config.MaxTxPoolTxs)}, ConnectionTypeHTTP), //nolint:gosec
		},
		{
			Namespace: "web3",
			Service:   &Web3API{connectionType: ConnectionTypeHTTP},
		},
		{
			Namespace: "debug",
			Service:   debugAPI,
		},
		{
			Namespace: "pax",
			Service:   paxDebugAPI,
		},
	}
	// Test API can only exist on non-live chain IDs.  These APIs instrument certain overrides.
	if config.EnableTestAPI && !evmCfg.IsLiveChainID(ctx) {
		logger.Info("Enabling Test EVM APIs")
		apis = append(apis, rpc.API{
			Namespace: "test",
			Service:   NewTestAPI(),
		})
	} else {
		logger.Info("Disabling Test EVM APIs", "liveChainID", evmCfg.IsLiveChainID(ctx), "enableTestAPI", config.EnableTestAPI)
	}

	if err := httpServer.EnableRPC(apis, HTTPConfig{
		CorsAllowedOrigins: strings.Split(config.CORSOrigins, ","),
		Vhosts:             []string{"*"},
		DenyList:           append(slices.Clone(config.DenyList), "lx_unsubscribe", "eth_lx_unsubscribe"),
		PaxLegacyAllowlist: paxLegacyAllowlist,
		RPCEndpointConfig:  newRPCEndpointConfig(config),
	}); err != nil {
		return nil, err
	}

	tracker := stats.InitRPCTracker(ctx.Context(), config.RPCStatsInterval)
	httpServer.addStopHook(tracker.Stop)

	configured = true
	return httpServer, nil
}

func NewEVMWebSocketServer(
	config evmrpcconfig.Config,
	tmClient client.LocalClient,
	k *keeper.Keeper,
	beginBlockKeepers legacyabci.BeginBlockKeepers,
	app *baseapp.BaseApp,
	antehandler sdk.AnteHandler,
	ctxProvider func(int64) sdk.Context,
	txConfigProvider func(int64) client.TxConfig,
	homeDir string,
	stateStore types.StateStore,
	blockHeaderNotifier *BlockHeaderNotifier,
	opts ...ServerOption,
) (EVMServer, error) {
	if tmClient == nil || k == nil || ctxProvider == nil || txConfigProvider == nil || app == nil {
		return nil, errors.New("EVM WebSocket server dependencies are not configured")
	}
	if err := config.Pools.Validate(); err != nil {
		return nil, err
	}
	inference, err := pxInferenceForServer(opts)
	if err != nil {
		return nil, err
	}
	pxIndexer, err := pxIndexerForServer(config.PxIndexerURL, opts)
	if err != nil {
		return nil, err
	}
	domainResolver, err := domainResolverForServer(app, k, ctxProvider, opts)
	if err != nil {
		return nil, err
	}
	var seq *SequencerOption
	var forward *SequencerForwardOption
	var pending PendingSnapshot
	var sequencerReceipts SequencerReceiptOption
	for _, opt := range opts {
		switch o := opt.(type) {
		case domainResolverOption, pxIndexerOption, pxInferenceOption:
		case SequencerReceiptOption:
			sequencerReceipts = o
		case PendingOption:
			if o.source == nil {
				return nil, errors.New("pending option needs a snapshot source; build it with NewPendingOption")
			}
			pending = o.source
		case SequencerForwardOption:
			forward = &o
		case SequencerOption:
			var err error
			if seq, err = sequencerOption(o, seq); err != nil {
				return nil, err
			}
		default:
			return nil, fmt.Errorf("EVM WebSocket server takes no %T option", opt)
		}
	}
	sendCfg, err := seq.sendConfig(config, forward)
	if err != nil {
		return nil, err
	}
	sendCfg.SequencerSource = sequencerReceipts.Source
	ctx := ctxProvider(LatestCtxHeight)
	if config.EnableUnsafeKeyringRPC && evmCfg.IsLiveChainID(ctx) {
		return nil, errors.New("unsafe keyring RPC cannot be enabled on a live chain")
	}
	// Initialize global worker pool with configuration (metrics are embedded in pool)
	// This is idempotent - if HTTP server already initialized it, this is a no-op
	InitGlobalWorkerPool(config.WorkerPoolSize, config.WorkerQueueSize)

	httpServer := NewHTTPServer(rpc.HTTPTimeouts{
		ReadTimeout:       config.ReadTimeout,
		ReadHeaderTimeout: config.ReadHeaderTimeout,
		WriteTimeout:      config.WriteTimeout,
		IdleTimeout:       config.IdleTimeout,
	})
	configured := false
	defer func() {
		if !configured {
			httpServer.Stop()
		}
	}()
	httpServer.domainResolver = domainResolver
	methodTimeout := tmutils.Some(httpServer.timeouts.WriteTimeout)
	if err := httpServer.SetListenAddr(config.HTTPAddress, config.WSPort); err != nil {
		return nil, err
	}
	simulateConfig := &SimulateConfig{
		GasCap:                       config.SimulationGasLimit,
		EVMTimeout:                   config.SimulationEVMTimeout,
		MaxConcurrentSimulationCalls: config.MaxConcurrentSimulationCalls,
	}
	watermarks := NewWatermarkManager(tmClient, ctxProvider, stateStore, k.ReceiptStore())
	if pending != nil {
		watermarks.SetPendingSnapshot(pending)
	}
	// DB semaphore aligned with worker count
	dbReadSemaphore := make(chan struct{}, GetGlobalWorkerPool().WorkerCount())
	globalBlockCache := NewBlockCache(3000)
	cacheCreationMutex := &sync.Mutex{}
	globalLogSlicePool := NewLogSlicePool()
	filterAPI := func(namespace string) *FilterAPI {
		api := NewFilterAPI(
			tmClient,
			k,
			ctxProvider,
			txConfigProvider,
			&FilterConfig{timeout: config.FilterTimeout, maxLog: config.MaxLogNoBlock, maxBlock: config.MaxBlocksForLog},
			ConnectionTypeWS,
			namespace,
			dbReadSemaphore,
			globalBlockCache,
			cacheCreationMutex,
			globalLogSlicePool,
			watermarks,
		)
		if seq != nil {
			api.setReceiptLogFeed(seq.receiptLogs)
		}
		httpServer.addStopHook(api.shutdown)
		return api
	}
	subscriptionAPI, err := NewSubscriptionAPI(tmClient, k, ctxProvider, &LogFetcher{
		tmClient:           tmClient,
		k:                  k,
		ctxProvider:        ctxProvider,
		txConfigProvider:   txConfigProvider,
		dbReadSemaphore:    dbReadSemaphore,
		globalBlockCache:   globalBlockCache,
		cacheCreationMutex: cacheCreationMutex,
		globalLogSlicePool: globalLogSlicePool,
		watermarks:         watermarks,
	}, &SubscriptionConfig{subscriptionCapacity: 100, newHeadLimit: config.MaxSubscriptionsNewHead, logLimit: config.MaxSubscriptionsLogs}, &FilterConfig{timeout: config.FilterTimeout, maxLog: config.MaxLogNoBlock, maxBlock: config.MaxBlocksForLog}, ConnectionTypeWS, blockHeaderNotifier)
	if err != nil {
		return nil, err
	}
	httpServer.addStopHook(subscriptionAPI.shutdown)
	if seq != nil {
		subscriptionAPI.receiptLogs = seq.receiptLogs
	}
	sequencerReceiptAPI, err := newSequencerReceiptAPI(tmClient, ctxProvider, sequencerReceipts, ConnectionTypeWS)
	if err != nil {
		return nil, err
	}
	txAPI := NewTransactionAPI(tmClient, k, ctxProvider, txConfigProvider, homeDir, ConnectionTypeWS, methodTimeout, watermarks, globalBlockCache, cacheCreationMutex, config.EnableUnsafeKeyringRPC)
	stateAPI := NewStateAPI(tmClient, k, ctxProvider, ConnectionTypeWS, watermarks, app.CommitMultiStore().(storetypes.Queryable))
	simulationAPI := NewSimulationAPI(ctxProvider, k, beginBlockKeepers, txConfigProvider, tmClient, simulateConfig, app, antehandler, ConnectionTypeWS, globalBlockCache, cacheCreationMutex, watermarks)
	pxAPI := &pxAccountAPI{inference: inference, state: stateAPI, tx: txAPI, simulation: simulationAPI, indexer: pxIndexer, methods: httpServer.WSMethods}
	apis := []rpc.API{
		{Namespace: "pax", Service: sequencerReceiptAPI},
		{Namespace: "px", Service: &receiptKeysAPI{receipts: sequencerReceiptAPI}},
		{Namespace: "px", Service: pxAPI},
		{Namespace: "px", Service: &pxOracleAPI{account: pxAPI}},
		{Namespace: "px", Service: &pxPoolsAPI{account: pxAPI, config: config.Pools, logs: filterAPI("eth").logFetcher}},
		{Namespace: "px", Service: &pxInferenceAPI{account: pxAPI}},
		{Namespace: "px", Service: &pxHistoryAPI{account: pxAPI}},
		{Namespace: "px", Service: &pxKernelAPI{tmClient: tmClient, txConfigProvider: txConfigProvider, ctxProvider: ctxProvider, connectionType: stateAPI.connectionType}},
		{
			Namespace: "echo",
			Service:   NewEchoAPI(),
		},
		{
			Namespace: "eth",
			Service:   NewBlockAPI(tmClient, k, ctxProvider, txConfigProvider, ConnectionTypeWS, watermarks, globalBlockCache, cacheCreationMutex),
		},
		{
			Namespace: "eth",
			Service:   txAPI,
		},
		{
			Namespace: "eth",
			Service:   NewRawTransactionAPI(tmClient, k, ctxProvider, txConfigProvider, homeDir, ConnectionTypeWS, methodTimeout, watermarks, globalBlockCache, cacheCreationMutex, config.EnableUnsafeKeyringRPC),
		},
		{
			Namespace: "eth",
			Service:   NewUncleAPI(tmClient, watermarks, ConnectionTypeWS),
		},
		{
			Namespace: "eth",
			Service:   stateAPI,
		},
		{
			Namespace: "eth",
			Service:   NewInfoAPI(tmClient, k, ctxProvider, txConfigProvider, homeDir, config.MaxBlocksForLog, ConnectionTypeWS, txConfigProvider(LatestCtxHeight).TxDecoder(), watermarks, config.EnableUnsafeKeyringRPC),
		},
		{
			Namespace: "eth",
			Service:   NewSendAPI(tmClient, txConfigProvider, sendCfg, k, beginBlockKeepers, ctxProvider, homeDir, simulateConfig, app, antehandler, ConnectionTypeWS, methodTimeout, globalBlockCache, cacheCreationMutex, watermarks),
		},
		{
			Namespace: "eth",
			Service:   simulationAPI,
		},
		{
			Namespace: "net",
			Service:   &domainNetAPI{NetAPI: NewNetAPI(tmClient, k, ctxProvider, ConnectionTypeWS)},
		},
		{
			Namespace: "txpool",
			Service:   NewTxPoolAPI(tmClient, k, ctxProvider, txConfigProvider, &TxPoolConfig{maxNumTxs: int(config.MaxTxPoolTxs)}, ConnectionTypeWS),
		},
		{
			Namespace: "eth",
			Service:   subscriptionAPI,
		},
		{
			Namespace: "eth",
			Service:   filterAPI("eth"),
		},
		{
			Namespace: "web3",
			Service:   &Web3API{connectionType: ConnectionTypeWS},
		},
	}

	wsConfig := WsConfig{
		Origins:           strings.Split(config.WSOrigins, ","),
		DenyList:          append(slices.Clone(config.DenyList), "lx_unsubscribe", "eth_lx_unsubscribe"),
		RPCEndpointConfig: newRPCEndpointConfig(config),
	}
	wsConfig.readLimit = DefaultWebsocketMaxMessageSize
	if err := httpServer.EnableWS(apis, wsConfig); err != nil {
		return nil, err
	}

	installTxPoolWSScopes(httpServer)

	tracker := stats.InitWSTracker(ctx.Context(), config.RPCStatsInterval)
	httpServer.addStopHook(tracker.Stop)

	configured = true
	return httpServer, nil
}

var serverTraceBakers = struct {
	sync.Mutex
	owners map[*keeper.TraceDB]*TraceBaker
}{owners: make(map[*keeper.TraceDB]*TraceBaker)}

func startServerTraceBaker(server *HTTPServer, api *DebugAPI, config TraceBakerConfig) {
	serverTraceBakers.Lock()
	baker := StartTraceBakerForDebugAPI(api, config)
	if baker == nil {
		serverTraceBakers.Unlock()
		return
	}
	cache := api.keeper.TraceDB()
	serverTraceBakers.owners[cache] = baker
	serverTraceBakers.Unlock()
	server.addStopHook(func() {
		serverTraceBakers.Lock()
		if serverTraceBakers.owners[cache] == baker {
			cache.SetTraceEnqueuer(nil)
			delete(serverTraceBakers.owners, cache)
		}
		serverTraceBakers.Unlock()
		baker.Stop()
	})
}

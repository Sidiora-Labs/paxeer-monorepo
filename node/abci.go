package app

import (
	"bytes"
	"context"
	"crypto/sha256"
	"fmt"
	"math/big"
	"time"

	"github.com/ethereum/go-ethereum/common"
	"github.com/holiman/uint256"
	"go.opentelemetry.io/otel/attribute"
	otelmetrics "go.opentelemetry.io/otel/metric"

	abci "github.com/Sidiora-Labs/Paxeer-X-Network/consensus/abci/types"
	tmproto "github.com/Sidiora-Labs/Paxeer-X-Network/consensus/proto/tendermint/types"
	seqkeeper "github.com/Sidiora-Labs/Paxeer-X-Network/modules/sequencer/keeper"
	seqtypes "github.com/Sidiora-Labs/Paxeer-X-Network/modules/sequencer/types"
	"github.com/Sidiora-Labs/Paxeer-X-Network/node/legacyabci"
	"github.com/Sidiora-Labs/Paxeer-X-Network/sdk/store/rootmulti"
	storev2_rootmulti "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/storev2/rootmulti"
	"github.com/Sidiora-Labs/Paxeer-X-Network/sdk/tasks"
	"github.com/Sidiora-Labs/Paxeer-X-Network/sdk/telemetry"
	sdk "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/types"
	sdkerrors "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/types/errors"
	"github.com/Sidiora-Labs/Paxeer-X-Network/sdk/types/legacytm"
	upgradetypes "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/x/upgrade/types"
	utilmetrics "github.com/Sidiora-Labs/Paxeer-X-Network/utils/metrics"
)

func (app *App) BeginBlock(
	ctx sdk.Context,
	height int64,
	votes []abci.VoteInfo,
	byzantineValidators []abci.Misbehavior,
	checkHeight bool,
) (res abci.ResponseBeginBlock) {
	spanCtx, beginBlockSpan := app.GetBaseApp().TracingInfo.StartWithContext("BeginBlock", ctx.TraceSpanContext())
	defer beginBlockSpan.End()
	ctx = ctx.WithTraceSpanContext(spanCtx)
	ctx = ctx.WithEventManager(sdk.NewEventManager())
	beginBlockStart := time.Now()
	defer func() {
		telemetry.MeasureSince(beginBlockStart, "abci", "begin_block") // TODO(PLT-327): remove once app_abci_begin_block_duration_seconds verified
		appMetrics.beginBlockDuration.Record(ctx.Context(), time.Since(beginBlockStart).Seconds())
	}()
	// inline begin block
	if checkHeight {
		if err := app.ValidateHeight(height); err != nil {
			panic(err)
		}
	}
	utilmetrics.GaugePaxdVersionAndCommit(app.versionInfo.Version, app.versionInfo.GitCommit) // TODO(PLT-327): remove once app_build_info observable gauge verified
	// check if we've reached a target height, if so, execute any applicable handlers
	if app.forkInitializer != nil {
		app.forkInitializer(ctx)
		app.forkInitializer = nil
	}
	if app.HardForkManager.TargetHeightReached(ctx) {
		app.HardForkManager.ExecuteForTargetHeight(ctx)
	}
	// apply the plan the node's own upgrade info file names, in the block it names
	// and before the module begin blockers, so the modules that plan initialises and
	// the values it writes are live for the rest of the block
	app.applyNamedUpgrade(ctx)
	if app.Sequenced(ctx, height) {
		if votes != nil {
			if err := app.SequencerKeeper.StoreVotes(ctx, height, votes); err != nil {
				panic(err)
			}
		}
		// Validators and the executor use the same decided votes for the previous height.
		var err error
		votes, err = app.SequencerKeeper.StoredVotes(ctx, height-1)
		if err != nil {
			panic(err)
		}
	}
	legacyabci.BeginBlock(ctx, height, votes, byzantineValidators, app.BeginBlockKeepers)
	return abci.ResponseBeginBlock{
		Events: sdk.MarkEventsToIndex(ctx.EventManager().ABCIEvents(), app.IndexEvents),
	}
}

func (app *App) MidBlock(ctx sdk.Context, height int64) []abci.Event {
	_, span := app.GetBaseApp().TracingInfo.StartWithContext("MidBlock", ctx.TraceSpanContext())
	defer span.End()
	return app.BaseApp.MidBlock(ctx, height)
}

func (app *App) EndBlock(ctx sdk.Context, height int64, blockGasUsed int64) (res abci.ResponseEndBlock) {
	spanCtx, span := app.GetBaseApp().TracingInfo.StartWithContext("EndBlock", ctx.TraceSpanContext())
	defer span.End()
	ctx = ctx.WithTraceSpanContext(spanCtx)
	endBlockStart := time.Now()
	defer func() {
		telemetry.MeasureSince(endBlockStart, "abci", "end_block") // TODO(PLT-327): remove once app_abci_end_block_duration_seconds verified
		appMetrics.endBlockDuration.Record(ctx.Context(), time.Since(endBlockStart).Seconds())
	}()
	ctx = ctx.WithEventManager(sdk.NewEventManager())
	moduleEndBlockStart := time.Now()
	defer func() {
		telemetry.MeasureSince(moduleEndBlockStart, "module", "total_end_block") // TODO(PLT-327): remove once app_abci_module_end_block_duration_seconds verified
		appMetrics.moduleEndBlockDuration.Record(ctx.Context(), time.Since(moduleEndBlockStart).Seconds())
	}()
	res.ValidatorUpdates = legacyabci.EndBlock(ctx, height, blockGasUsed, app.EndBlockKeepers)
	res.Events = sdk.MarkEventsToIndex(ctx.EventManager().ABCIEvents(), app.IndexEvents)
	if cp := app.GetConsensusParams(ctx); cp != nil {
		res.ConsensusParamUpdates = legacytm.ABCIToLegacyConsensusParams(cp)
	}
	return res
}

func (app *App) CheckTx(ctx context.Context, req *abci.RequestCheckTxV2) *abci.ResponseCheckTxV2 {
	wrapErr := func(err error) *abci.ResponseCheckTxV2 {
		space, code, _ := sdkerrors.ABCIInfo(err, false)
		return &abci.ResponseCheckTxV2{
			ResponseCheckTx: &abci.ResponseCheckTx{
				Codespace: space,
				Code:      code,
				Log:       err.Error(),
			},
		}
	}
	if req == nil {
		return wrapErr(sdkerrors.ErrInvalidRequest.Wrap("nil CheckTx request"))
	}
	_, span := app.GetBaseApp().TracingInfo.StartWithContext("CheckTx", ctx)
	defer span.End()
	checkTxStart := time.Now()
	defer func() {
		telemetry.MeasureSince(checkTxStart, "abci", "check_tx") // TODO(PLT-327): remove once app_abci_check_tx_duration_seconds verified
		appMetrics.checkTxDuration.Record(ctx, time.Since(checkTxStart).Seconds())
	}()
	sdkCtx := app.GetCheckTxContext(req.Tx, req.Type == abci.CheckTxTypeV2Recheck)
	if bytes.HasPrefix(req.Tx, []byte(seqtypes.SequenceBatchDomain)) {
		return wrapErr(seqkeeper.RefuseCheckTx(sdkCtx))
	}
	tx, err := app.txDecoder(req.Tx)
	if err != nil {
		return wrapErr(err)
	}
	checksum := sha256.Sum256(req.Tx)
	gInfo, result, txCtx, err := legacyabci.CheckTx(sdkCtx, tx, app.GetTxConfig(), &app.CheckTxKeepers, checksum, func(ctx sdk.Context) (sdk.Context, sdk.CacheMultiStore) {
		return app.CacheTxContext(ctx, checksum)
	}, app.GetCheckCtx, app.TracingInfo)
	if err != nil {
		return wrapErr(err)
	}

	res := &abci.ResponseCheckTxV2{
		ResponseCheckTx: &abci.ResponseCheckTx{
			GasWanted:    int64(gInfo.GasWanted), //nolint:gosec
			Data:         result.Data,
			Priority:     txCtx.Priority(),
			GasEstimated: int64(gInfo.GasEstimate), //nolint:gosec
		},
		EVMNonce:           txCtx.EVMNonce(),
		EVMHash:            txCtx.EVMTxHash(),
		EVMSenderAddress:   txCtx.EVMSenderAddress(),
		PaxSenderAddress:   txCtx.PaxSenderAddress(),
		IsEVM:              txCtx.IsEVM(),
		EVMRequiredBalance: bigIntToUint256(txCtx.EVMRequiredBalance()),
	}

	return res
}

func (app *App) EvmNonce(evmAddr common.Address) uint64 {
	return app.EvmKeeper.GetNonce(app.GetCheckCtx(), evmAddr)
}

func (app *App) EvmBalance(evmAddr common.Address, paxAddrBz []byte) uint256.Int {
	ctx := app.GetCheckCtx()
	balance := app.EvmKeeper.GetBalance(ctx, evmAddr[:])
	paxAddr := sdk.AccAddress(paxAddrBz)
	if !paxAddr.Equals(sdk.AccAddress(evmAddr[:])) {
		balance = new(big.Int).Add(balance, app.EvmKeeper.GetBalance(ctx, paxAddr))
	}
	return bigIntToUint256(balance)
}

func bigIntToUint256(x *big.Int) uint256.Int {
	if x == nil {
		return uint256.Int{}
	}
	y, overflow := uint256.FromBig(x)
	if overflow {
		panic(fmt.Sprintf("big.Int overflows uint256: %v", x))
	}
	return *y
}

func (app *App) DeliverTx(ctx sdk.Context, req abci.RequestDeliverTxV2, tx sdk.Tx, checksum [32]byte) abci.ResponseDeliverTx {
	deliverTxStart := time.Now()
	// ensure we carry the initial context from tracer here
	spanCtx, span := app.GetBaseApp().TracingInfo.StartWithContext("DeliverTx", ctx.TraceSpanContext())
	defer span.End()
	// update context with trace span new context
	ctx = ctx.WithTraceSpanContext(spanCtx)
	defer func() {
		utilmetrics.MeasureDeliverTxDuration(deliverTxStart)         // TODO(PLT-327): remove once app_abci_deliver_tx_duration_seconds verified
		telemetry.MeasureSince(deliverTxStart, "abci", "deliver_tx") // TODO(PLT-327): remove once app_abci_deliver_tx_duration_seconds verified
		appMetrics.deliverTxDuration.Record(ctx.Context(), time.Since(deliverTxStart).Seconds())
	}()

	gInfo := sdk.GasInfo{}
	resultStr := "successful"

	defer func() {
		telemetry.IncrCounter(1, "tx", "count")                             // TODO(PLT-327): remove once app_tx_count_total verified
		telemetry.IncrCounter(1, "tx", resultStr)                           // TODO(PLT-327): remove once app_tx_count_total verified
		telemetry.SetGauge(float32(gInfo.GasUsed), "tx", "gas", "used")     // TODO(PLT-327): remove once app_tx_gas_used verified
		telemetry.SetGauge(float32(gInfo.GasWanted), "tx", "gas", "wanted") // TODO(PLT-327): remove once app_tx_gas_wanted verified
		appMetrics.txCount.Add(ctx.Context(), 1, otelmetrics.WithAttributes(attribute.String("result", resultStr)))
	}()
	gInfo, result, anteEvents, resCtx, err := legacyabci.DeliverTx(ctx.WithTxBytes(req.Tx).WithTxSum(checksum), tx, app.GetTxConfig(), &app.DeliverTxKeepers, checksum, func(ctx sdk.Context) (sdk.Context, sdk.CacheMultiStore) {
		return app.CacheTxContext(ctx, checksum)
	}, app.RunMsgs, app.TracingInfo, app.AddCosmosEventsToEVMReceiptIfApplicable)
	if err != nil {
		resultStr = "failed"
		// if we have a result, use those events instead of just the anteEvents
		if result != nil {
			return sdkerrors.ResponseDeliverTxWithEvents(err, gInfo.GasWanted, gInfo.GasUsed, sdk.MarkEventsToIndex(result.Events, app.IndexEvents), app.GetBaseApp().Trace())
		}
		return sdkerrors.ResponseDeliverTxWithEvents(err, gInfo.GasWanted, gInfo.GasUsed, sdk.MarkEventsToIndex(anteEvents, app.IndexEvents), app.GetBaseApp().Trace())
	}

	res := abci.ResponseDeliverTx{
		GasWanted: int64(gInfo.GasWanted), //nolint:gosec
		GasUsed:   int64(gInfo.GasUsed),   //nolint:gosec
		Log:       result.Log,
		Data:      result.Data,
		Events:    sdk.MarkEventsToIndex(result.Events, app.IndexEvents),
	}
	if resCtx.IsEVM() {
		res.EvmTxInfo = &abci.EvmTxInfo{
			SenderAddress: resCtx.EVMSenderAddress().Hex(),
			Nonce:         resCtx.EVMNonce(),
			TxHash:        resCtx.EVMTxHash().Hex(),
			VmError:       result.EvmError,
		}
		// TODO: populate error data for EVM err
		if result.EvmError != "" {
			evmErr := sdkerrors.Wrap(sdkerrors.ErrEVMVMError, result.EvmError)
			res.Codespace, res.Code, res.Log = sdkerrors.ABCIInfo(evmErr, false)
			resultStr = "failed"
			return res
		}
	}
	return res
}

// DeliverTxBatch is not part of the ABCI specification, but this is here for code convention
func (app *App) DeliverTxBatch(ctx sdk.Context, req sdk.DeliverTxBatchRequest) (res sdk.DeliverTxBatchResponse) {
	deliverBatchStart := time.Now()
	defer func() {
		utilmetrics.MeasureDeliverBatchTxDuration(deliverBatchStart) // TODO(PLT-327): remove once app_abci_deliver_batch_tx_duration_seconds verified
		appMetrics.deliverBatchTxDuration.Record(ctx.Context(), time.Since(deliverBatchStart).Seconds())
	}()
	spanCtx, span := app.GetBaseApp().TracingInfo.StartWithContext("DeliverTxBatch", ctx.TraceSpanContext())
	defer span.End()
	// update context with trace span new context
	ctx = ctx.WithTraceSpanContext(spanCtx)
	responses := make([]*sdk.DeliverTxResult, 0, len(req.TxEntries))

	if len(req.TxEntries) == 0 {
		return sdk.DeliverTxBatchResponse{Results: responses}
	}

	// avoid overhead for empty batches
	scheduler := tasks.NewScheduler(app.ConcurrencyWorkers(), app.TracingInfo, app.DeliverTx)
	txRes, err := scheduler.ProcessAll(ctx, req.TxEntries)
	if err != nil {
		logger.Error("error while processing scheduler", "err", err)
		panic(err)
	}
	for _, tx := range txRes {
		responses = append(responses, &sdk.DeliverTxResult{Response: tx})
	}

	return sdk.DeliverTxBatchResponse{Results: responses}
}

// FinalizeBlock includes the committed block identity in the hash consensus
// records. HandlePreCommit writes the same identity during Commit; introducing
// that key only there would change the state after FinalizeBlock published it.
func (app *App) FinalizeBlock(ctx context.Context, req *abci.RequestFinalizeBlock) (*abci.ResponseFinalizeBlock, error) {
	res, err := app.BaseApp.FinalizeBlock(ctx, req)
	if err != nil {
		return res, err
	}
	if app.EvmKeeper.EthReplayConfig.Enabled || app.EvmKeeper.EthBlockTestConfig.Enabled {
		return res, nil
	}
	id := tmproto.BlockID{Hash: bytes.Clone(req.Hash)}
	bz, err := id.Marshal()
	if err != nil {
		return nil, fmt.Errorf("finalize committed block identity: %w", err)
	}
	// FinalizeBlocker has already written the selected sealed, optimistic or
	// deliver branch to the root. Include the commit-only marker before hashing
	// that root, without publishing LastBlockID before Commit succeeds.
	state := app.NewUncachedContext(false, *req.Header)
	state.KVStore(app.GetKey(upgradetypes.StoreKey)).Set(committedBlockIdentityKey, bz)
	res.AppHash = app.GetWorkingHash()
	return res, nil
}

func (app *App) Commit(ctx context.Context) (res *abci.ResponseCommit, err error) {
	if app.lightInvarianceErr != nil {
		return nil, fmt.Errorf("commit refused after failed light invariance: %w", app.lightInvarianceErr)
	}
	_, span := app.GetBaseApp().TracingInfo.StartWithContext("Commit", ctx)
	defer span.End()
	start := time.Now()
	res, err = app.BaseApp.Commit(ctx)
	if err == nil {
		app.publishLeaderSchedule()
		logHash := logger.Info
		if cfg := app.TmConfig; cfg != nil && cfg.Consensus != nil && cfg.Consensus.FollowerReducedSync {
			logHash = logger.Debug
		}
		logStore := func(name string, hash []byte) {
			logHash("committed store", "height", app.LastBlockHeight(), "store", name, "hash", fmt.Sprintf("%X", hash))
		}
		switch rs := app.CommitMultiStore().(type) {
		case *rootmulti.Store:
			for _, store := range rs.LastCommitInfo().StoreInfos {
				logStore(store.Name, store.CommitId.Hash)
			}
		case *storev2_rootmulti.Store:
			snapshot := rs.SnapshotSCStore()
			if snapshot == nil {
				logger.Error("committed store hashes unavailable: SC snapshot unsupported", "height", app.LastBlockHeight())
				break
			}
			for _, store := range snapshot.LastCommitInfo().StoreInfos {
				logStore(store.Name, store.CommitId.Hash)
			}
			if releaser, ok := snapshot.(interface{ ReleaseSnapshotRefs() error }); ok {
				if releaseErr := releaser.ReleaseSnapshotRefs(); releaseErr != nil {
					logger.Error("release committed store hash snapshot", "height", app.LastBlockHeight(), "err", releaseErr)
				}
			}
		}
	}
	elapsed := time.Since(start)
	// legacy: telemetry.MeasureSince in cosmos/baseapp/abci.go TODO(PLT-327)
	appMetrics.commitDuration.Record(ctx, elapsed.Seconds())
	app.RecordBenchmarkCommitTime(elapsed)
	// After a successful Commit, publish the pending eth_newHeads event
	// stashed by FinalizeBlocker. Subscribers see only committed state.
	if err == nil {
		height := app.LastBlockHeight()
		appHash, hashErr := app.CommittedAppHash(height)
		if hashErr != nil {
			return res, hashErr
		}
		if n, ok := app.blockHeaderNotifier.Get(); ok {
			if app.pendingBlockHeader != nil {
				app.pendingBlockHeader.AppHash = bytes.Clone(appHash)
				n.PublishStashed()
				app.pendingBlockHeader = nil
			}
		}
		if app.commitListener != nil {
			err = commitListener(app, height, appHash)
		}
	}
	return res, err
}

func commitListener(app *App, height int64, appHash []byte) (err error) {
	defer func() {
		if r := recover(); r != nil {
			logger.Error("commit listener panicked", "height", height, "panic", r)
		}
	}()
	if err := app.commitListener(height, appHash); err != nil {
		return fmt.Errorf("commit listener at height %d: %w", height, err)
	}
	return nil
}

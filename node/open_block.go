package app

import (
	"bytes"
	"encoding/json"
	"fmt"

	evmtypes "github.com/Sidiora-Labs/Paxeer-X-Network/modules/evm/types"
	seqtypes "github.com/Sidiora-Labs/Paxeer-X-Network/modules/sequencer/types"

	abci "github.com/Sidiora-Labs/Paxeer-X-Network/consensus/abci/types"
	pricefeedtypes "github.com/Sidiora-Labs/Paxeer-X-Network/modules/pricefeed/types"
	sdk "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/types"
)

// IsOpenAggregationLive reads the flag from the execution branch, including
// upgrades applied by this block's BeginBlock.
func (app *App) IsOpenAggregationLive(ctx sdk.Context) bool {
	return app.PricefeedKeeper.IsOpenAggregationLive(ctx)
}

func (app *App) OpenBlockOracle(ctx sdk.Context) {
	first := len(ctx.EventManager().Events())
	app.PricefeedKeeper.OpenAggregate(ctx)
	events := ctx.EventManager().Events()
	for i := first; i < len(events); i++ {
		indexed := sdk.MarkEventsToIndex([]abci.Event{abci.Event(events[i])}, app.IndexEvents)
		events[i] = sdk.Event(indexed[0])
	}
}

// ExecuteOpenPriceLane replays the leading price submissions at their original
// block positions. The caller runs BeginBlock and verifies the sequence batch
// first, then executes the remaining transactions starting at next.
func (app *App) ExecuteOpenPriceLane(ctx sdk.Context, txs [][]byte, typed []sdk.Tx, first int) (results []*abci.ExecTxResult, next int, events []abci.Event, err error) {
	if first < 0 || first > len(txs) || len(typed) != len(txs) {
		return nil, first, nil, fmt.Errorf("invalid price lane transaction positions")
	}
	if !app.IsOpenAggregationLive(ctx) {
		return nil, first, nil, nil
	}
	next = first
	for next < len(typed) && typed[next] != nil && pricefeedtypes.IsSubmissionTx(typed[next]) {
		next++
	}
	branch, write := ctx.CacheContext()
	oracle := branch.WithEventManager(sdk.NewEventManager())
	results = app.ProcessTxsSynchronousV2(branch, txs[:next], typed[:next], first)
	for i, result := range results {
		if result.Code != 0 {
			return nil, first, nil, fmt.Errorf("price lane transaction %d: %s (%s/%d)", first+i, result.Log, result.Codespace, result.Code)
		}
	}
	app.OpenBlockOracle(oracle)
	write()
	return results, next, sdk.MarkEventsToIndex(oracle.EventManager().ABCIEvents(), app.IndexEvents), nil
}

// ExecuteOpenBlockTransactions applies the price prefix before handing the
// remaining transactions to the selected execution engine. Transaction indices
// remain the positions authenticated by the sequence batch.
func (app *App) ExecuteOpenBlockTransactions(ctx sdk.Context, txs [][]byte, typed []sdk.Tx, first int) ([]*abci.ExecTxResult, sdk.Context, []abci.Event, error) {
	prices, next, events, err := app.ExecuteOpenPriceLane(ctx, txs, typed, first)
	if err != nil {
		return nil, ctx, nil, err
	}
	results, ctx, err := app.ExecuteTxsConcurrently(ctx, txs, typed, next)
	if err != nil {
		return nil, ctx, nil, err
	}
	return append(prices, results...), ctx, events, nil
}

// OpenAggregationAtHeight includes the scheduled activation when constructing
// the transaction order of the activation block. BeginBlock remains responsible
// for validating the plan and writing the live flag.
func (app *App) OpenAggregationAtHeight(ctx sdk.Context, height int64) bool {
	if app.IsOpenAggregationLive(ctx) {
		return true
	}
	plan, found := app.UpgradeKeeper.GetUpgradePlan(ctx.WithGasMeter(sdk.NewInfiniteGasMeter(1, 1)))
	if !found || plan.Name != GOAL2_PLAN_NAME || plan.Height != height {
		return false
	}
	var info struct {
		FirstInBlock bool `json:"first_in_block"`
	}
	return json.Unmarshal([]byte(plan.Info), &info) == nil && info.FirstInBlock
}

// SetProcessProposalHandler retains proposal validation and defers execution
// of live Open blocks to FinalizeBlock, where the price prefix and its boundary
// are applied together. This prevents speculative execution of the suffix
// before the oracle has been refreshed.
func (app *App) SetProcessProposalHandler(handler sdk.ProcessProposalHandler) {
	app.BaseApp.SetProcessProposalHandler(func(ctx sdk.Context, req *abci.RequestProcessProposal) (*abci.ResponseProcessProposal, error) {
		if app.OpenAggregationAtHeight(ctx, req.Header.Height) {
			app.optimisticProcessingInfoMutex.Lock()
			if app.optimisticProcessingInfo.Completion == nil {
				done := make(chan struct{})
				close(done)
				app.optimisticProcessingInfo = OptimisticProcessingInfo{Height: req.Header.Height, Hash: req.Hash, Completion: done, Aborted: true}
			}
			app.optimisticProcessingInfoMutex.Unlock()
		}
		return handler(ctx, req)
	})
}

// SetFinalizeBlocker installs the Open execution boundary while retaining the
// existing finalizer for earlier blocks and matching sealed leader layers.
func (app *App) SetFinalizeBlocker(finalize sdk.FinalizeBlocker) {
	app.BaseApp.SetFinalizeBlocker(func(ctx sdk.Context, req *abci.RequestFinalizeBlock) (*abci.ResponseFinalizeBlock, error) {
		if !app.OpenAggregationAtHeight(ctx, req.Header.Height) {
			return finalize(ctx, req)
		}
		if source, ok := app.sequencerSource.(interface{ SealForFinalize(int64, [][]byte) error }); ok {
			if err := source.SealForFinalize(req.Header.Height, req.Txs); err != nil {
				return nil, err
			}
		}
		sealed, err := app.sealedBlockForFinalize()
		if err != nil {
			return nil, err
		}
		if sealed != nil && sealed.Height == req.Header.Height && app.Sequenced(ctx, req.Header.Height) {
			matches := len(sealed.Txs) == len(req.Txs)
			for i := 0; matches && i < len(req.Txs); i++ {
				matches = bytes.Equal(sealed.Txs[i], req.Txs[i])
			}
			if matches {
				return finalize(ctx, req)
			}
		}
		if done := app.GetOptimisticProcessingInfo().Completion; done != nil {
			<-done
		}
		return app.finalizeOpenBlock(ctx, req)
	})
}

func (app *App) finalizeOpenBlock(ctx sdk.Context, req *abci.RequestFinalizeBlock) (response *abci.ResponseFinalizeBlock, err error) {
	defer app.ClearOptimisticProcessingInfo()
	defer app.sendEVMServerStartSignals()
	defer app.EndBenchmarkBlockProcessing()
	defer func() {
		if recovered := recover(); recovered != nil {
			if upgradePanicRe.MatchString(fmt.Sprint(recovered)) {
				panic(recovered)
			}
			response = nil
			err = fmt.Errorf("ProcessBlock panic: %v", recovered)
		}
	}()
	notifier, hasNotifier := app.blockHeaderNotifier.Get()
	if hasNotifier {
		notifier.ClearStash()
	}
	app.pendingBlockHeader = nil
	ctx = ctx.WithBlockHeader(*req.Header).WithHeaderHash(req.Hash)
	ctx, branch := app.CacheContext(ctx)
	ctx = ctx.WithIsOCCEnabled(app.OccEnabled())
	first := 0
	var batch seqtypes.MsgSequenceBatch
	if app.Sequenced(ctx, req.Header.Height) {
		if len(req.Txs) == 0 {
			return nil, seqtypes.ErrInvalidSequenceBatch.Wrap("sequenced block has no sequence batch")
		}
		batch, err = DecodeSequenceBatch(req.Txs[0])
		if err != nil {
			return nil, err
		}
		first = 1
	}
	begin := app.BeginBlock(ctx, req.Header.Height, req.DecidedLastCommit.Votes, req.ByzantineValidators, true)
	app.RefreshPrecompiles(ctx)
	typed := append(make([]sdk.Tx, first), app.DecodeTransactionsConcurrently(ctx, req.Txs[first:])...)
	if first == 1 {
		if err := seqtypes.VerifyBatchTxs(batch, app.sequencedActivityIDs(req.Txs[1:], typed[1:])); err != nil {
			recordSequencedHalt(ctx.Context())
			return nil, sequencedHalt(req.Header.Height, err)
		}
		if err := app.SequencerKeeper.DeliverSequenceBatch(ctx.WithTxIndex(0), batch); err != nil {
			recordSequencedHalt(ctx.Context())
			return nil, sequencedHalt(req.Header.Height, err)
		}
	}
	messages := make([]*evmtypes.MsgEVMTransaction, len(typed))
	for i := first; i < len(typed); i++ {
		messages[i] = app.GetEVMMsg(typed[i])
	}
	results, state, openEvents, err := app.ExecuteOpenBlockTransactions(ctx, req.Txs, typed, first)
	if err != nil {
		return nil, err
	}
	if first == 1 {
		results = append([]*abci.ExecTxResult{{}}, results...)
	}
	events, end, err := app.CompleteBlock(state, req.Header.Height, results, messages)
	if err != nil {
		return nil, err
	}
	events = append(append(begin.Events, openEvents...), events...)
	branch.Write()
	app.SetDeliverStateToCommit()
	if app.EvmKeeper.EthReplayConfig.Enabled || app.EvmKeeper.EthBlockTestConfig.Enabled {
		return &abci.ResponseFinalizeBlock{}, nil
	}
	if err := app.finalizeProgramsOccupancy(ctx); err != nil {
		return nil, err
	}
	params := app.GetConsensusParamsForStateToCommit()
	cms := app.WriteState()
	if err := app.LightInvarianceChecks(ctx.Context(), cms, app.lightInvarianceConfig); err != nil {
		return nil, err
	}
	result := app.getFinalizeBlockResponse(app.GetWorkingHash(), events, results, end, params)
	if hasNotifier {
		if err := app.stashBlockHeader(notifier, req, &result); err != nil {
			return nil, err
		}
	}
	app.ProcessBenchmarkReceipts(ctx)
	return &result, nil
}

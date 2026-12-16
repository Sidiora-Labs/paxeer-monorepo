package sequencer_test

import (
	"crypto/sha256"
	"fmt"
	"math/big"
	"testing"
	"time"

	abci "github.com/Sidiora-Labs/Paxeer-X-Network/consensus/abci/types"
	tmproto "github.com/Sidiora-Labs/Paxeer-X-Network/consensus/proto/tendermint/types"
	tmtypes "github.com/Sidiora-Labs/Paxeer-X-Network/consensus/types"
	pricefeedkeeper "github.com/Sidiora-Labs/Paxeer-X-Network/modules/pricefeed/keeper"
	pricefeedtypes "github.com/Sidiora-Labs/Paxeer-X-Network/modules/pricefeed/types"
	app "github.com/Sidiora-Labs/Paxeer-X-Network/node"
	"github.com/Sidiora-Labs/Paxeer-X-Network/node/sequencer"
	"github.com/Sidiora-Labs/Paxeer-X-Network/node/sequencer/wal"
	sdk "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/types"
	"github.com/Sidiora-Labs/Paxeer-X-Network/sdk/x/staking"
	stakingtypes "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/x/staking/types"
	"github.com/Sidiora-Labs/Paxeer-X-Network/tests/occ/utils"
	"github.com/holiman/uint256"
	"github.com/stretchr/testify/require"
)

func newPriceLaneHarness(t *testing.T, live bool) (*sourceHarness, utils.TestAcct, utils.TestAcct) {
	t.Helper()
	feeder, sender := utils.NewSigner(), utils.NewSigner()
	h := newSourceHarness(t, openHeight, func(ctx sdk.Context, a *app.App) {
		validators := a.StakingKeeper.GetAllValidators(ctx)
		require.Len(t, validators, 1)
		operator := validators[0].GetOperator()
		bond := sdk.NewCoin(a.StakingKeeper.BondDenom(ctx), a.StakingKeeper.PowerReduction(ctx).MulRaw(100))
		require.NoError(t, a.BankKeeper.MintCoins(ctx, "mint", sdk.NewCoins(bond)))
		require.NoError(t, a.BankKeeper.SendCoinsFromModuleToAccount(ctx, "mint", sdk.AccAddress(operator), sdk.NewCoins(bond)))
		_, err := staking.NewHandler(a.StakingKeeper)(ctx, stakingtypes.NewMsgDelegate(sdk.AccAddress(operator), operator, bond))
		require.NoError(t, err)
		_, err = a.StakingKeeper.ApplyAndReturnValidatorSetUpdates(ctx)
		require.NoError(t, err)
		require.NoError(t, pricefeedkeeper.InitV6120(ctx, a.PricefeedKeeper))
		params := a.PricefeedKeeper.GetParams(ctx)
		params.MinSources = 1
		require.NoError(t, a.PricefeedKeeper.SetParams(ctx, params))
		_, _, err = a.PricefeedKeeper.RegisterFeedKey(ctx, operator, feeder.PrivateKey.PubKey().Bytes())
		require.NoError(t, err)
		a.PricefeedKeeper.SetGoal2Flags(ctx, pricefeedtypes.Goal2Flags{OpenAggregationLive: live, V2Live: true})
	}, feeder, sender)
	t.Cleanup(func() { require.NoError(t, h.app.Close()) })
	return h, feeder, sender
}

func priceLaneSubmission(t *testing.T, h *sourceHarness, feeder utils.TestAcct) []byte {
	t.Helper()
	return signCosmos(t, h.committedCtx(), h.harness, feeder, 200_000, &pricefeedtypes.MsgSubmitPrices{
		Feeder: feeder.AccountAddress.String(), Observations: []pricefeedtypes.Observation{{
			MarketId: 0, Sequence: 1, IndexPrice: sdk.NewIntWithDecimal(1000, 18).String(),
			MarkPrice: sdk.NewIntWithDecimal(1001, 18).String(), SourceTimestampMs: uint64(h.genesis.Add(time.Second).UnixMilli()),
		}},
	}, sdk.NewCoins())
}

func TestPriceLaneStablePartition(t *testing.T) {
	h, feeder, sender := newPriceLaneHarness(t, true)
	price := priceLaneSubmission(t, h, feeder)
	_, ordinary := transfer(t, sender, 0, sender.EvmAddress, big.NewInt(1))
	invalid := []byte{0xff}
	prices, rest := sequencer.PriceLane(h.app.GetTxConfig().TxDecoder(), [][]byte{ordinary, price, invalid, price})
	require.Equal(t, [][]byte{price, price}, prices)
	require.Equal(t, [][]byte{ordinary, invalid}, rest)
}

func TestPriceLaneLeaderFollowerAndSnapshots(t *testing.T) {
	for _, live := range []bool{false, true} {
		t.Run(fmt.Sprintf("live_%t", live), func(t *testing.T) {
			h, feeder, sender := newPriceLaneHarness(t, live)
			ms := h.open()
			before := h.openCtx()
			price := priceLaneSubmission(t, h, feeder)
			accepted, err := h.exec.Accept(price)
			require.NoError(t, err)
			require.Zero(t, accepted.Result.Code, accepted.Result.Log)
			require.NoError(t, sequencer.FinishPriceLane(h.exec))
			snapshot := h.openCtx()
			opened, err := h.app.PricefeedKeeper.GetPrice(snapshot, 0)
			require.NoError(t, err)
			require.Equal(t, live, opened.Fresh)
			old, err := h.app.PricefeedKeeper.GetPrice(before, 0)
			require.NoError(t, err)
			require.False(t, old.Fresh, "the old snapshot must remain unchanged")
			_, ordinary := transfer(t, sender, 0, sender.EvmAddress, big.NewInt(1))
			_, err = h.exec.Accept(ordinary)
			require.NoError(t, err)
			block, err := h.src.Seal(t.Context(), openHeight)
			require.NoError(t, err)
			sealed := h.src.Sealed()
			h.app.SetSequencerSource(nil)
			header := tmproto.Header{ChainID: testChainID, Height: openHeight, Time: time.UnixMilli(ms), ProposerAddress: h.proposer}
			response, err := h.app.FinalizeBlock(t.Context(), &abci.RequestFinalizeBlock{Header: &header, Txs: append([][]byte{block.Batch}, block.Txs.ToSliceOfBytes()...)})
			require.NoError(t, err)
			require.Equal(t, sealed.Results, response.TxResults)
			require.Equal(t, sdk.MarkEventsToIndex(sealed.Events, h.app.IndexEvents), response.Events)
			ctx := h.app.NewUncachedContext(false, header)
			follower, err := h.app.PricefeedKeeper.GetPrice(ctx, 0)
			require.NoError(t, err)
			leader, err := h.app.PricefeedKeeper.GetPrice(sealed.Context(), 0)
			require.NoError(t, err)
			require.Equal(t, leader, follower)
			leaderExt, _ := h.app.PricefeedKeeper.GetAggregateExt(sealed.Context(), 0)
			followerExt, _ := h.app.PricefeedKeeper.GetAggregateExt(ctx, 0)
			require.Equal(t, leaderExt, followerExt)
			require.Equal(t, h.app.EvmKeeper.GetNonce(sealed.Context(), sender.EvmAddress), h.app.EvmKeeper.GetNonce(ctx, sender.EvmAddress))
		})
	}
}

func TestPriceLaneConsensusAdmissionDoesNotRepeat(t *testing.T) {
	h, feeder, sender := newPriceLaneHarness(t, true)
	ms := h.open()
	rep, _, _ := leaseStandaloneReplicator(t, nil)
	_, err := rep.Release(t.Context(), &wal.Open{Height: uint64(openHeight), OpenTimeMs: uint64(ms), BaseFee: uint256.NewInt(0)})
	require.NoError(t, err)
	metrics, _ := newSequencerMetricsReader(t)
	source := sequencer.NewReceiptSource(16)
	accepter := sequencer.NewAccepter(h.r, rep, source, metrics)
	h.src.SetAccepter(accepter)
	price := priceLaneSubmission(t, h, feeder)
	_, ordinary := transfer(t, sender, 0, sender.EvmAddress, big.NewInt(1))
	txs := tmtypes.Txs{ordinary, price}
	admitted, processed, err := h.src.AdmitWithAcknowledgements(t.Context(), openHeight, txs)
	require.NoError(t, err)
	require.Equal(t, 2, admitted)
	require.Equal(t, 2, processed)
	admitted, processed, err = h.src.AdmitWithAcknowledgements(t.Context(), openHeight, txs)
	require.NoError(t, err)
	require.Equal(t, 2, admitted)
	require.Equal(t, 2, processed)
	block, err := h.src.Seal(t.Context(), openHeight)
	require.NoError(t, err)
	require.Equal(t, tmtypes.Txs{price, ordinary}, block.Txs)
	require.Equal(t, uint64(1), h.app.AccountKeeper.GetAccount(h.src.Sealed().Context(), feeder.AccountAddress).GetSequence())
	require.Equal(t, sourceLastSeq+2, h.src.Sealed().Batch.ToSeq)
	id := sha256.Sum256(price)
	send, err := source.SequencerSend(id)
	require.NoError(t, err)
	require.NotNil(t, send)
}

func TestPriceLaneWALReplayPreservesReceipts(t *testing.T) {
	h, feeder, sender := newPriceLaneHarness(t, true)
	ms := h.open()
	price := priceLaneSubmission(t, h, feeder)
	_, ordinary := transfer(t, sender, 0, sender.EvmAddress, big.NewInt(1))
	entries := []wal.Entry{
		&wal.Committed{Height: uint64(committedTip), LastSeq: sourceLastSeq},
		&wal.Open{Height: uint64(openHeight), OpenTimeMs: uint64(ms), BaseFee: uint256.NewInt(0)},
	}
	for _, tx := range [][]byte{price, ordinary} {
		acc, receipt, err := h.r.Accept(tx)
		require.NoError(t, err)
		entries = append(entries, &wal.Accept{Height: uint64(acc.Height), Seq: acc.Seq, Tx: tx, Receipt: receipt})
	}
	original, err := h.exec.Seal(openHeight)
	require.NoError(t, err)
	originalPrice, err := h.app.PricefeedKeeper.GetPrice(original.Ctx, 0)
	require.NoError(t, err)
	require.True(t, originalPrice.Fresh)
	log := reopenReplayWAL(t, entries...)
	for _, mode := range []sequencer.Mode{sequencer.ModeSequential, sequencer.ModeMicroBatch} {
		t.Run(mode.String(), func(t *testing.T) {
			exec, err := sequencer.NewExecutor(h.app, sequencer.Options{
				Mode: mode, ChainID: testChainID, ProposerAddress: h.proposer,
				LastSeq: sourceLastSeq, LastSeqHash: sourcePrevSeqHash,
				MicroBatch: sequencer.MicroBatchOptions{Window: time.Millisecond, MaxCount: 8},
			})
			require.NoError(t, err)
			r, err := sequencer.NewReceipter(exec, h.app, &h.app.EvmKeeper, h.key, receiptModuleID)
			require.NoError(t, err)
			result, err := log.Replay(sequencer.NewAppReplayer(exec, r))
			require.NoError(t, err)
			require.Equal(t, 2, result.Accepts)
			replayed, err := exec.Seal(openHeight)
			require.NoError(t, err)
			require.Equal(t, original.Results, replayed.Results)
			require.Equal(t, original.LastSeqHash, replayed.LastSeqHash)
			require.Equal(t, original.BeginBlockEvents, replayed.BeginBlockEvents)
			replayedPrice, err := h.app.PricefeedKeeper.GetPrice(replayed.Ctx, 0)
			require.NoError(t, err)
			require.Equal(t, originalPrice, replayedPrice)
		})
	}
}

func TestPriceLaneLatePrefixMatchesFollower(t *testing.T) {
	for _, mode := range []sequencer.Mode{sequencer.ModeSequential, sequencer.ModeMicroBatch} {
		t.Run(mode.String(), func(t *testing.T) {
			h, feeder, sender := newPriceLaneHarness(t, true)
			if mode == sequencer.ModeMicroBatch {
				exec, err := sequencer.NewExecutor(h.app, sequencer.Options{
					Mode: mode, ChainID: testChainID, ProposerAddress: h.proposer,
					LastSeq: sourceLastSeq, LastSeqHash: sourcePrevSeqHash,
					MicroBatch: sequencer.MicroBatchOptions{Window: time.Millisecond, MaxCount: 8},
				})
				require.NoError(t, err)
				h.exec = exec
				h.src, err = sequencer.NewConsensusSource(h.app, exec, h.key)
				require.NoError(t, err)
			}
			ms := h.open()
			require.NoError(t, sequencer.FinishPriceLane(h.exec))
			price := priceLaneSubmission(t, h, feeder)
			_, err := h.exec.Accept(price)
			require.ErrorContains(t, err, sequencer.ErrPriceLaneClosed.Error())
			_, ordinary := transfer(t, sender, 0, sender.EvmAddress, big.NewInt(1))
			_, err = h.exec.Accept(ordinary)
			require.NoError(t, err)
			_, err = h.exec.Accept(price)
			require.NoError(t, err)
			block, err := h.src.Seal(t.Context(), openHeight)
			require.NoError(t, err)
			sealed := h.src.Sealed()
			h.app.SetSequencerSource(nil)
			header := tmproto.Header{ChainID: testChainID, Height: openHeight, Time: time.UnixMilli(ms), ProposerAddress: h.proposer}
			response, err := h.app.FinalizeBlock(t.Context(), &abci.RequestFinalizeBlock{Header: &header, Txs: append([][]byte{block.Batch}, block.Txs.ToSliceOfBytes()...)})
			require.NoError(t, err)
			require.Equal(t, sealed.Results, response.TxResults)
			require.Equal(t, sdk.MarkEventsToIndex(sealed.Events, h.app.IndexEvents), response.Events)
		})
	}
}

func TestPriceLaneDirectMicroBatchRefreshesBeforeSuffix(t *testing.T) {
	h, feeder, sender := newPriceLaneHarness(t, true)
	exec, err := sequencer.NewMicroBatch(h.app, microbatchOptions(h.harness), sequencer.MicroBatchOptions{Window: time.Millisecond, MaxCount: 8})
	require.NoError(t, err)
	require.NoError(t, exec.Open(openHeight, h.genesis.Add(time.Second).UnixMilli()))
	_, err = exec.Accept(priceLaneSubmission(t, h, feeder))
	require.NoError(t, err)
	_, ordinary := transfer(t, sender, 0, sender.EvmAddress, big.NewInt(1))
	_, err = exec.Accept(ordinary)
	require.NoError(t, err)
	snapshot, err := exec.Snapshot()
	require.NoError(t, err)
	price, err := h.app.PricefeedKeeper.GetPrice(snapshot, 0)
	require.NoError(t, err)
	require.True(t, price.Fresh, "the suffix must run after Open aggregation")
	_, err = exec.Seal(openHeight)
	require.NoError(t, err)
}

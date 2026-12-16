package app_test

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"math/big"
	"os"
	"path/filepath"
	"testing"
	"time"

	abci "github.com/Sidiora-Labs/Paxeer-X-Network/consensus/abci/types"
	tmconfig "github.com/Sidiora-Labs/Paxeer-X-Network/consensus/config"
	"github.com/Sidiora-Labs/Paxeer-X-Network/consensus/privval"
	tmproto "github.com/Sidiora-Labs/Paxeer-X-Network/consensus/proto/tendermint/types"
	tmtypes "github.com/Sidiora-Labs/Paxeer-X-Network/consensus/types"
	evmtypes "github.com/Sidiora-Labs/Paxeer-X-Network/modules/evm/types"
	"github.com/Sidiora-Labs/Paxeer-X-Network/modules/evm/types/ethtx"
	pricefeedkeeper "github.com/Sidiora-Labs/Paxeer-X-Network/modules/pricefeed/keeper"
	pricefeedtypes "github.com/Sidiora-Labs/Paxeer-X-Network/modules/pricefeed/types"
	seqtypes "github.com/Sidiora-Labs/Paxeer-X-Network/modules/sequencer/types"
	app "github.com/Sidiora-Labs/Paxeer-X-Network/node"
	"github.com/Sidiora-Labs/Paxeer-X-Network/node/sequencer"
	"github.com/Sidiora-Labs/Paxeer-X-Network/precompiles"
	"github.com/Sidiora-Labs/Paxeer-X-Network/precompiles/pmmmath"
	feedprecompile "github.com/Sidiora-Labs/Paxeer-X-Network/precompiles/pricefeed"
	"github.com/Sidiora-Labs/Paxeer-X-Network/sdk/baseapp"
	clienttx "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/client/tx"
	sdked25519 "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/crypto/keys/ed25519"
	sdk "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/types"
	"github.com/Sidiora-Labs/Paxeer-X-Network/sdk/types/tx/signing"
	authsigning "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/x/auth/signing"
	"github.com/Sidiora-Labs/Paxeer-X-Network/sdk/x/staking"
	stakingtypes "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/x/staking/types"
	upgradetypes "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/x/upgrade/types"
	"github.com/Sidiora-Labs/Paxeer-X-Network/tests/occ/utils"
	"github.com/ethereum/go-ethereum/accounts/abi"
	"github.com/ethereum/go-ethereum/common"
	ethtypes "github.com/ethereum/go-ethereum/core/types"
	"github.com/stretchr/testify/require"
	dbm "github.com/tendermint/tm-db"
)

func TestGoal2GigaMathFallsBackToOrdinaryPath(t *testing.T) {
	for _, height := range []int64{26_299_999, 26_300_000} {
		t.Run(fmt.Sprint(height), func(t *testing.T) { runGoal2GigaMathFallback(t, height) })
	}
}

func runGoal2GigaMathFallback(t *testing.T, height int64) {
	previousOCC := app.EnableOCC
	previousSkipResultsHash := tmtypes.SkipLastResultsHashValidation.Load()
	app.EnableOCC = true
	t.Cleanup(func() {
		app.EnableOCC = previousOCC
		tmtypes.SkipLastResultsHashValidation.Store(previousSkipResultsHash)
	})

	const gas uint64 = 100_000
	timestamp := time.Unix(1_800_000_000, 0).UTC()
	validator := utils.NewTestAccounts(1)[0]
	payer := utils.NewSigner()
	address := common.HexToAddress(pmmmath.PmmMathAddress)
	recipient := utils.NewSigner()
	mathContract, err := pmmmath.NewPrecompile()
	require.NoError(t, err)
	mathABI := mathContract.GetABI()
	input, err := mathABI.Pack("solveTarget", big.NewInt(100), big.NewInt(0), big.NewInt(1), big.NewInt(0))
	require.NoError(t, err)
	newBlock := func(giga bool) *app.TestWrapper {
		a := app.SetupWithSc(t, true, true, app.TestAppOpts{
			UseSc: true, EnableGiga: true, EnableGigaOCC: true,
		}, func(ba *baseapp.BaseApp) {
			ba.SetOccEnabled(true)
			ba.SetConcurrencyWorkers(1)
		})
		t.Cleanup(func() { require.NoError(t, a.Close()) })
		genesis, err := json.Marshal(app.NewDefaultGenesisState(app.MakeEncodingConfig().Marshaler))
		require.NoError(t, err)
		_, err = a.InitChain(context.Background(), &abci.RequestInitChain{
			ChainId:         chainsBlockChainID,
			Time:            timestamp,
			InitialHeight:   height,
			ConsensusParams: app.DefaultConsensusParams,
			AppStateBytes:   genesis,
		})
		require.NoError(t, err)
		a.GigaExecutorEnabled = giga
		ctx := a.NewContext(false, tmproto.Header{
			Height: height, ChainID: chainsBlockChainID, Time: timestamp,
			ProposerAddress: validator.PublicKey.Address(),
		})
		ctx = ctx.WithConsensusParams(a.GetConsensusParams(ctx))
		w := &app.TestWrapper{App: a, Ctx: ctx}
		w.App.DistrKeeper.SetPreviousProposerConsAddr(w.Ctx, sdk.ConsAddress(validator.PublicKey.Address()))
		w.App.UpgradeKeeper.SetDone(w.Ctx, app.MergeUpgrade)
		w.App.UpgradeKeeper.ApplyUpgrade(w.Ctx, upgradetypes.Plan{Name: app.GOAL2_PLAN_NAME, Height: height})
		w.App.RefreshPrecompiles(w.Ctx)
		w.App.EvmKeeper.SetAddressMapping(w.Ctx, payer.AccountAddress, payer.EvmAddress)
		w.App.EvmKeeper.SetAddressMapping(w.Ctx, recipient.AccountAddress, recipient.EvmAddress)
		require.Contains(t, w.App.EvmKeeper.CustomPrecompiles(w.Ctx), address)
		funding := sdk.NewCoins(sdk.NewInt64Coin("uhpx", 1_000_000_000))
		require.NoError(t, a.BankKeeper.MintCoins(ctx, "mint", funding))
		require.NoError(t, a.BankKeeper.SendCoinsFromModuleToAccount(ctx, "mint", payer.AccountAddress, funding))
		require.Equal(t, uint64(0), w.App.EvmKeeper.GetNonce(w.Ctx, payer.EvmAddress))
		return w
	}
	ordinary := newBlock(false)
	giga := newBlock(true)

	encode := func(nonce uint64, to common.Address, value *big.Int, data []byte) ([]byte, *ethtypes.Transaction) {
		t.Helper()
		chainID := ordinary.App.EvmKeeper.ChainID(ordinary.Ctx)
		signed, err := ethtypes.SignTx(ethtypes.NewTx(&ethtypes.LegacyTx{
			Nonce: nonce, GasPrice: big.NewInt(500_000_000_000), Gas: gas,
			To: &to, Value: value, Data: data,
		}), ethtypes.LatestSignerForChainID(chainID), payer.EvmPrivateKey)
		require.NoError(t, err)
		txData, err := ethtx.NewTxDataFromTx(signed)
		require.NoError(t, err)
		msg, err := evmtypes.NewMsgEVMTransaction(txData)
		require.NoError(t, err)
		txConfig := app.MakeEncodingConfig().TxConfig
		builder := txConfig.NewTxBuilder()
		require.NoError(t, builder.SetMsgs(msg))
		builder.SetGasLimit(gas)
		tx, err := txConfig.TxEncoder()(builder.GetTx())
		require.NoError(t, err)
		return tx, signed
	}
	call, signed := encode(0, address, big.NewInt(0), input)
	transfer, _ := encode(1, recipient.EvmAddress, big.NewInt(1), nil)
	txs := [][]byte{call, transfer}

	before := mergeFallbackCounter(t)
	want := runMergeFallbackBlock(t, ordinary, txs...)
	require.Equal(t, before, mergeFallbackCounter(t))
	require.True(t, giga.App.GigaExecutorEnabled)
	require.True(t, giga.App.GigaOCCEnabled)
	var got []*abci.ExecTxResult
	if height == 26_300_000 {
		got = gigaV6120FailFast(t, giga, txs...)
	} else {
		got = runMergeFallbackBlock(t, giga, txs...)
	}
	require.Equal(t, before+1, mergeFallbackCounter(t))
	require.Equal(t, want, got)

	var msgData sdk.TxMsgData
	require.NoError(t, msgData.Unmarshal(got[0].Data))
	require.Len(t, msgData.Data, 1)
	var response evmtypes.MsgEVMTransactionResponse
	require.NoError(t, response.Unmarshal(msgData.Data[0].Data))
	require.Empty(t, response.VmError)
	require.Equal(t, signed.Hash().Hex(), response.Hash)
	require.Positive(t, response.GasUsed)
	values, err := mathABI.Unpack("solveTarget", response.ReturnData)
	require.NoError(t, err)
	require.Equal(t, []interface{}{big.NewInt(100)}, values)
	for _, w := range []*app.TestWrapper{ordinary, giga} {
		require.Equal(t, uint64(2), w.App.EvmKeeper.GetNonce(w.Ctx, payer.EvmAddress))
		require.Equal(t, big.NewInt(0), w.App.EvmKeeper.GetBalance(w.Ctx, address[:]))
		require.Equal(t, big.NewInt(1), w.App.EvmKeeper.GetBalance(w.Ctx, recipient.AccountAddress))
	}
	require.Equal(t,
		ordinary.App.EvmKeeper.GetBalance(ordinary.Ctx, payer.AccountAddress),
		giga.App.EvmKeeper.GetBalance(giga.Ctx, payer.AccountAddress))
}

func TestGoal2LeaderFollowerActivationAndReopen(t *testing.T) {
	for _, giga := range []bool{false, true} {
		t.Run(fmt.Sprintf("giga_%t", giga), func(t *testing.T) {
			previousOCC := app.EnableOCC
			app.EnableOCC = true
			t.Cleanup(func() { app.EnableOCC = previousOCC })
			at := time.Unix(1_800_000_000, 0).UTC()
			validator := sdked25519.GenPrivKey().PubKey()
			feeder, sender := utils.NewSigner(), utils.NewSigner()
			options := func(ba *baseapp.BaseApp) { ba.SetOccEnabled(true); ba.SetConcurrencyWorkers(2) }
			var w *app.TestWrapper
			if giga {
				w = app.NewGigaTestWrapper(t, at, validator, true, true, options)
			} else {
				w = app.NewTestWrapperWithSc(t, at, validator, true, options)
			}
			a, ctx := w.App, w.Ctx
			operator := sdk.ValAddress(validator.Address())
			bond := sdk.NewCoin(a.StakingKeeper.BondDenom(ctx), a.StakingKeeper.PowerReduction(ctx).MulRaw(100))
			w.FundAcc(sdk.AccAddress(operator), sdk.NewCoins(bond))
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
			for _, account := range []utils.TestAcct{feeder, sender} {
				a.EvmKeeper.SetAddressMapping(ctx, account.AccountAddress, account.EvmAddress)
				w.FundAcc(account.AccountAddress, sdk.NewCoins(sdk.NewInt64Coin("uhpx", 1_000_000_000)))
			}
			require.NoError(t, a.SequencerKeeper.InitGenesis(ctx, seqtypes.GenesisState{
				ActivationHeight: 2, Leaders: [][32]byte{[32]byte(validator.Bytes())},
				ReceiptKeys: []seqtypes.ReceiptKey{{KeyId: [32]byte(sequencerKeyID), PublicKey: [32]byte(sequencerPublicKey()), FirstHeight: 1, LastHeight: 100}},
			}))
			a.UpgradeKeeper.SetDone(ctx, app.V6120Upgrade)
			a.UpgradeKeeper.SetDone(ctx, app.MergeUpgrade)
			require.NoError(t, a.UpgradeKeeper.DumpUpgradeInfoWithInfoToDisk(3, app.GOAL2_PLAN_NAME, `{"first_in_block":true}`))
			path, err := a.UpgradeKeeper.GetUpgradeInfoPath()
			require.NoError(t, err)
			leaderHome, followerHome := filepath.Dir(filepath.Dir(path)), t.TempDir()
			_, err = a.FinalizeBlock(t.Context(), &abci.RequestFinalizeBlock{Header: &tmproto.Header{ChainID: sequencedChainID, Height: 1, Time: at, ProposerAddress: validator.Address()}})
			require.NoError(t, err)
			_, err = a.Commit(t.Context())
			require.NoError(t, err)
			require.NoError(t, a.Close())
			require.NoError(t, filepath.WalkDir(leaderHome, func(path string, entry os.DirEntry, walkErr error) error {
				if walkErr != nil {
					return walkErr
				}
				relative, err := filepath.Rel(leaderHome, path)
				if err != nil {
					return err
				}
				destination := filepath.Join(followerHome, relative)
				if entry.IsDir() {
					return os.MkdirAll(destination, 0o700)
				}
				if entry.Type()&os.ModeSymlink != 0 {
					target, err := os.Readlink(path)
					if err != nil {
						return err
					}
					return os.Symlink(target, destination)
				}
				data, err := os.ReadFile(path)
				if err != nil {
					return err
				}
				return os.WriteFile(destination, data, 0o600)
			}))
			reopen := func(home string) *app.App {
				return app.New(dbm.NewMemDB(), nil, true, map[int64]bool{}, home, 1, true, tmconfig.TestConfig(), app.MakeEncodingConfig(), nil,
					app.TestAppOpts{UseSc: true, EnableGiga: giga, EnableGigaOCC: giga}, app.EmptyWasmOpts, nil, options)
			}
			leader, follower := reopen(leaderHome), reopen(followerHome)
			t.Cleanup(func() { require.NoError(t, leader.Close()); require.NoError(t, follower.Close()) })
			require.Equal(t, int64(1), leader.LastBlockHeight())
			require.Equal(t, leader.LastCommitID(), follower.LastCommitID())
			feed := common.HexToAddress(feedprecompile.PriceFeedAddress)
			mathAddress := common.HexToAddress(pmmmath.PmmMathAddress)
			v2, err := feedprecompile.NewPrecompileV2(leader.GetPrecompileKeepers())
			require.NoError(t, err)
			feedABI := v2.GetABI()
			queryContext := func(node *app.App) sdk.Context {
				return node.GetCheckCtx().WithBlockHeight(node.LastBlockHeight()).WithChainID(sequencedChainID).
					WithBlockTime(at.Add(time.Duration(node.LastBlockHeight()) * time.Second))
			}
			assertViews := func(live bool) {
				t.Helper()
				for _, node := range []*app.App{leader, follower} {
					served := node.EvmKeeper.CustomPrecompiles(queryContext(node))
					_, mathLive := served[mathAddress]
					require.Equal(t, live, mathLive)
					_, rounds := served[feed].(precompiles.IPrecompile).GetABI().Methods["getRound"]
					require.Equal(t, live, rounds)
				}
				for _, method := range []string{"getRound", "getRounds"} {
					var argument interface{} = big.NewInt(0)
					if method == "getRounds" {
						argument = []*big.Int{big.NewInt(0)}
					}
					input, err := feedABI.Pack(method, argument)
					require.NoError(t, err)
					left, leftErr := leader.EvmKeeper.StaticCallEVM(queryContext(leader), sender.AccountAddress, &feed, input)
					right, rightErr := follower.EvmKeeper.StaticCallEVM(queryContext(follower), sender.AccountAddress, &feed, input)
					if live {
						require.NoError(t, leftErr)
						require.NoError(t, rightErr)
						require.NotEmpty(t, left)
					} else {
						require.Error(t, leftErr)
						require.Error(t, rightErr)
					}
					require.Equal(t, left, right)
				}
			}
			assertViews(false)
			keyDir := t.TempDir()
			consensusPath := filepath.Join(keyDir, "consensus.json")
			pv, err := privval.GenFilePV(consensusPath, filepath.Join(keyDir, "state.json"), "")
			require.NoError(t, err)
			require.NoError(t, pv.Save())
			receiptPath := filepath.Join(keyDir, "receipt-key")
			require.NoError(t, os.WriteFile(receiptPath, []byte(hex.EncodeToString(sequencerKeySeed)), 0o600))
			pins, err := leader.SequencerKeeper.ReceiptKeyPins(leader.GetCheckCtx())
			require.NoError(t, err)
			key, err := sequencer.LoadReceiptKey(receiptPath, consensusPath, pins, 2)
			require.NoError(t, err)
			contents := func(store sdk.KVStore) map[string]string {
				values := make(map[string]string)
				iterator := store.Iterator(nil, nil)
				for ; iterator.Valid(); iterator.Next() {
					values[string(iterator.Key())] = string(iterator.Value())
				}
				require.NoError(t, iterator.Close())
				return values
			}
			for height := int64(2); height <= 4; height++ {
				header := &tmproto.Header{ChainID: sequencedChainID, Height: height, Time: at.Add(time.Duration(height) * time.Second),
					AppHash: leader.LastCommitID().Hash, LastBlockId: leader.LastBlockID(), ProposerAddress: validator.Address()}
				last, err := leader.SequencerKeeper.LastSeq(leader.GetCheckCtx())
				require.NoError(t, err)
				previousHash, err := leader.SequencerKeeper.LastSeqHash(leader.GetCheckCtx())
				require.NoError(t, err)
				exec, err := sequencer.NewExecutor(leader, sequencer.Options{ChainID: sequencedChainID, ProposerAddress: validator.Address(), LastSeq: last, LastSeqHash: previousHash})
				require.NoError(t, err)
				source, err := sequencer.NewConsensusSource(leader, exec, key)
				require.NoError(t, err)
				leader.SetSequencerSource(source)
				require.NoError(t, exec.Open(height, header.Time.UnixMilli()))
				submission := goal2SignedSubmission(t, leader, feeder, uint64(height-1), header.Time)
				accepted, err := exec.Accept(submission)
				require.NoError(t, err)
				require.Zero(t, accepted.Result.Code, accepted.Result.Log)
				method := "getPrice"
				if height >= 3 {
					method = "getRound"
				}
				input, err := feedABI.Pack(method, big.NewInt(0))
				require.NoError(t, err)
				nonce := leader.EvmKeeper.GetNonce(leader.GetCheckCtx(), sender.EvmAddress)
				signed, err := ethtypes.SignTx(ethtypes.NewTx(&ethtypes.LegacyTx{Nonce: nonce, GasPrice: big.NewInt(500_000_000_000), Gas: 200_000, To: &feed, Value: new(big.Int), Data: input}),
					ethtypes.LatestSignerForChainID(leader.EvmKeeper.ChainID(leader.GetCheckCtx())), sender.EvmPrivateKey)
				require.NoError(t, err)
				payload, err := ethtx.NewTxDataFromTx(signed)
				require.NoError(t, err)
				msg, err := evmtypes.NewMsgEVMTransaction(payload)
				require.NoError(t, err)
				builder := leader.GetTxConfig().NewTxBuilder()
				require.NoError(t, builder.SetMsgs(msg))
				builder.SetGasLimit(200_000)
				raw, err := leader.GetTxConfig().TxEncoder()(builder.GetTx())
				require.NoError(t, err)
				accepted, err = exec.Accept(raw)
				require.NoError(t, err)
				require.Zero(t, accepted.Result.Code, accepted.Result.Log)
				var messages sdk.TxMsgData
				require.NoError(t, messages.Unmarshal(accepted.Result.Data))
				require.Len(t, messages.Data, 1)
				var execution evmtypes.MsgEVMTransactionResponse
				require.NoError(t, execution.Unmarshal(messages.Data[0].Data))
				require.Empty(t, execution.VmError)
				if height >= 3 {
					values, err := feedABI.Unpack(method, execution.ReturnData)
					require.NoError(t, err)
					round := abi.ConvertType(values[0], new(feedprecompile.RoundView)).(*feedprecompile.RoundView)
					require.Equal(t, height, round.Height)
					require.Equal(t, sdk.NewIntWithDecimal(1000+height, 18).BigInt(), round.IndexPrice)
					require.True(t, round.Fresh)
				}
				_, err = source.Seal(t.Context(), height)
				require.NoError(t, err)
				sealed := source.Sealed()
				hash := sha256.Sum256([]byte(fmt.Sprintf("goal2-block-%d", height)))
				request := &abci.RequestFinalizeBlock{Header: header, Hash: hash[:], Txs: sealed.Txs,
					DecidedLastCommit: abci.CommitInfo{Votes: []abci.VoteInfo{{
						Validator: abci.Validator{Address: validator.Address(), Power: 100}, SignedLastBlock: true,
					}}}}
				// Decided votes are added to the sealed leader layer at finalization.
				require.NoError(t, leader.StoreVotes(sealed.Context(), height, request.DecidedLastCommit.Votes))
				// Exercise the block replay entry point as well as the sealed leader path.
				replay, _ := queryContext(follower).WithIsCheckTx(false).WithBlockHeader(*header).WithHeaderHash(hash[:]).CacheContext()
				replay = replay.WithConsensusParams(follower.GetConsensusParams(replay))
				replayEvents, replayResults, _, err := follower.ProcessBlock(replay, request.Txs, app.NewBlockProcessRequest(request), request.DecidedLastCommit, false, nil)
				require.NoError(t, err)
				require.Equal(t, sealed.Results, replayResults)
				require.Equal(t, sdk.MarkEventsToIndex(sealed.Events, leader.IndexEvents), replayEvents)
				for _, key := range replay.MultiStore().StoreKeys() {
					if _, persistent := key.(*sdk.KVStoreKey); !persistent {
						continue
					}

					require.Equal(t, contents(sealed.Context().KVStore(leader.GetKey(key.Name()))), contents(replay.KVStore(key)), key.Name())
				}
				got, err := follower.FinalizeBlock(t.Context(), request)
				require.NoError(t, err)
				want, err := leader.FinalizeBlock(t.Context(), request)
				require.NoError(t, err)
				require.Equal(t, want.TxResults, got.TxResults)
				require.Equal(t, want.Events, got.Events)
				for _, key := range replay.MultiStore().StoreKeys() {
					if _, persistent := key.(*sdk.KVStoreKey); !persistent {
						continue
					}
					left := leader.NewUncachedContext(false, *header).KVStore(leader.GetKey(key.Name()))
					right := follower.NewUncachedContext(false, *header).KVStore(key)
					require.Equal(t, contents(left), contents(right), key.Name())
				}
				require.Equal(t, want.AppHash, got.AppHash)
				for _, node := range []*app.App{leader, follower} {
					_, err = node.Commit(t.Context())
					require.NoError(t, err)
					require.Equal(t, want.AppHash, node.LastCommitID().Hash)
					require.Equal(t, height >= 3, node.PricefeedKeeper.IsOpenAggregationLive(node.GetCheckCtx()))
				}
				assertViews(height >= 3)
				if height == 3 {
					committed := follower.LastCommitID()
					require.NoError(t, follower.Close())
					follower = reopen(followerHome)
					require.Equal(t, committed, follower.LastCommitID())
					assertViews(true)
				}
			}
		})
	}
}

func goal2SignedSubmission(t *testing.T, a *app.App, feeder utils.TestAcct, sequence uint64, at time.Time) []byte {
	t.Helper()
	config := a.GetTxConfig()
	account := a.AccountKeeper.GetAccount(a.GetCheckCtx(), feeder.AccountAddress)
	builder := config.NewTxBuilder()
	require.NoError(t, builder.SetMsgs(&pricefeedtypes.MsgSubmitPrices{Feeder: feeder.AccountAddress.String(), Observations: []pricefeedtypes.Observation{{
		MarketId: 0, Sequence: sequence, IndexPrice: sdk.NewIntWithDecimal(1001+int64(sequence), 18).String(),
		MarkPrice: sdk.NewIntWithDecimal(1001+int64(sequence), 18).String(), SourceTimestampMs: uint64(at.UnixMilli()),
	}}}))
	builder.SetGasLimit(200_000)
	mode := config.SignModeHandler().DefaultMode()
	require.NoError(t, builder.SetSignatures(signing.SignatureV2{PubKey: feeder.PrivateKey.PubKey(),
		Data: &signing.SingleSignatureData{SignMode: mode}, Sequence: account.GetSequence()}))
	signature, err := clienttx.SignWithPrivKey(mode, authsigning.SignerData{ChainID: sequencedChainID,
		AccountNumber: account.GetAccountNumber(), Sequence: account.GetSequence()}, builder, feeder.PrivateKey, config, account.GetSequence())
	require.NoError(t, err)
	require.NoError(t, builder.SetSignatures(signature))
	raw, err := config.TxEncoder()(builder.GetTx())
	require.NoError(t, err)
	return raw
}

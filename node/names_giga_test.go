package app_test

import (
	"context"
	"encoding/json"
	"fmt"
	"math/big"
	"testing"
	"time"

	abci "github.com/Sidiora-Labs/Paxeer-X-Network/consensus/abci/types"
	tmproto "github.com/Sidiora-Labs/Paxeer-X-Network/consensus/proto/tendermint/types"
	tmtypes "github.com/Sidiora-Labs/Paxeer-X-Network/consensus/types"
	evmtypes "github.com/Sidiora-Labs/Paxeer-X-Network/modules/evm/types"
	"github.com/Sidiora-Labs/Paxeer-X-Network/modules/evm/types/ethtx"
	app "github.com/Sidiora-Labs/Paxeer-X-Network/node"
	"github.com/Sidiora-Labs/Paxeer-X-Network/precompiles/names"
	"github.com/Sidiora-Labs/Paxeer-X-Network/sdk/baseapp"
	sdk "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/types"
	upgradetypes "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/x/upgrade/types"
	"github.com/Sidiora-Labs/Paxeer-X-Network/tests/occ/utils"
	"github.com/ethereum/go-ethereum/common"
	ethtypes "github.com/ethereum/go-ethereum/core/types"
	"github.com/ethereum/go-ethereum/crypto"
	"github.com/stretchr/testify/require"
)

func TestNamesGigaBlocks(t *testing.T) {
	previous, skip := app.EnableOCC, tmtypes.SkipLastResultsHashValidation.Load()
	app.EnableOCC = true
	t.Cleanup(func() { app.EnableOCC = previous; tmtypes.SkipLastResultsHashValidation.Store(skip) })
	timestamp := time.Unix(1800000000, 0).UTC()
	proposer := utils.NewTestAccounts(1)[0].PublicKey.Address()
	payer, buyer := utils.NewSigner(), utils.NewSigner()
	genesis, err := json.Marshal(app.NewDefaultGenesisState(app.MakeEncodingConfig().Marshaler))
	require.NoError(t, err)
	probe := common.HexToAddress("0x50505")
	newChain := func(giga bool) *app.App {
		buffer := 0
		a := app.SetupWithSc(t, true, true, app.TestAppOpts{UseSc: true, EnableGiga: true, EnableGigaOCC: true, ReceiptAsyncWriteBuffer: &buffer}, func(ba *baseapp.BaseApp) {
			ba.SetOccEnabled(true)
			ba.SetConcurrencyWorkers(4)
		})
		t.Cleanup(func() { require.NoError(t, a.Close()) })
		_, err := a.InitChain(context.Background(), &abci.RequestInitChain{ChainId: chainsBlockChainID, Time: timestamp, InitialHeight: 1, ConsensusParams: app.DefaultConsensusParams, AppStateBytes: genesis})
		require.NoError(t, err)
		a.GigaExecutorEnabled = giga
		ctx := a.NewContext(false, tmproto.Header{Height: 1, ChainID: chainsBlockChainID, Time: timestamp, ProposerAddress: proposer})
		ctx = ctx.WithConsensusParams(a.GetConsensusParams(ctx))
		a.DistrKeeper.SetPreviousProposerConsAddr(ctx, sdk.ConsAddress(proposer))
		k := &a.EvmKeeper
		ctx.KVStore(a.GetKey(upgradetypes.StoreKey)).Delete(append([]byte{upgradetypes.VersionMapByte}, names.ModuleName...))
		for _, prefix := range [][]byte{evmtypes.CodeKeyPrefix, evmtypes.CodeHashKeyPrefix, evmtypes.CodeSizeKeyPrefix} {
			k.PrefixStore(ctx, prefix).Delete(names.Contract[:])
		}
		k.DeleteAddressMapping(ctx, k.GetPaxAddressOrDefault(ctx, names.Contract), names.Contract)
		names.Defaults().Write(func(k1, _ common.Hash) { k.SetState(ctx, names.Contract, k1, common.Hash{}) })
		a.RefreshPrecompiles(ctx)
		require.NotContains(t, k.CustomPrecompiles(ctx), names.Contract)
		require.NoError(t, a.UpgradeKeeper.ScheduleUpgrade(ctx, upgradetypes.Plan{Name: app.NamesUpgrade, Height: 2, Info: `{"upgradeType":"minor"}`}))
		// BALANCE, EXTCODESIZE, EXTCODEHASH and CALL with empty calldata.
		k.SetCode(ctx, probe, common.FromHex("611028316000526110283b6020526110283f604052600060006000600060006110285af160605260806000f3"))
		k.SetAddressMapping(ctx, payer.AccountAddress, payer.EvmAddress)
		k.SetAddressMapping(ctx, buyer.AccountAddress, buyer.EvmAddress)
		coins := sdk.NewCoins(sdk.NewInt64Coin("uhpx", 1000000000000))
		require.NoError(t, a.BankKeeper.MintCoins(ctx, "mint", coins))
		require.NoError(t, a.BankKeeper.SendCoinsFromModuleToAccount(ctx, "mint", payer.AccountAddress, coins))
		return a
	}
	ordinary, fast := newChain(false), newChain(true)
	require.True(t, fast.GigaExecutorEnabled && fast.GigaOCCEnabled)
	txConfig := app.MakeEncodingConfig().TxConfig
	chainID := ordinary.EvmKeeper.ChainID(ordinary.GetCheckCtx())
	nonce := uint64(0)
	type action struct {
		to    common.Address
		value int64
		data  []byte
	}
	block := func(height int64, actions ...action) {
		t.Helper()
		txs := make([][]byte, len(actions))
		hashes := make([]common.Hash, len(actions))
		for i, c := range actions {
			const gas = uint64(1600000)
			tx, err := ethtypes.SignTx(ethtypes.NewTx(&ethtypes.LegacyTx{Nonce: nonce, GasPrice: big.NewInt(500000000000), Gas: gas, To: &c.to, Value: big.NewInt(c.value), Data: c.data}), ethtypes.LatestSignerForChainID(chainID), payer.EvmPrivateKey)
			require.NoError(t, err)
			hashes[i] = tx.Hash()
			nonce++
			data, err := ethtx.NewTxDataFromTx(tx)
			require.NoError(t, err)
			msg, err := evmtypes.NewMsgEVMTransaction(data)
			require.NoError(t, err)
			builder := txConfig.NewTxBuilder()
			require.NoError(t, builder.SetMsgs(msg))
			builder.SetGasLimit(gas)
			txs[i], err = txConfig.TxEncoder()(builder.GetTx())
			require.NoError(t, err)
		}
		apply := func(a *app.App) ([]byte, []*abci.ExecTxResult, []*evmtypes.Receipt) {
			resp, err := a.FinalizeBlock(context.Background(), &abci.RequestFinalizeBlock{Header: &tmproto.Header{Height: height, ChainID: chainsBlockChainID, Time: timestamp.Add(time.Duration(height-1) * time.Minute), ProposerAddress: proposer}, Txs: txs})
			require.NoError(t, err)
			require.Len(t, resp.TxResults, len(txs))
			require.NotEmpty(t, resp.AppHash)
			_, err = a.Commit(context.Background())
			require.NoError(t, err)
			require.Equal(t, resp.AppHash, a.LastCommitID().Hash)
			var receipts []*evmtypes.Receipt
			for i, h := range hashes {
				result := resp.TxResults[i]
				require.Zero(t, result.Code, "height %d tx %d %s", height, i, result.Log)
				receipt, err := a.EvmKeeper.GetReceiptWithRetry(a.GetCheckCtx(), h, 5)
				require.NoError(t, err)
				require.EqualValues(t, 1, receipt.Status, "height %d tx %d %s", height, i, result.Log)
				receipts = append(receipts, receipt)
			}
			return resp.AppHash, resp.TxResults, receipts
		}
		want, r1, p1 := apply(ordinary)
		got, r2, p2 := apply(fast)
		for i := range actions {
			require.Equal(t, r1[i].GasUsed, r2[i].GasUsed, "height %d tx %d", height, i)
			require.Equal(t, r1[i].Data, r2[i].Data)
			require.Equal(t, p1[i], p2[i])
		}
		require.Equal(t, want, got, "height %d", height)
		t.Logf("height %d gas %d hash %x receipts %d", height, r1[0].GasUsed, want, len(p1))
	}
	abi := names.NewPrecompile().GetABI()
	call := func(method string, args ...any) action {
		data, err := abi.Pack(method, args...)
		require.NoError(t, err)
		return action{names.Contract, 0, data}
	}
	type request struct {
		Label         string
		Owner         common.Address
		Duration      *big.Int
		Secret        common.Hash
		Resolver      common.Address
		Data          [][]byte
		ReverseRecord uint8
		Referrer      common.Hash
	}
	makeRequest := func(i int) request {
		return request{Label: fmt.Sprintf("example%d", i), Owner: payer.EvmAddress, Duration: big.NewInt(31536000), Resolver: names.Contract}
	}
	commit := func(i int) action {
		return call("commit", crypto.Keccak256Hash(call("makeCommitment", makeRequest(i)).data[4:]))
	}
	inspect := action{probe, 0, nil}
	send := action{buyer.EvmAddress, 1, nil}
	block(1, inspect, call("registry"), action{names.Contract, 3, nil}, commit(0), call("register0", makeRequest(0)), send)
	block(2, inspect, call("registry"), commit(0), send)
	for i := 0; i < 20; i++ {
		r := makeRequest(i)
		h := crypto.Keccak256Hash([]byte(r.Label))
		n := names.Child(names.PaxNode, h)
		block(int64(i+3), call("register0", r), call("setText", n, "key", "value"), call("transferFrom", payer.EvmAddress, buyer.EvmAddress, h.Big()), call("owner", n), commit(i+1), send)
		for _, a := range []*app.App{ordinary, fast} {
			require.Equal(t, buyer.EvmAddress, common.BytesToAddress(a.EvmKeeper.GetState(a.GetCheckCtx(), names.Contract, names.Slot("node.owner", n)).Bytes()))
		}
	}
}

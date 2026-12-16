package app

import (
	"fmt"
	"math/big"
	"testing"

	abci "github.com/Sidiora-Labs/Paxeer-X-Network/consensus/abci/types"

	evmtypes "github.com/Sidiora-Labs/Paxeer-X-Network/modules/evm/types"
	"github.com/Sidiora-Labs/Paxeer-X-Network/modules/evm/types/ethtx"
	pricefeedtypes "github.com/Sidiora-Labs/Paxeer-X-Network/modules/pricefeed/types"
	pricefeedprecompile "github.com/Sidiora-Labs/Paxeer-X-Network/precompiles/pricefeed"
	sdk "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/types"
	"github.com/ethereum/go-ethereum/accounts/abi"
	ethtypes "github.com/ethereum/go-ethereum/core/types"
	"github.com/ethereum/go-ethereum/crypto"
	"github.com/stretchr/testify/require"
)

func openBlockReadTx(t *testing.T, c *priceFeedLiveChain) []byte {
	t.Helper()
	key, err := crypto.ToECDSA(c.funderKey.Bytes())
	require.NoError(t, err)
	input, err := c.abi.Pack(pricefeedprecompile.GetPriceMethod, big.NewInt(0))
	require.NoError(t, err)
	signed, err := ethtypes.SignTx(ethtypes.NewTx(&ethtypes.LegacyTx{
		Nonce: 0, To: &priceFeedLiveAddress, Gas: 200_000,
		GasPrice: big.NewInt(500_000_000_000), Value: new(big.Int), Data: input,
	}), ethtypes.LatestSignerForChainID(c.app.EvmKeeper.ChainID(c.committedCtx())), key)
	require.NoError(t, err)
	payload, err := ethtx.NewTxDataFromTx(signed)
	require.NoError(t, err)
	msg, err := evmtypes.NewMsgEVMTransaction(payload)
	require.NoError(t, err)
	builder := c.app.GetTxConfig().NewTxBuilder()
	require.NoError(t, builder.SetMsgs(msg))
	builder.SetGasLimit(200_000)
	raw, err := c.app.GetTxConfig().TxEncoder()(builder.GetTx())
	require.NoError(t, err)
	return raw
}

func openBlockView(t *testing.T, c *priceFeedLiveChain, data []byte) pricefeedprecompile.PriceView {
	t.Helper()
	var messages sdk.TxMsgData
	require.NoError(t, messages.Unmarshal(data))
	require.Len(t, messages.Data, 1)
	var response evmtypes.MsgEVMTransactionResponse
	require.NoError(t, response.Unmarshal(messages.Data[0].Data))
	require.Empty(t, response.VmError)
	values, err := c.abi.Unpack(pricefeedprecompile.GetPriceMethod, response.ReturnData)
	require.NoError(t, err)
	require.Len(t, values, 1)
	return *abi.ConvertType(values[0], new(pricefeedprecompile.PriceView)).(*pricefeedprecompile.PriceView)
}

func openBlockPrices(t *testing.T, c *priceFeedLiveChain, height int64, count int) [][]byte {
	t.Helper()
	var txs [][]byte
	for i, v := range c.validators[:count] {
		msg := c.submission(v, 2, height, 1)
		msg.Observations[0].IndexPrice = sdk.NewIntWithDecimal(int64(1001+i), 18).String()
		msg.Observations[0].MarkPrice = sdk.NewIntWithDecimal(int64(1002+i), 18).String()
		account := c.app.AccountKeeper.GetAccount(c.committedCtx(), v.feeder)
		txs = append(txs, c.sign(v.feedKey, account.GetSequence(), priceFeedLiveSubmissionGas, sdk.NewCoins(), msg))
	}
	return txs
}

func TestOpenBlockEVMReadsCurrentAggregate(t *testing.T) {
	for _, live := range []bool{false, true} {
		t.Run(fmt.Sprintf("live_%t", live), func(t *testing.T) {
			c := newPriceFeedLiveChain(t)
			t.Cleanup(func() { require.NoError(t, c.app.Close()) })
			previous, _ := c.aggregateBlock(func(ctx sdk.Context, _ *abci.ResponseFinalizeBlock) {
				key, err := crypto.ToECDSA(c.funderKey.Bytes())
				require.NoError(t, err)
				c.app.EvmKeeper.SetAddressMapping(ctx, c.funder, crypto.PubkeyToAddress(key.PublicKey))
				c.app.PricefeedKeeper.SetGoal2Flags(ctx, pricefeedtypes.Goal2Flags{OpenAggregationLive: live})
			})
			height := previous + 1
			ctx, _ := c.committedCtx().CacheContext()
			ctx = ctx.WithBlockHeader(c.header(height)).WithConsensusParams(c.app.GetConsensusParams(ctx))
			c.app.BeginBlock(ctx, height, nil, nil, false)
			txs := append(openBlockPrices(t, c, height, 3), openBlockReadTx(t, c))
			late := c.validators[3]
			msg := c.submission(late, 2, height, 1)
			msg.Observations[0].IndexPrice = sdk.NewIntWithDecimal(1004, 18).String()
			msg.Observations[0].MarkPrice = sdk.NewIntWithDecimal(1005, 18).String()
			txs = append(txs, c.sign(late.feedKey, 1, priceFeedLiveSubmissionGas, sdk.NewCoins(), msg))
			typed := c.app.DecodeTransactionsConcurrently(ctx, txs)
			results, ctx, events, err := c.app.ExecuteOpenBlockTransactions(ctx, txs, typed, 0)
			require.NoError(t, err)
			require.Len(t, results, len(txs))
			for _, result := range results {
				require.Zero(t, result.Code, result.Log)
			}
			view := openBlockView(t, c, results[3].Data)
			wantIndex, wantHeight := priceFeedLiveIndex(0), previous
			if live {
				wantIndex, wantHeight = sdk.NewIntWithDecimal(2003, 18).QuoRaw(2), height
				require.NotEmpty(t, events)
			} else {
				require.Empty(t, events)
			}
			require.Equal(t, wantIndex.BigInt(), view.IndexPrice)
			require.Equal(t, wantHeight, view.Height)
			require.True(t, view.Fresh)

			// The late observation remains available to MidBlock and perps EndBlock.
			evmMsgs := make([]*evmtypes.MsgEVMTransaction, len(typed))
			for i, tx := range typed {
				evmMsgs[i] = c.app.GetEVMMsg(tx)
			}
			_, _, err = c.app.CompleteBlock(ctx, height, results, evmMsgs)
			require.NoError(t, err)
			price, err := c.app.PricefeedKeeper.GetPrice(ctx, 0)
			require.NoError(t, err)
			require.Equal(t, sdk.NewIntWithDecimal(2005, 18).QuoRaw(2), price.Index)
			state, err := c.app.PerpsKeeper.GetMarketState(ctx, 0)
			require.NoError(t, err)
			require.Equal(t, price.Index.BigInt(), state.IndexPrice.ToBig())
			require.Equal(t, price.Mark.BigInt(), state.PricefeedMark.ToBig())
			require.Equal(t, price.TimestampMs, state.PriceTimestampMs)
			require.Equal(t, price.Fresh, state.Fresh)
		})
	}
}

func TestOpenBlockPriceLaneRollback(t *testing.T) {
	c := newPriceFeedLiveChain(t)
	t.Cleanup(func() { require.NoError(t, c.app.Close()) })
	previous, _ := c.aggregateBlock(func(ctx sdk.Context, _ *abci.ResponseFinalizeBlock) {
		c.app.PricefeedKeeper.SetGoal2Flags(ctx, pricefeedtypes.Goal2Flags{OpenAggregationLive: true})
	})
	height := previous + 1
	ctx, _ := c.committedCtx().CacheContext()
	ctx = ctx.WithBlockHeader(c.header(height)).WithConsensusParams(c.app.GetConsensusParams(ctx))
	tx := openBlockPrices(t, c, height, 1)[0]
	txs := [][]byte{tx, tx}
	typed := c.app.DecodeTransactionsConcurrently(ctx, txs)
	before := ctx.KVStore(c.app.GetKey(pricefeedtypes.StoreKey)).Get(pricefeedtypes.ObservationKey(0, c.validators[0].operator))
	results, next, events, err := c.app.ExecuteOpenPriceLane(ctx, txs, typed, 0)
	require.Error(t, err)
	require.Empty(t, results)
	require.Zero(t, next)
	require.Empty(t, events)
	require.Equal(t, before, ctx.KVStore(c.app.GetKey(pricefeedtypes.StoreKey)).Get(pricefeedtypes.ObservationKey(0, c.validators[0].operator)))
	require.Equal(t, uint64(1), c.app.AccountKeeper.GetAccount(ctx, c.validators[0].feeder).GetSequence())
}

func TestOpenBlockOracleRepeatedAggregation(t *testing.T) {
	c := newPriceFeedLiveChain(t)
	t.Cleanup(func() { require.NoError(t, c.app.Close()) })
	previous, _ := c.aggregateBlock(func(ctx sdk.Context, _ *abci.ResponseFinalizeBlock) {
		c.app.PricefeedKeeper.SetGoal2Flags(ctx, pricefeedtypes.Goal2Flags{OpenAggregationLive: true, V2Live: true})
	})
	ctx, _ := c.committedCtx().CacheContext()
	ctx = ctx.WithBlockHeader(c.header(previous + 1))
	c.app.OpenBlockOracle(ctx)
	store := ctx.KVStore(c.app.GetKey(pricefeedtypes.StoreKey))
	aggregate := append([]byte(nil), store.Get(pricefeedtypes.AggregateKey(0))...)
	extension := append([]byte(nil), store.Get(pricefeedtypes.AggregateExtKey(0))...)
	require.NotEmpty(t, aggregate)
	require.NotEmpty(t, extension)
	ctx = ctx.WithEventManager(sdk.NewEventManager())
	c.app.OpenBlockOracle(ctx)
	require.Equal(t, aggregate, store.Get(pricefeedtypes.AggregateKey(0)))
	require.Equal(t, extension, store.Get(pricefeedtypes.AggregateExtKey(0)))
	require.Empty(t, ctx.EventManager().Events())
	c.app.MidBlock(ctx, ctx.BlockHeight())
	require.Equal(t, aggregate, store.Get(pricefeedtypes.AggregateKey(0)))
	require.Equal(t, extension, store.Get(pricefeedtypes.AggregateExtKey(0)))
}

func TestOpenBlockFinalizeRefreshesBeforeEVM(t *testing.T) {
	for _, live := range []bool{false, true} {
		t.Run(fmt.Sprintf("live_%t", live), func(t *testing.T) {
			c := newPriceFeedLiveChain(t)
			t.Cleanup(func() { require.NoError(t, c.app.Close()) })
			previous, _ := c.aggregateBlock(func(ctx sdk.Context, _ *abci.ResponseFinalizeBlock) {
				key, err := crypto.ToECDSA(c.funderKey.Bytes())
				require.NoError(t, err)
				c.app.EvmKeeper.SetAddressMapping(ctx, c.funder, crypto.PubkeyToAddress(key.PublicKey))
				c.app.UpgradeKeeper.SetDone(ctx, V6120Upgrade)
				c.app.PricefeedKeeper.SetGoal2Flags(ctx, pricefeedtypes.Goal2Flags{OpenAggregationLive: live})
			})
			txs := append(openBlockPrices(t, c, previous+1, 4), openBlockReadTx(t, c))
			response := c.finalize(txs, nil)
			for _, result := range response.TxResults {
				require.Zero(t, result.Code, result.Log)
			}
			view := openBlockView(t, c, response.TxResults[4].Data)
			want, height := priceFeedLiveIndex(0), previous
			if live {
				want, height = sdk.NewIntWithDecimal(2005, 18).QuoRaw(2), previous+1
			}
			require.Equal(t, want.BigInt(), view.IndexPrice)
			require.Equal(t, height, view.Height)
		})
	}
}

package app

import (
	"math/big"
	"testing"
	"time"

	tmtypes "github.com/Sidiora-Labs/Paxeer-X-Network/consensus/types"
	evmkeeper "github.com/Sidiora-Labs/Paxeer-X-Network/modules/evm/keeper"
	pricefeedkeeper "github.com/Sidiora-Labs/Paxeer-X-Network/modules/pricefeed/keeper"
	pricefeedtypes "github.com/Sidiora-Labs/Paxeer-X-Network/modules/pricefeed/types"
	"github.com/Sidiora-Labs/Paxeer-X-Network/precompiles"
	"github.com/Sidiora-Labs/Paxeer-X-Network/precompiles/pmmmath"
	"github.com/Sidiora-Labs/Paxeer-X-Network/precompiles/pricefeed"
	cryptocodec "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/crypto/codec"
	"github.com/Sidiora-Labs/Paxeer-X-Network/sdk/crypto/keys/ed25519"
	"github.com/Sidiora-Labs/Paxeer-X-Network/sdk/crypto/keys/secp256k1"
	sdk "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/types"
	authtypes "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/x/auth/types"
	upgradetypes "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/x/upgrade/types"
	"github.com/ethereum/go-ethereum/common"
	"github.com/stretchr/testify/require"
)

func TestGoal2PrecompileActivationAndReplay(t *testing.T) {
	w := NewTestWrapper(t, time.Unix(1_800_000_000, 0).UTC(), secp256k1.GenPrivKey().PubKey(), true)
	a, ctx := w.App, w.Ctx.WithBlockHeight(42)
	t.Cleanup(func() { require.NoError(t, a.Close()) })
	a.UpgradeKeeper.SetDone(ctx.WithBlockHeight(10), V6120Upgrade)
	a.UpgradeKeeper.SetDone(ctx.WithBlockHeight(20), MergeUpgrade)
	feed, mathAddress := common.HexToAddress(pricefeed.PriceFeedAddress), common.HexToAddress(pmmmath.PmmMathAddress)
	legacy, err := pricefeed.NewPrecompile(a.GetPrecompileKeepers())
	require.NoError(t, err)
	input, err := legacy.GetABI().Pack("getPrice", big.NewInt(0))
	require.NoError(t, err)
	caller := sdk.AccAddress(common.HexToAddress("0x1234").Bytes())
	a.RefreshPrecompiles(ctx)
	before, err := a.EvmKeeper.StaticCallEVM(ctx, caller, &feed, input)
	require.NoError(t, err)
	require.NotContains(t, a.EvmKeeper.CustomPrecompiles(ctx), mathAddress)
	a.UpgradeKeeper.ApplyUpgrade(ctx, upgradetypes.Plan{Name: GOAL2_PLAN_NAME, Height: 42})
	for _, tracing := range []bool{false, true} {
		for _, height := range []int64{41, 42, 43} {
			at := ctx.WithBlockHeight(height).WithIsTracing(tracing)
			a.RefreshPrecompiles(at)
			served := a.EvmKeeper.CustomPrecompiles(at)
			p := served[feed].(precompiles.IPrecompile)
			_, rounds := p.GetABI().Methods["getRound"]
			require.Equal(t, height >= 42, rounds)
			_, mathLive := served[mathAddress]
			require.Equal(t, height >= 42, mathLive)
			out, err := a.EvmKeeper.StaticCallEVM(at, caller, &feed, input)
			require.NoError(t, err)
			require.Equal(t, before, out)
			if height >= 42 {
				round, err := p.GetABI().Pack("getRound", big.NewInt(0))
				require.NoError(t, err)
				_, err = a.EvmKeeper.StaticCallEVM(at, caller, &feed, round)
				require.NoError(t, err)
				math := served[mathAddress].(precompiles.IPrecompile)
				call, err := math.GetABI().Pack("solveTarget", big.NewInt(100), big.NewInt(0), big.NewInt(1), big.NewInt(0))
				require.NoError(t, err)
				result, err := a.EvmKeeper.StaticCallEVM(at, caller, &mathAddress, call)
				require.NoError(t, err)
				want, err := math.GetABI().Methods["solveTarget"].Outputs.Pack(big.NewInt(100))
				require.NoError(t, err)
				require.Equal(t, want, result)
			}
		}
	}
}

func TestGoal2MidBlockReceiptsOnlyWhenLive(t *testing.T) {
	pubkey := ed25519.GenPrivKey().PubKey()
	validator, err := cryptocodec.ToTmPubKeyInterface(pubkey)
	require.NoError(t, err)
	a := SetupWithGenesisValSet(t, tmtypes.NewValidatorSet([]*tmtypes.Validator{tmtypes.NewValidator(validator, 1)}),
		[]authtypes.GenesisAccount{authtypes.NewBaseAccount(sdk.AccAddress(pubkey.Address()), nil, 0, 0)})
	ctx := a.GetContextForDeliverTx(nil).WithBlockHeight(42).WithBlockTime(time.Unix(1_800_000_000, 0).UTC())
	t.Cleanup(func() { require.NoError(t, a.Close()) })
	k := a.PricefeedKeeper
	require.NoError(t, k.SetParams(ctx, pricefeedtypes.DefaultParams(pricefeedtypes.DefaultAuthority())))
	validators := a.StakingKeeper.GetBondedValidatorsByPower(ctx)
	require.NotEmpty(t, validators)
	server := pricefeedkeeper.NewMsgServerImpl(k)
	for _, validator := range validators {
		key := secp256k1.GenPrivKey()
		feeder, _, err := k.RegisterFeedKey(ctx, validator.GetOperator(), key.PubKey().Bytes())
		require.NoError(t, err)
		_, err = server.SubmitPrices(sdk.WrapSDKContext(ctx), &pricefeedtypes.MsgSubmitPrices{
			Feeder: feeder.String(), Observations: []pricefeedtypes.Observation{{MarketId: 0, Sequence: 1,
				IndexPrice: "100000000000000000000", MarkPrice: "100000000000000000000", SourceTimestampMs: uint64(ctx.BlockTime().UnixMilli())}},
		})
		require.NoError(t, err)
	}
	for _, live := range []bool{false, true} {
		branch, _ := ctx.CacheContext()
		if live {
			a.UpgradeKeeper.ApplyUpgrade(branch, upgradetypes.Plan{Name: GOAL2_PLAN_NAME, Height: 42})
		}
		a.MidBlocker(branch, 42)
		kind := evmkeeper.SyntheticReceiptPricefeedAggregate
		hash := evmkeeper.SyntheticReceiptHash(kind, 42)
		index := uint64(evmkeeper.SyntheticReceiptProvisionalIndex(kind))
		r, err := a.EvmKeeper.GetTransientReceipt(branch, hash, index)
		if !live {
			require.Error(t, err)
			_, found := k.GetAggregateExt(branch, 0)
			require.False(t, found)
			continue
		}
		require.NoError(t, err)
		require.Len(t, r.Logs, 1)
		require.Equal(t, common.HexToAddress("0x1020").Hex(), r.Logs[0].Address)
		require.Equal(t, common.Hash{}.Hex(), r.Logs[0].Topics[1])
		require.Equal(t, uint64(1), new(big.Int).SetBytes(r.Logs[0].Data[160:192]).Uint64())
		a.MidBlocker(branch, 42)
		again, err := a.EvmKeeper.GetTransientReceipt(branch, hash, index)
		require.NoError(t, err)
		require.Equal(t, r, again)
	}
}

func TestGoal2AfterPaymentAndVenue(t *testing.T) {
	w := NewTestWrapper(t, time.Unix(1800000000, 0).UTC(), secp256k1.GenPrivKey().PubKey(), true)
	a, ctx := w.App, w.Ctx
	t.Cleanup(func() { require.NoError(t, a.Close()) })
	recordV6120TestHeights(a, ctx)
	a.UpgradeKeeper.SetDone(ctx.WithBlockHeight(1100), MergeUpgrade)
	addr := common.HexToAddress(pmmmath.PmmMathAddress)
	feed := common.HexToAddress(pricefeed.PriceFeedAddress)
	for i, name := range []string{CallerPaymentUpgrade, PerpsV2Upgrade, GOAL2_PLAN_NAME} {
		h := int64(2000 + i)
		ctx = ctx.WithBlockHeight(h)
		require.Zero(t, a.UpgradeKeeper.GetDoneHeight(ctx, name))
		plan := upgradetypes.Plan{Name: name, Height: h}
		if name == GOAL2_PLAN_NAME {
			plan.Info = `{"first_in_block":true}`
		}
		require.NoError(t, a.UpgradeKeeper.ScheduleUpgrade(ctx, plan))
		a.UpgradeKeeper.ApplyUpgrade(ctx, plan)
		a.RefreshPrecompiles(ctx)
		require.Equal(t, h, a.UpgradeKeeper.GetDoneHeight(ctx, name))
		require.Equal(t, i >= 1, a.PerpsKeeper.PullEnabled(ctx))
		require.Equal(t, i == 2, a.IsOpenAggregationLive(ctx))
		for _, trace := range []bool{true, false} {
			at := ctx.WithIsTracing(trace)
			set := a.EvmKeeper.CustomPrecompiles(at)
			_, mathLive := set[addr]
			require.Equal(t, i == 2, mathLive)
			_, views := set[feed].(precompiles.IPrecompile).GetABI().Methods["getRound"]
			require.Equal(t, i == 2, views)
			if i >= 1 {
				require.Equal(t, PerpsV2Upgrade, a.EvmKeeper.GetCustomPrecompilesVersions(at)[v6120TestExchange])
			}
		}
	}
}

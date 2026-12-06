package pricefeed_test

import (
	"encoding/hex"
	"encoding/json"
	"math"
	"math/big"
	"os"
	"strings"
	"testing"
	"time"

	evmtypes "github.com/Sidiora-Labs/Paxeer-X-Network/modules/evm/types"
	"github.com/Sidiora-Labs/Paxeer-X-Network/modules/pricefeed/types"
	"github.com/Sidiora-Labs/Paxeer-X-Network/precompiles/pricefeed"
	pfabi "github.com/Sidiora-Labs/Paxeer-X-Network/precompiles/pricefeed/abi"
	sdk "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/types"
	stakingtypes "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/x/staking/types"
	testkeeper "github.com/Sidiora-Labs/Paxeer-X-Network/tests/testutil/keeper"
	"github.com/ethereum/go-ethereum/accounts/abi"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/core"
	"github.com/ethereum/go-ethereum/core/vm"
	"github.com/holiman/uint256"
	"github.com/stretchr/testify/require"
)

func newV2Harness(t *testing.T) *harness {
	t.Helper()
	h := newHarness(t)
	app := testkeeper.EVMTestApp
	p, err := pricefeed.NewPrecompileV2(keepers{Keepers: app.GetPrecompileKeepers(), pricefeed: h.keeper})
	require.NoError(t, err)
	h.precompile = p
	block, err := app.EvmKeeper.GetVMBlockContext(h.ctx(), core.GasPool(math.MaxUint64))
	require.NoError(t, err)
	cfg := evmtypes.DefaultChainConfig().EthereumConfig(app.EvmKeeper.ChainID(h.ctx()))
	h.evm = vm.NewEVM(*block, h.stateDB, cfg, vm.Config{}, map[common.Address]vm.PrecompiledContract{pricefeedAddress: p})
	h.keeper.SetGoal2Flags(h.ctx(), types.Goal2Flags{V2Live: true})
	return h
}

func roundOf(out []interface{}) pricefeed.RoundView {
	round := *abi.ConvertType(out[0], new(pricefeed.RoundView)).(*pricefeed.RoundView)
	round.IndexPrice, round.MarkPrice = canonical(round.IndexPrice), canonical(round.MarkPrice)
	return round
}

func TestV2ABIAndVersionIsolation(t *testing.T) {
	h := newV2Harness(t)
	file, err := os.ReadFile("abi/abi_v2.json")
	require.NoError(t, err)
	require.Equal(t, string(file), pfabi.JSONV2)
	legacy, err := pricefeed.NewPrecompileWithKeeper(h.keeper, testkeeper.EVMTestApp.GetPrecompileKeepers().EVMK())
	require.NoError(t, err)
	require.Len(t, h.precompile.GetABI().Methods, len(legacy.GetABI().Methods)+2)
	for name, method := range legacy.GetABI().Methods {
		require.Equal(t, method, h.precompile.GetABI().Methods[name])
	}
	require.Len(t, h.precompile.GetABI().Events, len(legacy.GetABI().Events)+1)
	for name, event := range legacy.GetABI().Events {
		require.Equal(t, event, h.precompile.GetABI().Events[name])
	}
	require.NotContains(t, legacy.GetABI().Events, "PriceAggregated")
	require.Contains(t, h.precompile.GetABI().Events, "PriceAggregated")
	for _, name := range []string{"getRound", "getRounds"} {
		method := h.method(name)
		require.Equal(t, "view", method.StateMutability)
		tuple := method.Outputs[0].Type
		if name == "getRounds" {
			tuple = *tuple.Elem
		}
		require.Equal(t, "(uint256,uint256,uint64,uint64,int64,uint32,uint32,uint32,uint64,bool)", tuple.String())
		require.Equal(t, []string{"indexPrice", "markPrice", "timestampMs", "newestSourceMs", "height", "sources", "reportingPowerBps", "dispersionBps", "roundSeq", "fresh"}, tuple.TupleRawNames)
		_, err := legacy.MethodById(method.ID)
		require.Error(t, err)
	}
	input := h.input("getRound", big.NewInt(0))
	ret, err := legacy.Run(h.evm, h.caller, h.caller, input, big.NewInt(0), true, false, nil)
	require.ErrorIs(t, err, vm.ErrExecutionReverted)
	reason, err := abi.UnpackRevert(ret)
	require.NoError(t, err)
	require.Equal(t, "no method with id: 0x"+hex.EncodeToString(input[:4]), reason)
	h.keeper.SetGoal2Flags(h.ctx(), types.Goal2Flags{})
	h.requireReverts("LXP_PRECOMPILE_UNKNOWN_METHOD", "getRound", big.NewInt(0))
	h.requireReverts("LXP_PRECOMPILE_UNKNOWN_METHOD", "getRounds", []*big.Int{})
}

func TestV2RoundViews(t *testing.T) {
	h := newV2Harness(t)
	h.seedState(nil, nil, []types.GenesisAggregate{aggregateOf(0, 65000, 65010, 4), aggregateOf(1, 3500, 3501, 3)})
	h.keeper.SetAggregateExt(h.ctx(), 0, types.AggregateExt{NewestSourceMs: aggregateMs + 10, ReportingPowerBps: 8333, DispersionBps: 2, RoundSeq: 9})
	h.atBlockMs(readMs)
	want := pricefeed.RoundView{IndexPrice: e18(65000).BigInt(), MarkPrice: e18(65010).BigInt(), TimestampMs: aggregateMs,
		NewestSourceMs: aggregateMs + 10, Height: aggregateHeight, Sources: 4, ReportingPowerBps: 8333, DispersionBps: 2, RoundSeq: 9, Fresh: true}
	require.Equal(t, want, roundOf(h.meteredView("getRound", big.NewInt(0))))
	require.Equal(t, pricefeed.RoundView{IndexPrice: big.NewInt(0), MarkPrice: big.NewInt(0)}, roundOf(h.meteredView("getRound", big.NewInt(6))))
	// An aggregate from before activation has zero extension fields until aggregated.
	old := roundOf(h.meteredView("getRound", big.NewInt(1)))
	require.Equal(t, uint64(0), old.RoundSeq)
	require.Equal(t, uint64(0), old.NewestSourceMs)
	require.True(t, old.Fresh)
	decode := func(ids []*big.Int) []pricefeed.RoundView {
		return *abi.ConvertType(h.meteredView("getRounds", ids)[0], new([]pricefeed.RoundView)).(*[]pricefeed.RoundView)
	}
	require.Equal(t, []pricefeed.RoundView{old, want, old}, decode([]*big.Int{big.NewInt(1), big.NewInt(0), big.NewInt(1)}))
	require.Empty(t, decode([]*big.Int{}))
	ids := make([]*big.Int, 64)
	for i := range ids {
		ids[i] = big.NewInt(0)
	}
	rounds := decode(ids)
	require.Len(t, rounds, 64)
	for _, round := range rounds {
		require.Equal(t, want, round)
	}
	h.requireReverts(batchTooLarge, "getRounds", append(ids, big.NewInt(0)))
	for _, id := range []*big.Int{aboveU64, big.NewInt(18)} {
		h.requireReverts(unknownMarket, "getRound", id)
		h.requireReverts(unknownMarket, "getRounds", []*big.Int{big.NewInt(0), id})
	}
	h.atBlockMs(int64(aggregateMs + types.DefaultMaxPriceAgeMs + 1))
	want.Fresh = false
	require.Equal(t, want, roundOf(h.meteredView("getRound", big.NewInt(0))))
	h.atBlockMs(readMs)
	params := h.keeper.GetParams(h.ctx())
	params.Markets[0].Enabled = false
	require.NoError(t, h.keeper.SetParams(h.ctx(), params))
	require.Equal(t, want, roundOf(h.meteredView("getRound", big.NewInt(0))))
}

func TestV2ViewGuardsAndGas(t *testing.T) {
	h := newV2Harness(t)
	for _, tc := range []struct {
		name string
		args []interface{}
	}{
		{"getRound", []interface{}{big.NewInt(0)}},
		{"getRounds", []interface{}{[]*big.Int{big.NewInt(0), big.NewInt(1)}}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			input := h.input(tc.name, tc.args...)
			gas := uint64(3000 + 16*(len(input)-4))
			require.Equal(t, gas, h.precompile.RequiredGas(input))
			_, left, err := h.evm.StaticCall(h.caller, pricefeedAddress, input, gas)
			require.NoError(t, err)
			require.Zero(t, left)
			_, left, err = h.evm.StaticCall(h.caller, pricefeedAddress, input, gas-1)
			require.ErrorIs(t, err, vm.ErrOutOfGas)
			require.Zero(t, left)
			ret, _, err := h.evm.Call(h.caller, pricefeedAddress, input, suppliedGas, uint256.NewInt(1))
			requireRevert(t, ret, err, "LXP_PRECOMPILE_NON_PAYABLE")
			forwarder := common.HexToAddress("0x9002")
			h.stateDB.SetCode(forwarder, forwardingCode(true))
			ret, _, err = h.evm.Call(h.caller, forwarder, input, suppliedGas, uint256.NewInt(0))
			requireRevert(t, ret, err, "LXP_PRICEFEED_DELEGATECALL")
			ret, _, err = h.evm.StaticCall(h.caller, pricefeedAddress, input[:4], suppliedGas)
			requireRevert(t, ret, err, "LXP_PRECOMPILE_ARG_COUNT")
			unwired, err := pricefeed.NewPrecompileV2WithKeeper(nil, nil)
			require.NoError(t, err)
			ret, err = unwired.Run(h.evm, h.caller, h.caller, input, big.NewInt(0), true, false, nil)
			requireRevert(t, ret, err, "LXP_PRICEFEED_KEEPER_MISSING")
		})
	}
}

func TestV2ViewGolden1020(t *testing.T) {
	h := newV2Harness(t)
	h.stateDB.WithCtx(h.ctx().WithBlockHeight(300).WithBlockTime(time.UnixMilli(readMs)))
	staking := testkeeper.EVMTestApp.StakingKeeper
	for i, price := range []int64{10000, 10001, 10003} {
		seed := "round golden " + big.NewInt(int64(i)).String()
		operator, _ := h.validator(seed, stakingtypes.Bonded, false)
		validator, found := staking.GetValidator(h.ctx(), operator)
		require.True(t, found)
		validator, _ = validator.AddTokensFromDel(staking.TokensFromConsensusPower(h.ctx(), 1))
		staking.SetValidator(h.ctx(), validator)
		staking.SetValidatorByPowerIndex(h.ctx(), validator)
		feeder, _, err := h.keeper.RegisterFeedKey(h.ctx(), operator, feedPubKey(seed))
		require.NoError(t, err)
		accepted, refused, err := h.keeper.SubmitPrices(h.ctx(), types.MsgSubmitPrices{Feeder: feeder.String(), Observations: []types.Observation{{
			MarketId: 0, Sequence: 1, IndexPrice: sdk.NewInt(price).String(), MarkPrice: sdk.NewInt(price).String(), SourceTimestampMs: aggregateMs + uint64(i),
		}}})
		require.NoError(t, err)
		require.Equal(t, uint32(1), accepted)
		require.Zero(t, refused)
	}
	h.keeper.Aggregate(h.ctx())
	data, err := os.ReadFile("testdata/views_v2_golden.json")
	require.NoError(t, err)
	var golden map[string]string
	require.NoError(t, json.Unmarshal(data, &golden))
	cases := []struct {
		key, method string
		args        []interface{}
	}{
		{"getRound", "getRound", []interface{}{big.NewInt(0)}},
		{"getRounds", "getRounds", []interface{}{[]*big.Int{big.NewInt(0), big.NewInt(1), big.NewInt(0)}}},
		{"empty", "getRounds", []interface{}{[]*big.Int{}}},
		{"missing", "getRound", []interface{}{big.NewInt(1)}},
	}
	require.Len(t, golden, len(cases))
	for _, tc := range cases {
		t.Run(tc.key, func(t *testing.T) {
			input := h.input(tc.method, tc.args...)
			ret, left, err := h.evm.StaticCall(h.caller, pricefeedAddress, input, suppliedGas)
			require.NoError(t, err)
			require.Equal(t, suppliedGas-uint64(3000+16*(len(input)-4)), left)
			want, err := hex.DecodeString(golden[tc.key])
			require.NoError(t, err)
			require.NotEmpty(t, want)
			require.Equal(t, want, ret)
		})
	}
	// Reopening the precompile reads the same persisted extension.
	reopened, err := pricefeed.NewPrecompileV2WithKeeper(h.keeper, testkeeper.EVMTestApp.GetPrecompileKeepers().EVMK())
	require.NoError(t, err)
	ret, err := reopened.Run(h.evm, h.caller, h.caller, h.input("getRound", big.NewInt(0)), big.NewInt(0), true, false, nil)
	require.NoError(t, err)
	require.Equal(t, strings.ToLower(golden["getRound"]), hex.EncodeToString(ret))
}

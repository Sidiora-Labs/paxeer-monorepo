package perps_test

import (
	"math/big"
	"testing"

	app "github.com/Sidiora-Labs/Paxeer-X-Network/node"
	"github.com/Sidiora-Labs/Paxeer-X-Network/precompiles/perps"
	perpsabi "github.com/Sidiora-Labs/Paxeer-X-Network/precompiles/perps/abi"
	upgradetypes "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/x/upgrade/types"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/core/vm"
	"github.com/ethereum/go-ethereum/crypto"
	"github.com/holiman/uint256"
	"github.com/stretchr/testify/require"
)

func v2Env(t *testing.T) (*ordersEnv, *perps.V2) {
	e := newOrdersEnv(t)
	require.NoError(t, e.k.MigrateQuotes(e.ctx()))
	require.NoError(t, e.k.BeginQuotes(e.ctx()))
	e.fund(ordersTraderA, 10000)
	var err error
	e.perps, err = perpsabi.V2()
	require.NoError(t, err)
	v1, err := perps.NewPrecompile(ordersKeepers{perps: e.k})
	require.NoError(t, err)
	pc, err := perps.NewV2(ordersKeepers{perps: e.k}, v1)
	require.NoError(t, err)
	e.evm.SetPrecompiles(vm.PrecompiledContracts{ordersPerps: pc})
	return e, pc
}

func TestQuoteLeaseABI(t *testing.T) {
	e, pc := v2Env(t)
	for _, row := range []struct {
		name, selector string
		words          int
		gas            uint64
	}{
		{"setQuoteLease", "bbb77f63", 5, 66800}, {"getQuoteLease", "76aefbd2", 1, 1096}, {"getQuoteEpoch", "910d2b00", 1, 1096},
		{"placeLeasedOrder", "53147582", 16, 302360}, {"revokeQuoteLease", "95126039", 1, 5032960},
	} {
		id := e.perps.Methods[row.name].ID
		require.Equal(t, common.FromHex(row.selector), id)
		valid := append(common.CopyBytes(id), make([]byte, row.words*32)...)
		require.Equal(t, row.gas, pc.RequiredGas(valid))
		bad := [][]byte{valid[:len(valid)-1], append(common.CopyBytes(valid), 0)}
		if row.words == 16 {
			for _, index := range []int{32 + 31, 64, 96, 320 + 31, 416, 479, 480} {
				b := common.CopyBytes(valid)
				b[index+4] = 2
				bad = append(bad, b)
			}
		}
		for _, b := range bad {
			require.EqualValues(t, 22000+30*(len(b)-4), pc.RequiredGas(b))
			ret, err := pc.Run(e.evm, ordersTraderA, ordersTraderA, b, nil, false, false, nil)
			require.ErrorIs(t, err, vm.ErrExecutionReverted)
			require.Equal(t, crypto.Keccak256([]byte("PerpsInvalidParams()"))[:4], ret)
		}
	}
	set := []any{uint64(0), uint64(0), uint64(10), uint64(20), uint64(ordersNowMs/1000 + 5)}
	data, err := e.perps.Pack("setQuoteLease", set...)
	require.NoError(t, err)
	for _, flags := range [][3]bool{{true, false, false}, {false, true, false}, {false, false, true}} {
		val := new(big.Int)
		if flags[2] {
			val.SetInt64(1)
		}
		_, err := pc.Run(e.evm, ordersTraderA, ordersTraderA, data, val, flags[0], flags[1], nil)
		require.ErrorIs(t, err, vm.ErrExecutionReverted)
	}
	require.EqualValues(t, 1, e.mustCall(ordersTraderA, "setQuoteLease", set...)[0])
	p := limitOrder(true, 100, 10, 59000)
	p.Deadline = uint64(ordersNowMs/1000 + 30)
	p.TimeInForce = 3
	p.Cloid[0] = 1
	p.CollateralAmount = big.NewInt(1)
	_, revert := e.call(ordersTraderA, "placeLeasedOrder", p, uint64(1))
	require.Len(t, revert, 4)
	p.CollateralAmount = new(big.Int)
	id := e.mustCall(ordersTraderA, "placeLeasedOrder", p, uint64(1))[0]
	require.EqualValues(t, 1, e.mustCall(ordersTraderB, "getQuoteEpoch", id)[0])
	_, revert = e.call(ordersTraderB, "revokeQuoteLease", uint64(1))
	require.Equal(t, crypto.Keccak256([]byte("PerpsLeaseInactive()"))[:4], revert)
	e.mustCall(ordersTraderA, "revokeQuoteLease", uint64(1))
	require.EqualValues(t, 0, e.mustCall(ordersTraderB, "getQuoteEpoch", id)[0])
	logs := e.stateDB.GetAllLogs()
	require.Len(t, logs, 6)
	for i, name := range []string{"QuoteLeaseSet", "OrderPlaced", "OrderOptions", "QuoteTagged", "OrderCancelled", "QuoteLeaseEnded"} {
		require.Equal(t, e.perps.Events[name].ID, logs[i].Topics[0])
	}
}

func TestQuoteLeaseNestedRollback(t *testing.T) {
	e, _ := v2Env(t)
	wrapper := ordersTraderA
	input, err := e.perps.Pack("setQuoteLease", uint64(0), uint64(0), uint64(10), uint64(20), uint64(ordersNowMs/1000+5))
	require.NoError(t, err)
	// Forward calldata using CALL, then revert, exhaust memory gas or stop.
	forward := "3660006000376000600036600060006110155af1"
	for _, tc := range []struct {
		suffix string
		want   error
	}{
		{"60006000fd", vm.ErrExecutionReverted}, {"63ffffffff516000", vm.ErrOutOfGas}, {"00", nil},
	} {
		e.stateDB.SetCode(wrapper, common.FromHex(forward+tc.suffix))
		_, _, err = e.evm.Call(ordersTraderB, wrapper, input, 500000, uint256.NewInt(0))
		require.ErrorIs(t, err, tc.want)
		l, err := e.k.GetQuoteLease(e.ctx(), wrapper)
		require.NoError(t, err)
		if tc.want == nil {
			require.EqualValues(t, 1, l.Epoch)
			require.Len(t, e.stateDB.GetAllLogs(), 1)
		} else {
			require.Zero(t, l.Epoch)
			require.Empty(t, e.stateDB.GetAllLogs())
		}
	}
}

func TestQuoteLeaseHeightSelection(t *testing.T) {
	a := app.Setup(t, false, true, false)
	c := a.GetContextForDeliverTx(nil).WithBlockHeight(100)
	input := make([]byte, 164)
	copy(input, common.FromHex("bbb77f63"))
	plan := upgradetypes.Plan{Name: app.PerpsV2Upgrade, Height: 101}
	require.NoError(t, a.UpgradeKeeper.ScheduleUpgrade(c, plan))
	for _, tracing := range []bool{false, true} {
		require.NotEqualValues(t, 66800, a.EvmKeeper.CustomPrecompiles(c.WithIsTracing(tracing))[ordersPerps].RequiredGas(input))
	}
	c = c.WithBlockHeight(101)
	a.UpgradeKeeper.ApplyUpgrade(c, plan)
	require.EqualValues(t, 2, a.UpgradeKeeper.GetModuleVersionMap(c)["perps"])
	for _, h := range []int64{100, 101, 102} {
		for _, tracing := range []bool{false, true} {
			ctx := c.WithBlockHeight(h).WithIsTracing(tracing)
			pc := a.EvmKeeper.CustomPrecompiles(ctx)[ordersPerps]
			require.NotNil(t, pc)
			require.Equal(t, h >= 101, pc.RequiredGas(input) == 66800)
			require.EqualValues(t, 22960, pc.RequiredGas(append(common.CopyBytes(crypto.Keccak256([]byte("cancelOrder(uint256)"))[:4]), make([]byte, 32)...)))
		}
	}
}

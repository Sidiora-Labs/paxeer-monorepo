package perps_test

import (
	"fmt"
	"math/big"
	"testing"
	"time"

	"github.com/Sidiora-Labs/Paxeer-X-Network/modules/perps/keeper"
	"github.com/Sidiora-Labs/Paxeer-X-Network/modules/perps/types"
	"github.com/Sidiora-Labs/Paxeer-X-Network/precompiles/perps"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/core/vm"
	"github.com/ethereum/go-ethereum/crypto"
	"github.com/holiman/uint256"
	"github.com/stretchr/testify/require"
)

func pullEnv(t *testing.T) (*ordersEnv, *perps.V2) {
	e := newOrdersEnv(t)
	k := ordersKeepers{perps: e.k}
	v1, err := perps.NewPrecompile(k)
	require.NoError(t, err)
	v2, err := perps.NewV2(k, v1)
	require.NoError(t, err)
	e.evm.SetPrecompiles(vm.PrecompiledContracts{ordersPerps: v2})
	e.perps = v2.GetABI()
	for name, m := range v1.Methods {
		require.Equal(t, m.ID, e.perps.Methods[name].ID)
		require.Equal(t, v1.RequiredGas(m.ID), v2.RequiredGas(m.ID))
	}
	return e, v2
}

func TestPullWire(t *testing.T) {
	e, p := pullEnv(t)
	for _, tc := range []struct{ name, id string }{{"cancelAllOrders", "a990d93b"}, {"cancelOrdersPage", "0260a31e"}, {"getOrderWatermark", "c35e492b"}} {
		require.Equal(t, common.FromHex(tc.id), e.perps.Methods[tc.name].ID)
	}
	require.Equal(t, uint64(1000), p.RequiredGas(e.perps.Methods["getOrderWatermark"].ID))
	require.Zero(t, e.mustCall(ordersTraderA, "getOrderWatermark")[0].(*big.Int).Sign())
	input, err := e.perps.Pack("cancelAllOrders", []*big.Int{big.NewInt(0), big.NewInt(2)}, uint8(3), uint8(0), big.NewInt(0), uint16(200))
	require.NoError(t, err)
	require.Equal(t, uint64(5039680), p.RequiredGas(input))
	for _, i := range []int{0, 31, 32, 63, 64, 95, 128, 160, 191, 192, 224, 255, -1, -2} {
		b := common.CopyBytes(input)
		switch i {
		case -1:
			b = append(b, 0)
		case -2:
			b = b[:len(b)-1]
		case 255:
			b[4+i] = 0
		default:
			b[4+i] = 255
		}
		require.Equal(t, uint64(22000+30*(len(b)-4)), p.RequiredGas(b))
		out, _, err := e.evm.Call(ordersTraderA, ordersPerps, b, ordersCallGas, new(uint256.Int))
		require.ErrorIs(t, err, vm.ErrExecutionReverted)
		require.Equal(t, crypto.Keccak256([]byte("PerpsInvalidParams()"))[:4], out)
	}
	_, _, err = e.evm.StaticCall(ordersTraderA, ordersPerps, input, ordersCallGas)
	require.ErrorIs(t, err, vm.ErrExecutionReverted)
	_, _, err = e.evm.DelegateCall(ordersTraderA, ordersTraderA, ordersPerps, input, ordersCallGas, new(uint256.Int))
	require.ErrorIs(t, err, vm.ErrExecutionReverted)
	_, err = p.Run(e.evm, ordersTraderA, ordersTraderA, input, big.NewInt(1), false, false, nil)
	require.ErrorIs(t, err, vm.ErrExecutionReverted)
	require.Zero(t, e.logCount())
	e.mustCall(ordersTraderA, "cancelAllOrders", []*big.Int{}, uint8(3), uint8(0), big.NewInt(0), uint16(1))
	require.Equal(t, 1, e.logCount())
}

func TestPullNestedRollback(t *testing.T) {
	e, p := pullEnv(t)
	e.fund(ordersTraderA, 1000)
	e.mustCall(ordersTraderA, "placeOrder", limitOrder(true, 600, 20, 60000))
	input, err := e.perps.Pack("cancelAllOrders", []*big.Int{}, uint8(3), uint8(0), big.NewInt(0), uint16(1))
	require.NoError(t, err)
	logs := e.logCount()
	_, _, err = e.evm.Call(ordersTraderA, ordersPerps, input, p.RequiredGas(input)-1, new(uint256.Int))
	require.ErrorIs(t, err, vm.ErrOutOfGas)
	// Copy calldata, CALL the venue as the owner, INVALID if the child failed.
	prefix := common.FromHex("3660006000376000600036600060006110155af1601857fe5b")
	for _, tc := range []struct {
		tail string
		want error
	}{{"60006000fd", vm.ErrExecutionReverted}, {"600163ffffffff52", vm.ErrOutOfGas}, {"00", nil}} {
		e.stateDB.SetCode(ordersTraderA, append(common.CopyBytes(prefix), common.FromHex(tc.tail)...))
		_, _, err = e.evm.Call(ordersTraderB, ordersTraderA, input, 200000, new(uint256.Int))
		if tc.want != nil {
			require.ErrorIs(t, err, tc.want)
			require.Equal(t, logs, e.logCount())
			require.Equal(t, types.OrderStatusResting, e.order(1).Status)
			require.Equal(t, uint64(1), e.account(ordersTraderA).OpenOrderCount)
		} else {
			require.NoError(t, err)
			require.Equal(t, logs+2, e.logCount())
			require.Zero(t, e.account(ordersTraderA).OpenOrderCount)
		}
	}
}

func TestPullEVM(t *testing.T) {
	for _, n := range []int{120, 136, 200, 1000} {
		t.Run(fmt.Sprint(n), func(t *testing.T) {
			e, p := pullEnv(t)
			e.fund(ordersTraderA, 1000000)
			for i := 0; i < n; i++ {
				_, err := e.k.PlaceOrder(e.ctx(), ordersTraderA, keeper.OrderParams{IsLong: true, SizeUsd: ordersE18(600), Leverage: ordersE18(20), LimitPrice: ordersE18(60000)})
				require.NoError(t, err)
			}
			require.NoError(t, e.k.SetPaused(e.ctx(), e.k.Authority(), true))
			e.requireRevert("PerpsBatchLimit", ordersTraderA, "cancelAllOrders", []*big.Int{}, uint8(3), uint8(0), big.NewInt(0), uint16(1))
			require.Zero(t, e.logCount())
			scan := uint16(max(200, n))
			input, err := e.perps.Pack("cancelAllOrders", []*big.Int{}, uint8(3), uint8(0), big.NewInt(0), scan)
			require.NoError(t, err)
			gas := uint64(37760) + 25000*uint64(scan)
			require.Equal(t, gas, p.RequiredGas(input))
			start := time.Now()
			out, left, err := e.evm.Call(ordersTraderA, ordersPerps, input, gas, new(uint256.Int))
			elapsed := time.Since(start)
			require.NoError(t, err)
			require.Zero(t, left)
			t.Logf("n=%d gas=%d logs=%d elapsed_us=%d", n, gas, e.logCount(), elapsed.Microseconds())
			require.Equal(t, int64(n), new(big.Int).SetBytes(out[:32]).Int64())
			require.Equal(t, int64(n), new(big.Int).SetBytes(out[32:]).Int64())
			logs := e.perpsLogsSince(0)
			require.Len(t, logs, n+1)
			for i, l := range logs[:n] {
				e.requireLog(l, "OrderCancelled", big.NewInt(int64(i+1)), ordersTraderA)
			}
			require.Equal(t, []common.Hash{e.perps.Events["OrdersPulled"].ID, common.BytesToHash(ordersTraderA.Bytes()), common.BigToHash(big.NewInt(int64(n)))}, logs[n].Topics)
			data, err := e.perps.Events["OrdersPulled"].Inputs.NonIndexed().Unpack(logs[n].Data)
			require.NoError(t, err)
			filter, err := e.perps.Methods["cancelAllOrders"].Inputs[:3].Pack([]*big.Int{}, uint8(3), uint8(0))
			require.NoError(t, err)
			require.Equal(t, []any{[32]byte(crypto.Keccak256Hash(filter)), big.NewInt(int64(n)), uint16(n), false}, data)
			require.Zero(t, e.account(ordersTraderA).OpenOrderCount)
		})
	}
}

func TestPullPageWire(t *testing.T) {
	e, p := pullEnv(t)
	e.fund(ordersTraderA, 5000)
	for i := 0; i < 3; i++ {
		e.mustCall(ordersTraderA, "placeOrder", limitOrder(true, 600, 20, 60000))
	}
	markets := []*big.Int{big.NewInt(0)}
	page := func(through, after int64, scan uint16) []any {
		return []any{markets, uint8(3), uint8(1), big.NewInt(through), big.NewInt(after), scan}
	}
	for _, args := range [][]any{page(0, 0, 1), page(3, 4, 1), page(4, 0, 1), page(3, 0, 0), page(3, 0, 1001)} {
		e.requireRevert("PerpsInvalidParams", ordersTraderA, "cancelOrdersPage", args...)
	}
	b, err := e.perps.Pack("cancelOrdersPage", page(2, 0, 1)...)
	require.NoError(t, err)
	require.Equal(t, uint64(64680), p.RequiredGas(b))
	require.Equal(t, []any{big.NewInt(1), uint16(1), true}, e.mustCall(ordersTraderA, "cancelOrdersPage", page(2, 0, 1)...))
	require.Equal(t, []any{big.NewInt(2), uint16(1), false}, e.mustCall(ordersTraderA, "cancelOrdersPage", page(2, 1, 1)...))
	require.Equal(t, []any{big.NewInt(2), uint16(0), false}, e.mustCall(ordersTraderA, "cancelOrdersPage", page(2, 2, 1)...))
	require.Equal(t, uint64(1), e.account(ordersTraderA).OpenOrderCount)
	for i := 1; i <= 32; i++ {
		markets = append(markets, big.NewInt(int64(i)))
	}
	e.requireRevert("PerpsInvalidParams", ordersTraderA, "cancelAllOrders", markets, uint8(3), uint8(0), big.NewInt(0), uint16(1))
	e.requireRevert("PerpsInvalidParams", ordersTraderA, "cancelAllOrders", markets[:1], uint8(3), uint8(3), big.NewInt(0), uint16(1))
	require.Equal(t, []any{big.NewInt(3), uint16(0)}, e.mustCall(ordersTraderA, "cancelAllOrders", markets[:1], uint8(3), uint8(2), big.NewInt(0), uint16(1)))
	require.Equal(t, []any{big.NewInt(3), uint16(1)}, e.mustCall(ordersTraderA, "cancelAllOrders", markets[:32], uint8(3), uint8(0), big.NewInt(0), uint16(1)))
}

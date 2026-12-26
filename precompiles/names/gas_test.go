package names

import (
	"fmt"
	"math/big"
	"strings"
	"testing"

	"github.com/ethereum/go-ethereum/core/tracing"
	"github.com/ethereum/go-ethereum/core/vm"
	"github.com/holiman/uint256"
	"github.com/stretchr/testify/require"
)

// Record the charge boundaries on a successful call, then starve each
// charge by exactly one gas. Exercise the EVM's own snapshot and journal.
func (f *fixture) gasChecks(from Address, value *big.Int, data []byte) uint64 {
	t := f.t
	t.Helper()
	root := f.db.Copy().IntermediateRoot(true)
	logs := len(f.db.Logs())
	before := f.db.Snapshot()
	var boundaries []uint64
	f.evm.Config.Tracer = &tracing.Hooks{OnGasChange: func(old, next uint64, reason tracing.GasChangeReason) {
		if reason == tracing.GasChangeCallPrecompiledContract && next < old {
			boundaries = append(boundaries, gasLimit-next)
		}
	}}
	amount := uint256.MustFromBig(value)
	out, left, err := f.evm.Call(from, Contract, data, gasLimit, amount)
	require.NoError(t, err, "%x", out)
	f.evm.Config.Tracer = nil
	used := gasLimit - left
	require.NotEmpty(t, boundaries)
	require.Equal(t, used, boundaries[len(boundaries)-1])
	f.db.RevertToSnapshot(before)
	for i, cost := range boundaries {
		ret, left, err := f.evm.Call(from, Contract, data, cost-1, amount)
		require.ErrorIs(t, err, vm.ErrOutOfGas, "charge %d limit %d", i, cost-1)
		require.Empty(t, ret)
		require.Zero(t, left)
		require.Len(t, f.db.Logs(), logs)
		require.Equal(t, root, f.db.Copy().IntermediateRoot(true), "state or balance changed at charge %d", i)
	}
	snapshot := f.db.Snapshot()
	_, left, err = f.evm.Call(from, Contract, data, used, amount)
	require.NoError(t, err)
	require.Zero(t, left)
	f.db.RevertToSnapshot(snapshot)
	t.Logf("gas=%d charges=%d", used, len(boundaries))
	return used
}

func TestGasGolden(t *testing.T) {
	tests := []struct {
		name string
		gas  uint64
	}{
		{"commit", 54976},
		{"register-free", 298181},
		{"register-paid", 318317},
		{"renew", 45623},
		{"setText", 77350},
		{"setContenthash", 49989},
		{"transferFrom", 108688},
		{"multicall-16", 1237705},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			f := setup(t)
			f.mint()
			value := new(big.Int)
			f.fund(Contract, big.NewInt(42))
			f.fund(alice, big.NewInt(9000000000000000000))
			var data []byte
			switch tc.name {
			case "commit":
				data = input(commit, word(1))
			case "register-free", "register-paid":
				r := request("example", alice)
				if tc.name == "register-paid" {
					r.Label = "abcd"
					value.SetInt64(5000000000000000001)
				}
				f.commit(alice, r)
				f.evm.Context.Time += 60
				data = input(registerSig, r)
			case "renew":
				r := request("abcd", alice)
				f.commit(alice, r)
				f.evm.Context.Time += 60
				f.pay(alice, big.NewInt(5e18), registerSig, r)
				f.fund(alice, big.NewInt(6e18))
				value.SetInt64(5e18)
				data = input(renewSig, "abcd", big.NewInt(year))
			case "setText":
				data = input(setText, site, "url", "https://example.pax")
			case "setContenthash":
				data = input(setHash, site, content)
			case "transferFrom":
				data = input(move, alice, bob, id)
			case "multicall-16":
				var calls [][]byte
				for i := 0; i < 16; i++ {
					calls = append(calls, input(setText, site, fmt.Sprint(i), "value"))
				}
				data = input(multi, calls)
			}
			require.Equal(t, tc.gas, f.gasChecks(alice, value, data))
		})
	}
}
func TestGasInputLimit(t *testing.T) {
	f := setup(t)
	f.mint()
	var calls [][]byte
	for i := 0; i < 16; i++ {
		calls = append(calls, input(setText, site, fmt.Sprintf("%0128d", i), strings.Repeat("z", 2048)))
	}
	b := input(multi, calls)
	data := append(b, make([]byte, 65536-len(b))...)
	_, left, err := NewPrecompile().RunAndCalculateGas(nil, alice, alice, data, 6143, nil, nil, false, false)
	require.ErrorIs(t, err, vm.ErrOutOfGas)
	require.Zero(t, left)
	out, _, err := f.evm.Call(alice, Contract, append(data, 0), gasLimit, new(uint256.Int))
	f.reverted(out, err, "InvalidRecord")
	_, left, err = f.evm.Call(alice, Contract, data, gasLimit, new(uint256.Int))
	require.NoError(t, err)
	t.Logf("65536 bytes, 16 distinct maximum-size text records: %d gas", gasLimit-left)
}

package names

import (
	"encoding/binary"
	"math/big"
	"reflect"
	"testing"

	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/core"
	"github.com/ethereum/go-ethereum/core/state"
	"github.com/ethereum/go-ethereum/core/types"
	"github.com/ethereum/go-ethereum/core/vm"
	"github.com/ethereum/go-ethereum/crypto"
	"github.com/ethereum/go-ethereum/params"
	"github.com/holiman/uint256"
	"github.com/stretchr/testify/require"
)

const gasLimit = 100_000_000

var (
	alice = common.HexToAddress("0xaabbcc")
	bob   = common.HexToAddress("0xbbaa")
	carol = common.HexToAddress("0xccaa")
	gov   = Defaults().Governance
)

type fixture struct {
	t   *testing.T
	evm *vm.EVM
	db  *state.StateDB
}

func setup(t *testing.T) *fixture {
	db, err := state.New(types.EmptyRootHash, state.NewDatabaseForTesting())
	require.NoError(t, err)
	db.SetCode(Contract, []byte{0xfe})
	Defaults().Write(func(k, v Hash) { db.SetState(Contract, k, v) })
	b := vm.BlockContext{Time: 1800000000, BlockNumber: big.NewInt(9), Random: &Hash{}, Transfer: core.Transfer, CanTransfer: core.CanTransfer}
	evm := vm.NewEVM(b, db, params.AllDevChainProtocolChanges, vm.Config{}, map[Address]vm.PrecompiledContract{Contract: NewPrecompile()})
	return &fixture{t, evm, db}
}
func methodFor(sig string) method {
	m := selectors[[4]byte(crypto.Keccak256([]byte(sig)))]
	if m.Sig != sig {
		panic(sig)
	}
	return m
}
func input(sig string, a ...any) []byte {
	m := methodFor(sig)
	return append(append([]byte{}, m.ID...), pack(m.Inputs, a...)...)
}
func (f *fixture) ok(from Address, sig string, a ...any) args {
	f.t.Helper()
	return f.pay(from, new(big.Int), sig, a...)
}
func (f *fixture) pay(from Address, value *big.Int, sig string, a ...any) args {
	f.t.Helper()
	out, _, err := f.evm.Call(from, Contract, input(sig, a...), gasLimit, uint256.MustFromBig(value))
	require.NoError(f.t, err, "%s %x", sig, out)
	result, err := methodFor(sig).Outputs.Unpack(out)
	require.NoError(f.t, err, sig)
	return result
}
func (f *fixture) fails(from Address, reason, sig string, a ...any) {
	f.t.Helper()
	out, _, err := f.evm.Call(from, Contract, input(sig, a...), gasLimit, new(uint256.Int))
	f.reverted(out, err, reason)
}
func (f *fixture) reverted(out []byte, err error, reason string) {
	f.t.Helper()
	require.ErrorIs(f.t, err, vm.ErrExecutionReverted)
	if reason == "" {
		require.Empty(f.t, out)
	} else {
		require.Equal(f.t, crypto.Keccak256([]byte(reason + "()"))[:4], out)
	}
}
func zeroInput(m method) []byte {
	a := make([]any, len(m.Inputs))
	for i, arg := range m.Inputs {
		v := reflect.New(arg.Type.GetType()).Elem()
		if v.Kind() == reflect.Struct {
			v.FieldByName("Duration").Set(reflect.ValueOf(big.NewInt(0)))
		}
		if v.Kind() == reflect.Pointer {
			v.Set(reflect.ValueOf(big.NewInt(0)))
		}
		a[i] = v.Interface()
	}
	return input(m.Sig, a...)
}
func TestDispatch(t *testing.T) {
	f := setup(t)
	for _, m := range selectors {
		t.Run(m.Sig, func(t *testing.T) {
			f := *f
			f.t = t
			data := zeroInput(m)
			access := anyone
			switch m.RawName {
			case "addController", "removeController", "setRegistrarController", "unfreeze", "setCommitmentAges", "setPrice", "setReserved", "setResolvers", "setTreasury", "proposeGovernance", "setEmergencyCouncil", "setMaxRegistrationDuration", "setMinRegistrationDuration", "unpause":
				access = governance
			case "acceptGovernance":
				access = pending
			case "pause", "freeze":
				access = emergency
			case "register", "renew":
				if m.role == registrar {
					access = onlyController
				}
			}
			require.Equal(t, access, m.access)
			out, _, err := f.evm.CallCode(alice, Contract, data, gasLimit, new(uint256.Int))
			f.reverted(out, err, "Unauthorised")
			out, _, err = f.evm.DelegateCall(bob, alice, Contract, data, gasLimit, new(uint256.Int))
			f.reverted(out, err, "Unauthorised")
			if m.mode != payable {
				out, _, err = NewPrecompile().RunAndCalculateGas(f.evm, alice, alice, data, gasLimit, big.NewInt(1), nil, false, false)
				f.reverted(out, err, "")
			}
			if m.mode != read && m.mode != batch {
				out, _, err = NewPrecompile().RunAndCalculateGas(nil, alice, alice, data, gasLimit, nil, nil, true, false)
				f.reverted(out, err, "Unauthorised")
			}
			if access != anyone {
				out, _, err = f.evm.Call(alice, Contract, data, gasLimit, new(uint256.Int))
				why := "GovernanceOnly"
				if access == onlyController {
					why = "ControllerOnly"
				}
				f.reverted(out, err, why)
			}
			if m.mode == write || m.mode == payable {
				f.db.SetState(Contract, Slot("param.paused"), word(1))
				out, _, err = f.evm.Call(alice, Contract, data, gasLimit, new(uint256.Int))
				f.reverted(out, err, "NamesPaused")
				f.db.SetState(Contract, Slot("param.paused"), Hash{})
			}
		})
	}
}
func TestStrictDecode(t *testing.T) {
	f := setup(t)
	for _, b := range [][]byte{nil, {1, 2, 3}, {1, 2, 3, 4}, input("setTTL(bytes32,uint64)", Hash{}, uint64(4))[:67]} {
		out, _, err := f.evm.Call(alice, Contract, b, gasLimit, new(uint256.Int))
		f.reverted(out, err, "")
	}
	for _, tc := range []struct {
		sig   string
		index int
	}{
		{"setApprovalForAll(address,bool)", 0}, {"setApprovalForAll(address,bool)", 32},
		{"setTTL(bytes32,uint64)", 32}, {"setPrice(uint8,uint256)", 0}, {"supportsInterface(bytes4)", 4},
		{commitSig, 64}, {commitSig, 160}, {commitSig, 224},
	} {
		b := zeroInput(methodFor(tc.sig))
		b[4+tc.index] = 1
		out, _, err := f.evm.Call(alice, Contract, b, gasLimit, new(uint256.Int))
		f.reverted(out, err, "")
	}
	b := input("setAddr(bytes32,address)", word(1), alice)
	b[36] = 1
	f.fails(alice, "", "multicall(bytes[])", [][]byte{b})
	list := make([][]byte, 16)
	list[0] = make([]byte, 4000)
	data := input("multicall(bytes[])", list)
	for i := 1; i < 16; i++ {
		copy(data[68+i*32:], data[68:100])
	}
	out, _, err := f.evm.Call(alice, Contract, data, gasLimit, new(uint256.Int))
	f.reverted(out, err, "InvalidRecord")
	data = input("setText(bytes32,string,string)", Hash{}, "", string(make([]byte, 1000)))
	copy(data[36:68], data[68:100])
	out, _, err = f.evm.Call(alice, Contract, data, gasLimit, new(uint256.Int))
	f.reverted(out, err, "InvalidRecord")
	require.Panics(t, func() { pack(methodFor("ttl(bytes32)").Outputs, big.NewInt(1)) })
}

const commitSig = "makeCommitment((string,address,uint256,bytes32,address,bytes[],uint8,bytes32))"

func TestInterfaceIDs(t *testing.T) {
	f := setup(t)
	for i, id := range []uint32{0x01ffc9a7, 0x80ac58cd, 0x3b3b57de, 0x691f3431, 0x59d1d43c, 0xbc1c58d1, 0xffffffff, 1} {
		var b [4]byte
		binary.BigEndian.PutUint32(b[:], id)
		require.Equal(t, i < 6, f.ok(alice, "supportsInterface(bytes4)", b)[0])
	}
}
func TestOverloadedEvents(t *testing.T) {
	f := setup(t)
	c := call{evm: f.evm, gas: gasLimit}
	id := big.NewInt(42)
	h := word(42)
	owner := addressWord(alice)
	for _, tc := range []struct {
		sig    string
		args   []any
		topics []Hash
		data   []byte
	}{
		{"Transfer(bytes32,address)", args{h, alice}, []Hash{h}, owner[:]},
		{"Transfer(address,address,uint256)", args{bob, alice, id}, []Hash{addressWord(bob), owner, h}, nil},
		{"NameRegistered(uint256,address,uint256)", args{id, alice, id}, []Hash{h, owner}, h[:]},
		{"NameRenewed(uint256,uint256)", args{id, id}, []Hash{h}, h[:]},
		{"NameRegistered(string,bytes32,address,uint256,uint256,bytes32)", args{"abc", h, alice, id, id, h}, []Hash{h, owner}, common.FromHex("0x" + eventWords(128, 42, 42, 42, 3) + "616263" + stringZeros(58))},
		{"NameRenewed(string,bytes32,uint256,uint256)", args{"abc", h, id, id}, []Hash{h}, common.FromHex("0x" + eventWords(96, 42, 42, 3) + "616263" + stringZeros(58))},
	} {
		c.emit(tc.sig, tc.args...)
		logs := f.db.Logs()
		l := logs[len(logs)-1]
		require.Equal(t, append([]Hash{crypto.Keccak256Hash([]byte(tc.sig))}, tc.topics...), l.Topics)
		require.Equal(t, tc.data, l.Data)
	}
}
func eventWords(ns ...uint64) string {
	var s string
	for _, n := range ns {
		s += word(n).Hex()[2:]
	}
	return s
}
func stringZeros(n int) string { return (Hash{}).Hex()[2 : 2+n] }
func FuzzSelectors(f *testing.F) {
	for i, spec := range methods {
		m := methodFor(spec.signature)
		f.Add(uint8(i), zeroInput(m)[4:])
	}
	f.Fuzz(func(t *testing.T, i uint8, body []byte) {
		m := methodFor(methods[int(i)%len(methods)].signature)
		fx := setup(t)
		fx.evm.Call(gov, Contract, append(append([]byte{}, m.ID...), body...), gasLimit, new(uint256.Int))
	})
}

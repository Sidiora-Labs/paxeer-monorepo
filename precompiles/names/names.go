package names

import (
	_ "embed"
	"math/big"
	"strings"

	"github.com/ethereum/go-ethereum/accounts/abi"
	"github.com/ethereum/go-ethereum/core/tracing"
	"github.com/ethereum/go-ethereum/core/vm"
)

//go:embed abi.json
var rawABI string
var contractABI, selectors, events = loadABI()

type role uint8

const (
	registry role = iota
	registrar
	resolver
	controller
	reverse
	management
)

type callMode uint8

const (
	read callMode = iota
	write
	payable
	admin
	batch
)

type permission uint8

const (
	anyone permission = iota
	governance
	emergency
	pending
	onlyController
)

type methodSpec struct {
	signature string
	role      role
	mode      callMode
	access    permission
}
type method struct {
	methodSpec
	abi.Method
}

func loadABI() (abi.ABI, map[[4]byte]method, map[string]abi.Event) {
	a, err := abi.JSON(strings.NewReader(rawABI))
	if err != nil {
		panic(err)
	}
	bySig := make(map[string]abi.Method)
	for _, m := range a.Methods {
		bySig[m.Sig] = m
	}
	table := make(map[[4]byte]method)
	for _, spec := range methods {
		m, ok := bySig[spec.signature]
		if !ok || m.IsConstant() != (spec.mode == read) || m.IsPayable() != (spec.mode == payable) {
			panic(spec.signature)
		}
		id := [4]byte(m.ID)
		if _, ok := table[id]; ok {
			panic("duplicate names selector")
		}
		table[id] = method{spec, m}
	}
	if len(table) != len(a.Methods) {
		panic("incomplete names table")
	}
	byEvent := make(map[string]abi.Event)
	for _, e := range a.Events {
		byEvent[e.Sig] = e
	}
	if len(byEvent) != 33 || len(byEvent) != len(eventSignatures) {
		panic("incomplete names events")
	}
	for _, sig := range eventSignatures {
		if _, ok := byEvent[sig]; !ok {
			panic(sig)
		}
	}
	return a, table, byEvent
}

type Precompile struct{}

var _ vm.DynamicGasPrecompiledContract = Precompile{}

func NewPrecompile() *Precompile                   { return &Precompile{} }
func (Precompile) GetName() string                 { return ModuleName }
func (Precompile) Address() Address                { return Contract }
func (Precompile) GetABI() abi.ABI                 { return contractABI }
func (Precompile) RequiredGas(input []byte) uint64 { return 3 * words(len(input)) }
func (Precompile) Run(*vm.EVM, Address, Address, []byte, *big.Int, bool, bool, *tracing.Hooks) ([]byte, error) {
	return nil, vm.ErrExecutionReverted
}

type call struct {
	evm    *vm.EVM
	gas    uint64
	caller Address
	value  *big.Int
	hooks  *tracing.Hooks
	static bool
}

type args []any

func (a args) hash(i int) Hash    { return a[i].([32]byte) }
func (a args) addr(i int) Address { return a[i].(Address) }
func (a args) num(i int) *big.Int {
	switch v := a[i].(type) {
	case *big.Int:
		return v
	case uint64:
		return new(big.Int).SetUint64(v)
	case uint8:
		return new(big.Int).SetUint64(uint64(v))
	default:
		panic("invalid uint argument")
	}
}
func (a args) str(i int) string { return a[i].(string) }
func pack(types abi.Arguments, values ...any) []byte {
	b, err := types.Pack(values...)
	if err != nil {
		panic(err)
	}
	return b
}
func (p Precompile) RunAndCalculateGas(evm *vm.EVM, caller, _ Address, input []byte, supplied uint64, value *big.Int, hooks *tracing.Hooks, static, delegate bool) (ret []byte, left uint64, err error) {
	c := call{evm: evm, caller: caller, gas: supplied, value: value, hooks: hooks, static: static}
	defer c.finish(&ret, &left, &err)
	check(len(input) <= 65536, "InvalidRecord")
	c.charge(p.RequiredGas(input))
	m := lookup(input)
	check(!delegate, "Unauthorised")
	if value == nil {
		c.value = new(big.Int)
	}
	decoded(m.mode == payable || c.value.Sign() == 0)
	a := m.decode(input[4:])
	c.guard(m)
	ret = c.execute(m, a)
	return ret, c.gas, nil
}

func (c *call) guard(m method) {
	if m.mode == batch || m.mode == read && m.RawName != "rentPrice" {
		return
	}
	check(!c.static || m.mode == read, "Unauthorised")
	check(c.has("param.governance") && c.has("param.emergency") && c.has("param.treasury"), "InvalidConfiguration")
	if m.mode == write || m.mode == payable {
		check(!c.has("param.paused"), "NamesPaused")
	}
	switch m.access {
	case anyone:
	case governance:
		check(c.caller == c.addr("param.governance"), "GovernanceOnly")
	case emergency:
		check(c.caller == c.addr("param.governance") || c.caller == c.addr("param.emergency"), "GovernanceOnly")
	case pending:
		check(c.caller != (Address{}) && c.caller == c.addr("param.pendingGovernance"), "GovernanceOnly")
	case onlyController:
		check(c.controllerAllowed(), "ControllerOnly")
	default:
		panic(m.Sig)
	}
}

func (c *call) execute(m method, a args) []byte {
	if m.mode == read {
		return c.read(m, a)
	}
	switch m.role {
	case registry:
		return c.registry(m, a)
	case registrar:
		return c.registrar(m, a)
	case controller:
		return c.controller(m, a)
	case resolver:
		if m.mode == batch {
			return c.multicall(m, a[0].([][]byte))
		}
		return c.resolver(m, a, false)
	case reverse:
		return c.reverse(m, a)
	case management:
		return c.manage(m, a)
	}
	panic(m.Sig)
}

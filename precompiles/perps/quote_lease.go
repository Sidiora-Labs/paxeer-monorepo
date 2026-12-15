package perps

import (
	"bytes"
	"errors"
	"math"
	"math/big"

	"github.com/Sidiora-Labs/Paxeer-X-Network/modules/perps/keeper"
	"github.com/Sidiora-Labs/Paxeer-X-Network/modules/perps/types"
	pcommon "github.com/Sidiora-Labs/Paxeer-X-Network/precompiles/common"
	perpsabi "github.com/Sidiora-Labs/Paxeer-X-Network/precompiles/perps/abi"
	sdk "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/types"
	"github.com/ethereum/go-ethereum/accounts/abi"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/core/tracing"
	ethtypes "github.com/ethereum/go-ethereum/core/types"
	"github.com/ethereum/go-ethereum/core/vm"
	"github.com/ethereum/go-ethereum/crypto"
)

var leaseGas = pcommon.GasTable{
	"setQuoteLease":    {Write: true, Surcharge: 60_000},
	"revokeQuoteLease": {Write: true, Surcharge: 30_000 + keeper.MaxAccountTags*25_000},
	"placeLeasedOrder": {Write: true, Surcharge: 285_000},
	"getQuoteLease":    {},
	"getQuoteEpoch":    {},
}

type V2 struct {
	legacy vm.PrecompiledContract
	lease  *pcommon.Precompile
}

type leaseExecutor struct{ k *keeper.Keeper }

func NewV2(k *keeper.Keeper, legacy vm.PrecompiledContract) (*V2, error) {
	a, err := perpsabi.LeaseABI()
	if err != nil {
		return nil, err
	}
	return &V2{legacy, pcommon.NewPrecompile(a, leaseExecutor{k}, common.HexToAddress(PerpsAddress), PrecompileName).WithGasTable(leaseGas)}, nil
}

// All five methods are static tuples. Check padding before ABI decoding,
// including left-aligned bytes16 and canonical zero/one booleans.
func (p *V2) shape(input []byte) (known, valid bool) {
	if len(input) < 4 {
		return false, false
	}
	m, err := p.lease.MethodById(input[:4])
	if err != nil {
		return false, false
	}
	b := input[4:]
	var zero [32]byte
	fits := func(i, n int) bool { return bytes.Equal(b[i*32:i*32+32-n], zero[:32-n]) }
	boolean := func(i int) bool { return fits(i, 1) && b[i*32+31] <= 1 }
	switch m.Name {
	case "setQuoteLease":
		return true, len(b) == 160 && fits(0, 8) && fits(1, 8) && fits(2, 8) && fits(3, 8) && fits(4, 8)
	case "revokeQuoteLease":
		return true, len(b) == 32 && fits(0, 8)
	case "getQuoteLease":
		return true, len(b) == 32 && fits(0, 20)
	case "getQuoteEpoch":
		return true, len(b) == 32
	case "placeLeasedOrder":
		return true, len(b) == 512 && boolean(1) && fits(2, 1) && fits(3, 1) &&
			boolean(10) && fits(13, 8) && bytes.Equal(b[464:480], zero[:16]) && fits(15, 8)
	}
	return true, false
}

func (p *V2) RequiredGas(input []byte) uint64 {
	known, valid := p.shape(input)
	if !known {
		return p.legacy.RequiredGas(input)
	}
	if !valid {
		n := uint64(len(input) - 4)
		if n > (math.MaxUint64-22_000)/30 {
			return math.MaxUint64
		}
		return 22_000 + 30*n
	}
	return p.lease.RequiredGas(input)
}

func (p *V2) Run(evm *vm.EVM, caller, contract common.Address, input []byte, value *big.Int, readOnly, delegate bool, hooks *tracing.Hooks) ([]byte, error) {
	known, valid := p.shape(input)
	if !known {
		return p.legacy.Run(evm, caller, contract, input, value, readOnly, delegate, hooks)
	}
	if !valid {
		return revertOf(types.ErrInvalidParams), vm.ErrExecutionReverted
	}
	return p.lease.Run(evm, caller, contract, input, value, readOnly, delegate, hooks)
}

func (leaseExecutor) RequiredGas(b []byte, m *abi.Method) uint64 { return leaseGas[m.Name].Gas(b) }

func (p leaseExecutor) Execute(ctx sdk.Context, m *abi.Method, a, _ common.Address, args []interface{}, value *big.Int, readOnly bool, evm *vm.EVM, _ *tracing.Hooks) (ret []byte, err error) {
	defer func() {
		if err != nil {
			switch {
			case errors.Is(err, keeper.ErrLeaseInactive):
				ret = crypto.Keccak256([]byte("PerpsLeaseInactive()"))[:4]
			case errors.Is(err, keeper.ErrCapacity):
				ret = crypto.Keccak256([]byte("PerpsCapacity()"))[:4]
			default:
				ret = revertOf(err)
			}
		}
	}()
	if ctx.EVMPrecompileCalledFromDelegateCall() {
		return nil, types.ErrDelegatecall
	}
	if readOnly && leaseGas[m.Name].Write {
		return nil, types.ErrStaticCall
	}
	if err = pcommon.ValidateNonPayable(value); err != nil {
		return nil, err
	}
	if p.k == nil || !p.k.QuoteRules(ctx) {
		return nil, types.ErrInvalidParams
	}
	c, write := ctx.CacheContext()
	var events []types.EventRecord
	var out []any
	switch m.Name {
	case "getQuoteLease":
		l, err := p.k.GetQuoteLease(ctx, args[0].(common.Address))
		if err != nil {
			return nil, err
		}
		return m.Outputs.Pack(l.Epoch, l.EndHeight, l.EndUnix, l.Count, l.Active(ctx))
	case "getQuoteEpoch":
		id, err := ordersWord(args[0], "orderId")
		if err != nil {
			return nil, err
		}
		epoch, err := p.k.GetQuoteEpoch(ctx, id)
		if err != nil {
			return nil, err
		}
		return m.Outputs.Pack(epoch)
	case "setQuoteLease":
		l, err := p.k.SetQuoteLease(c, a, args[0].(uint64), args[1].(uint64), args[2].(uint64), args[3].(uint64), args[4].(uint64))
		if err != nil {
			return nil, err
		}
		events = []types.EventRecord{{Name: "QuoteLeaseSet", Args: []any{a, l.Epoch, l.EndHeight, l.EndUnix}}}
		out = []any{l.Epoch}
	case "revokeQuoteLease":
		events, err = p.k.RevokeQuoteLease(c, a, args[0].(uint64))
		if err != nil {
			return nil, err
		}
	case "placeLeasedOrder":
		arg := abi.ConvertType(args[0], new(orderParamsArg)).(*orderParamsArg)
		if arg.CollateralAmount.Sign() != 0 {
			return nil, types.ErrInvalidParams
		}
		params, err := orderParamsOf(*arg)
		if err != nil {
			return nil, err
		}
		r, err := p.k.PlaceLeasedOrder(c, a, params, args[1].(uint64))
		if err != nil {
			return nil, err
		}
		events = r.Events
		out = []any{r.OrderID.ToBig()}
	default:
		return nil, types.ErrInvalidParams
	}
	ret, err = m.Outputs.Pack(out...)
	if err != nil {
		return nil, err
	}
	logs := make([]ethtypes.Log, len(events))
	for i, event := range events {
		logs[i].Topics, logs[i].Data, err = perpsabi.PackEvent(event.Name, event.Args...)
		if err != nil {
			return nil, err
		}
	}
	for _, log := range logs {
		if err = pcommon.EmitEVMLog(evm, common.HexToAddress(PerpsAddress), log.Topics, log.Data); err != nil {
			return nil, err
		}
	}
	write()
	return ret, nil
}

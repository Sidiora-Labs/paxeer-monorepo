package perps

import (
	"bytes"
	"encoding/binary"
	"errors"
	"math"
	"math/big"

	"github.com/Sidiora-Labs/Paxeer-X-Network/modules/perps/keeper"
	"github.com/Sidiora-Labs/Paxeer-X-Network/modules/perps/types"
	pcommon "github.com/Sidiora-Labs/Paxeer-X-Network/precompiles/common"
	perpsabi "github.com/Sidiora-Labs/Paxeer-X-Network/precompiles/perps/abi"
	"github.com/Sidiora-Labs/Paxeer-X-Network/precompiles/utils"
	sdk "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/types"
	"github.com/ethereum/go-ethereum/accounts/abi"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/core/tracing"
	"github.com/ethereum/go-ethereum/core/vm"
	"github.com/ethereum/go-ethereum/crypto"
)

type V2 struct {
	*pcommon.Precompile
	lease  *pcommon.Precompile
	legacy *pcommon.Precompile
}

type pullExecutor struct {
	PrecompileExecutor
	summary abi.Event
}

func NewV2(keepers utils.Keepers, legacy *pcommon.Precompile) (*V2, error) {
	parsed, err := perpsabi.V2()
	if err != nil {
		return nil, err
	}
	e := &pullExecutor{summary: parsed.Events["OrdersPulled"]}
	e.address = legacy.Address()
	if k, ok := keepers.(PerpsKeepers); ok {
		e.keeper = k.PerpsK()
	}
	leases, err := perpsabi.LeaseABI()
	if err != nil {
		return nil, err
	}
	return &V2{Precompile: pcommon.NewPrecompile(parsed, e, e.address, PrecompileName), lease: pcommon.NewPrecompile(leases, leaseExecutor{e.keeper}, e.address, PrecompileName).WithGasTable(leaseGas), legacy: legacy}, nil
}

// Inspect the bounded static head and the exact tail before ABI unpacking.
// A recognized but malformed method never reaches Prepare.
func (p *V2) inspect(input []byte) (known, valid bool, gas uint64) {
	if len(input) < 4 {
		return
	}
	id, b := input[:4], input[4:]
	head := 5
	switch {
	case bytes.Equal(id, p.Methods["getOrderWatermark"].ID):
		return true, len(b) == 0, 1000
	case bytes.Equal(id, p.Methods["cancelOrdersPage"].ID):
		head++
	case bytes.Equal(id, p.Methods["cancelAllOrders"].ID):
	default:
		return
	}
	known = true
	gas = math.MaxUint64
	if uint64(len(b)) <= (math.MaxUint64-22000)/30 {
		gas = 22000 + 30*uint64(len(b))
	}
	if len(b) < 32*(head+1) || len(b) > 32*(head+1+keeper.MaxPullMarkets) || len(b)%32 != 0 {
		return
	}
	word := func(i int) []byte { return b[i*32 : (i+1)*32] }
	// Every bounded scalar fits two bytes.
	small := func(i int) int {
		w := word(i)
		if !bytes.Equal(w[:30], zeroWord[:30]) {
			return -1
		}
		return int(binary.BigEndian.Uint16(w[30:]))
	}
	n, limit := small(head), small(head-1)
	sides, scope := small(1), small(2)
	if small(0) != 32*head || n != len(b)/32-head-1 || sides < 1 || sides > 3 ||
		scope < 0 || scope > 2 || limit < 1 || limit > keeper.MaxPullScan {
		return
	}
	if head == 6 && (bytes.Equal(word(3), zeroWord[:]) || bytes.Compare(word(4), word(3)) > 0) {
		return
	}
	for i := head + 1; i < len(b)/32; i++ {
		if !bytes.Equal(word(i)[:24], zeroWord[:24]) || (i > head+1 && bytes.Compare(word(i-1), word(i)) >= 0) {
			return
		}
	}
	return true, true, 32000 + 30*uint64(len(b)) + 25000*uint64(limit)
}

var zeroWord [32]byte

func (p *V2) RequiredGas(input []byte) uint64 {
	if known, _, gas := p.inspect(input); known {
		return gas
	}
	if known, valid := p.shape(input); known {
		if valid {
			return p.lease.RequiredGas(input)
		}
		n := uint64(len(input) - 4)
		if n > (math.MaxUint64-22000)/30 {
			return math.MaxUint64
		}
		return 22000 + 30*n
	}
	return p.legacy.RequiredGas(input)
}

func (p *V2) Run(evm *vm.EVM, caller, contract common.Address, input []byte, value *big.Int, readOnly, delegate bool, hooks *tracing.Hooks) ([]byte, error) {
	known, valid, _ := p.inspect(input)
	if !known {
		known, valid = p.shape(input)
		if valid {
			return p.lease.Run(evm, caller, contract, input, value, readOnly, delegate, hooks)
		}
	}
	if !known {
		return p.legacy.Run(evm, caller, contract, input, value, readOnly, delegate, hooks)
	}
	if !valid {
		return revertOf(types.ErrInvalidParams), vm.ErrExecutionReverted
	}
	return p.Precompile.Run(evm, caller, contract, input, value, readOnly, delegate, hooks)
}

// Both writes are pause exits, including when the account has no free IM.
func (p pullExecutor) Execute(ctx sdk.Context, m *abi.Method, caller, _ common.Address, args []any, value *big.Int, readOnly bool, evm *vm.EVM, _ *tracing.Hooks) (ret []byte, err error) {
	defer func() {
		if recover() != nil {
			err = types.ErrInvalidParams
		}
		if errors.Is(err, keeper.ErrBatchLimit) {
			ret = crypto.Keccak256([]byte("PerpsBatchLimit()"))[:4]
		} else if err != nil {
			ret = revertOf(err)
		}
	}()
	if ctx.EVMPrecompileCalledFromDelegateCall() {
		return nil, types.ErrDelegatecall
	}
	if readOnly && !m.IsConstant() {
		return nil, types.ErrStaticCall
	}
	if err = pcommon.ValidateNonPayable(value); err != nil {
		return nil, err
	}
	if p.keeper == nil {
		return nil, ErrKeeperMissing
	}
	if m.Name == "getOrderWatermark" {
		high, err := p.keeper.OrderWatermark(ctx)
		if err != nil {
			return nil, err
		}
		return m.Outputs.Pack(high.ToBig())
	}
	r := keeper.PullRequest{
		Sides: args[1].(uint8), Scope: args[2].(uint8),
		Page: m.Name == "cancelOrdersPage", MaxScan: args[len(args)-1].(uint16),
	}
	for _, id := range args[0].([]*big.Int) {
		r.Markets = append(r.Markets, id.Uint64())
	}
	r.Through.SetFromBig(args[3].(*big.Int))
	if r.Page {
		r.After.SetFromBig(args[4].(*big.Int))
	}
	filter, err := m.Inputs[:3].Pack(args[:3]...)
	if err != nil {
		return nil, err
	}
	_, err = p.keeper.PullOrders(ctx, caller, r, func(result keeper.PullResult) error {
		removed := uint16(len(result.Events))
		var packErr error
		if r.Page {
			ret, packErr = m.Outputs.Pack(result.Last.ToBig(), removed, result.More)
		} else {
			ret, packErr = m.Outputs.Pack(result.Cutoff.ToBig(), removed)
		}
		if packErr != nil {
			return packErr
		}
		data, packErr := p.summary.Inputs.NonIndexed().Pack(crypto.Keccak256Hash(filter), result.Last.ToBig(), removed, result.More)
		if packErr != nil {
			return packErr
		}
		topics := make([][]common.Hash, len(result.Events))
		payload := make([][]byte, len(result.Events))
		for i, record := range result.Events {
			topics[i], payload[i], packErr = perpsabi.PackEvent(record.Name, record.Args...)
			if packErr != nil {
				return packErr
			}
		}
		for i := range topics {
			if emitErr := pcommon.EmitEVMLog(evm, p.address, topics[i], payload[i]); emitErr != nil {
				return emitErr
			}
		}
		return pcommon.EmitEVMLog(evm, p.address, []common.Hash{p.summary.ID, common.BytesToHash(caller.Bytes()), result.Cutoff.Bytes32()}, data)
	})
	return ret, err
}

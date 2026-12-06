// SPDX-License-Identifier: BUSL-1.1
package pmmmath

import (
	"bytes"
	"encoding/json"
	"errors"
	"math"
	"math/big"
	"strings"

	pmmabi "github.com/Sidiora-Labs/Paxeer-X-Network/precompiles/pmmmath/abi"
	"github.com/ethereum/go-ethereum/accounts/abi"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/core/tracing"
	"github.com/ethereum/go-ethereum/core/vm"
)

const (
	PmmMathAddress        = "0x000000000000000000000000000000000000101f"
	PrecompileName        = "pmmmath"
	BaseGas        uint64 = 2000
	GasPerByte     uint64 = 16
)

// Precompile owns only ABI metadata. It never reads the EVM or a keeper.
type Precompile struct {
	abi.ABI
	swapInput  abi.Arguments
	swapResult abi.Arguments
}

var _ vm.PrecompiledContract = (*Precompile)(nil)

func NewPrecompile() (*Precompile, error) {
	a, err := abi.JSON(strings.NewReader(pmmabi.JSON))
	if err != nil {
		return nil, err
	}
	p := &Precompile{ABI: a}
	if err = json.Unmarshal([]byte(pmmabi.SwapInputJSON), &p.swapInput); err != nil {
		return nil, err
	}
	if err = json.Unmarshal([]byte(pmmabi.SwapResultJSON), &p.swapResult); err != nil {
		return nil, err
	}
	return p, nil
}

func (p Precompile) GetABI() abi.ABI       { return p.ABI }
func (Precompile) Address() common.Address { return common.HexToAddress(PmmMathAddress) }
func (Precompile) GetName() string         { return PrecompileName }

// RequiredGas charges the complete calldata, including the selector, even on refusals.
func (Precompile) RequiredGas(input []byte) uint64 {
	if uint64(len(input)) > (math.MaxUint64-BaseGas)/GasPerByte {
		return math.MaxUint64
	}
	return BaseGas + GasPerByte*uint64(len(input))
}

func refusal(name string) ([]byte, error) {
	t, _ := abi.NewType("string", "", nil)
	data, _ := (abi.Arguments{{Type: t}}).Pack("LXP_PMMMATH_" + name)
	return append([]byte{0x08, 0xc3, 0x79, 0xa0}, data...), vm.ErrExecutionReverted
}

func canonicalUnpack(args abi.Arguments, data []byte) ([]interface{}, error) {
	v, err := args.Unpack(data)
	if err != nil {
		return nil, err
	}
	encoded, err := args.Pack(v...)
	if err != nil || !bytes.Equal(encoded, data) {
		return nil, errors.New("noncanonical ABI")
	}
	return v, nil
}

func (p Precompile) Run(_ *vm.EVM, _ common.Address, _ common.Address, input []byte,
	value *big.Int, _ bool, delegate bool, _ *tracing.Hooks) (ret []byte, err error) {
	defer func() {
		if failure := recover(); failure != nil {
			if e, ok := failure.(curveError); ok {
				ret, err = refusal(string(e))
				return
			}
			// ABI type assertions cannot escape the EVM call boundary.
			ret, err = refusal("INVALID_INPUT")
		}
	}()
	if delegate {
		return refusal("DELEGATECALL")
	}
	if value != nil && value.Sign() != 0 {
		return refusal("NON_PAYABLE")
	}
	if len(input) < 4 {
		return refusal("INVALID_INPUT")
	}
	method, err := p.MethodById(input[:4])
	if err != nil {
		return refusal("UNKNOWN_METHOD")
	}
	args, err := canonicalUnpack(method.Inputs, input[4:])
	if err != nil {
		return refusal("INVALID_INPUT")
	}
	var result []interface{}
	switch method.Name {
	case "integrate":
		v0, v1, v2 := args[0].(*big.Int), args[1].(*big.Int), args[2].(*big.Int)
		pi, k := args[3].(*big.Int), args[4].(*big.Int)
		result = []interface{}{integrate(v0, v1, v2, pi, k, false), integrate(v0, v1, v2, pi, k, true)}
	case "solveTrade":
		result = []interface{}{solveTrade(args[0].(*big.Int), args[1].(*big.Int), args[2].(*big.Int), args[3].(*big.Int), args[4].(*big.Int))}
	case "solveTarget":
		result = []interface{}{solveTarget(args[0].(*big.Int), args[1].(*big.Int), args[2].(*big.Int), args[3].(*big.Int))}
	case "quoteSwap":
		decoded, e := canonicalUnpack(p.swapInput, args[0].([]byte))
		if e != nil {
			return refusal("INVALID_INPUT")
		}
		in := *abi.ConvertType(decoded[0], new(SwapInput)).(*SwapInput)
		out := quoteSwap(in)
		encoded, err := p.swapResult.Pack(out)
		if err != nil {
			return refusal("INVALID_INPUT")
		}
		result = []interface{}{encoded}
	default:
		return refusal("UNKNOWN_METHOD")
	}
	ret, err = method.Outputs.Pack(result...)
	if err != nil {
		return refusal("INVALID_INPUT")
	}
	return ret, nil
}

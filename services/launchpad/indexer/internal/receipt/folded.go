package receipt

import (
	"context"
	"encoding/binary"
	"encoding/json"
	"math/big"
	"sync"

	"github.com/ethereum/go-ethereum"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/core/vm"
	"github.com/ethereum/go-ethereum/crypto"
)

// The init code returns a fixed array of words. No account is deployed.
// Only the protocol's caller-independent getters belong here. A failed
// STATICCALL or a non-word return aborts the entire optimization.
type foldedReads struct {
	words     map[string]int
	codes     map[common.Address]int
	program   []byte
	size      int
	result    func() []byte
	token     common.Address
	tokenCode func() ([]byte, error)
}

func (f *foldedReads) op(ops ...vm.OpCode) {
	for _, op := range ops {
		f.program = append(f.program, byte(op))
	}
}

func (f *foldedReads) push(n int) {
	f.op(vm.PUSH2)
	f.program = binary.BigEndian.AppendUint16(f.program, uint16(n))
}

func (f *foldedReads) target(address common.Address) {
	f.op(vm.PUSH20)
	f.program = append(f.program, address[:]...)
}

func (f *foldedReads) code(address common.Address) {
	if address == (common.Address{}) {
		return
	}
	if _, ok := f.codes[address]; ok {
		return
	}
	f.codes[address] = f.size
	f.target(address)
	f.op(vm.DUP1, vm.EXTCODESIZE)
	f.push(f.size)
	f.op(vm.MSTORE, vm.EXTCODEHASH)
	f.push(f.size + 32)
	f.op(vm.MSTORE)
	f.size += 64
}

func getterData(signature string, args ...common.Address) []byte {
	data := crypto.Keccak256([]byte(signature))[:4]
	for _, arg := range args {
		data = append(data, common.LeftPadBytes(arg.Bytes(), 32)...)
	}
	return data
}

func (f *foldedReads) getter(address common.Address, signature string, args ...common.Address) {
	data := getterData(signature, args...)
	f.words[string(address[:])+string(data)] = f.size
	// Input occupies bytes 28..63, output starts at 64.
	f.op(vm.PUSH4)
	f.program = append(f.program, data[:4]...)
	f.op(vm.PUSH1, 0, vm.MSTORE)
	if len(args) != 0 {
		f.target(args[0])
		f.op(vm.PUSH1, 32, vm.MSTORE)
	}
	f.op(vm.PUSH1, 32)
	f.push(f.size)
	f.op(vm.PUSH1, vm.OpCode(len(data)), vm.PUSH1, 28)
	f.target(address)
	f.op(vm.PUSH3, 2, 0x49, 0xf0, vm.STATICCALL) // 150000 gas
	f.op(vm.RETURNDATASIZE, vm.PUSH1, 32, vm.EQ, vm.AND)
	f.push(len(f.program) + 5)
	f.op(vm.JUMPI, vm.INVALID, vm.JUMPDEST)
	f.size += 32
}

func (p *liveReads) fold(block common.Hash, candidate RPCCodeEpoch, parent bool) *foldedReads {
	token := candidate.Deployment.Address
	a := p.authority
	roles := a.options.Manifest.Roles
	addr := func(role string) common.Address { return common.HexToAddress(roles[role].Address) }
	f := &foldedReads{codes: map[common.Address]int{}, words: map[string]int{}, size: 64}
	f.code(p.pool)
	f.code(token)
	if p.creation && len(a.immutableRanges(candidate)) != 0 {
		// Immutable template masks need the actual bytes, not EXTCODEHASH.
		f.token = token
		f.tokenCode = sync.OnceValues(func() ([]byte, error) { return a.codeAt(p.ctx, token, block) })
		p.wg.Go(func() { f.tokenCode() })
	}
	for _, role := range []string{valueUSDL, valueEventEmitter, "ProtocolConfig", "PoolRegistry", "PoolBeacon", valueRouter, "FeeAccumulator"} {
		f.code(addr(role))
		f.code(common.HexToAddress(roles[role].ImplementationAddress))
	}
	if p.creation {
		for _, role := range []string{valueSidioraFactory, "SidioraNFT"} {
			f.code(addr(role))
			f.code(common.HexToAddress(roles[role].ImplementationAddress))
		}
		f.getter(token, "deploymentFactory()")
		f.getter(token, "decimals()")
		f.getter(addr(valueUSDL), "decimals()")
	}
	for _, sig := range []string{"tokenAddress()", "usdlAddress()", "eventEmitter()", "protocolConfig()"} {
		f.getter(p.pool, sig)
	}
	f.getter(addr("PoolRegistry"), "isRegisteredPool(address)", p.pool)
	f.getter(addr("PoolRegistry"), "getPoolByToken(address)", token)
	if addr("PoolBeacon") != (common.Address{}) {
		f.getter(addr("PoolBeacon"), "implementation()")
	}
	if parent {
		f.getter(p.pool, "opticalAddress()")
		for _, sig := range feeSignatures {
			f.getter(addr("ProtocolConfig"), sig)
		}
	}
	f.push(f.size - 64)
	f.op(vm.PUSH1, 64, vm.RETURN)
	f.result = sync.OnceValue(func() []byte {
		read, release, err := a.scalarRead(p.ctx)
		if err != nil {
			return nil
		}
		defer release()
		out, err := a.client.CallContractAtHash(read, ethereum.CallMsg{Data: f.program, Gas: 3000000}, block)
		if err != nil || len(out) != f.size-64 {
			return nil
		}
		return append(make([]byte, 64), out...)
	})
	p.wg.Go(func() { f.result() })
	return f
}

func (a *RPCQualification) folded(ctx context.Context, block common.Hash) *foldedReads {
	p := livePlan(ctx)
	if p == nil || p.authority.reads != a.reads {
		return nil
	}
	if block == p.hint.Block {
		return p.currentReads
	}
	if block == p.hint.Parent {
		return p.parentReads
	}
	return nil
}

// A template hash masks compiler-declared immutable spans. Cache the
// transformation, never the presence of code: every block must independently
// return the same unmasked hash and length for the same mask.
type maskedRuntime struct {
	hash common.Hash
	size int
	mask string
}

func (a *RPCQualification) codeIdentity(ctx context.Context, address common.Address, block common.Hash, epoch *RPCCodeEpoch) (int, common.Hash, error) {
	var mask string
	if epoch != nil {
		if spans := a.immutableRanges(*epoch); len(spans) > 0 {
			encoded, _ := json.Marshal(spans)
			mask = string(encoded)
		}
	}
	if f := a.folded(ctx, block); f != nil {
		if i, ok := f.codes[address]; ok {
			if out := f.result(); out != nil {
				n := new(big.Int).SetBytes(out[i : i+32])
				if !n.IsInt64() || n.Int64() > 128<<10 {
					return 128<<10 + 1, common.Hash{}, nil
				}
				size, raw := int(n.Int64()), common.BytesToHash(out[i+32:i+64])
				if mask == "" || size == 0 {
					return size, raw, nil
				}
				a.reads.mu.Lock()
				masked, ok := a.reads.masked[maskedRuntime{raw, size, mask}]
				a.reads.mu.Unlock()
				if ok {
					return size, masked, nil
				}
			}
		}
	}
	var code []byte
	var err error
	if f := a.folded(ctx, block); f != nil && f.tokenCode != nil && f.token == address {
		code, err = f.tokenCode()
	} else {
		code, err = a.codeAt(ctx, address, block)
	}
	if err != nil || len(code) == 0 || len(code) > 128<<10 {
		return len(code), common.Hash{}, err
	}
	raw := crypto.Keccak256Hash(code)
	if mask == "" {
		return len(code), raw, nil
	}
	masked := a.runtimeHash(*epoch, code)
	a.reads.mu.Lock()
	if a.reads.masked == nil || len(a.reads.masked) >= pinnedCacheEntries {
		a.reads.masked = make(map[maskedRuntime]common.Hash)
	}
	a.reads.masked[maskedRuntime{raw, len(code), mask}] = masked
	a.reads.mu.Unlock()
	return len(code), masked, nil
}

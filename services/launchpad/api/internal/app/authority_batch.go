package app

import (
	"context"
	"encoding/json"
	"errors"
	"math/big"

	"github.com/Sidiora-Technologies/KindleLaunch/shared/config/capabilities"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/config/deployment"
	"github.com/ethereum/go-ethereum"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/common/hexutil"
	"github.com/ethereum/go-ethereum/core/types"
	"github.com/ethereum/go-ethereum/crypto"
	"github.com/ethereum/go-ethereum/rpc"
)

// Only deployment verification uses a batch. Preflight simulation and receipts
// still go through the original pinned reader.
type authorityReader struct {
	*capabilities.PinnedRPCReader
	batch func(context.Context, []rpc.BatchElem) error
}

type authorityRead struct {
	method  string
	address common.Address
	input   string
}

type authorityBlock struct {
	deployment.Reader
	block  common.Hash
	chain  hexutil.Big
	header json.RawMessage
	words  map[authorityRead]*hexutil.Bytes
}

// Prefetch the reviewed addresses, including expected implementations, in one
// hash-pinned round trip. Attest remains the sole verifier and only interprets
// getters after checking identities. Unexpected addresses miss this lookup.
func (r *authorityReader) PrepareAttestation(ctx context.Context, m deployment.Manifest, block common.Hash) (deployment.Reader, error) {
	b := &authorityBlock{Reader: r, block: block, words: make(map[authorityRead]*hexutil.Bytes)}
	calls := []rpc.BatchElem{{Method: "eth_chainId", Result: &b.chain}, {Method: "eth_getBlockByHash", Args: []any{block, false}, Result: &b.header}}
	pin := rpc.BlockNumberOrHashWithHash(block, true)
	add := func(method string, addr common.Address, input string, args ...any) {
		k := authorityRead{method, addr, input}
		if b.words[k] != nil {
			return
		}
		word := new(hexutil.Bytes)
		b.words[k] = word
		calls = append(calls, rpc.BatchElem{Method: method, Args: append(args, pin), Result: word})
	}
	getter := func(addr common.Address, sig string) {
		data := hexutil.Bytes(crypto.Keccak256([]byte(sig))[:4])
		add("eth_call", addr, string(data), map[string]any{"to": addr, "input": data})
	}
	for name, role := range m.Roles {
		addr := common.HexToAddress(role.Address)
		if role.Kind != "precompile" {
			add("eth_getCode", addr, "", addr)
		}
		if role.ImplementationAddress != "" {
			impl := common.HexToAddress(role.ImplementationAddress)
			add("eth_getCode", impl, "", impl)
		}
		switch role.Kind {
		case "erc1967", "beacon_proxy":
			slot := deployment.ImplementationSlot
			if role.Kind == "beacon_proxy" {
				slot = deployment.BeaconSlot
			}
			add("eth_getStorageAt", addr, slot.Hex(), addr, slot)
		case "beacon":
			getter(addr, "implementation()")
		}
		switch name {
		case "PoolBeacon":
			getter(addr, "owner()")
			getter(addr, "pendingOwner()")
		case "USDL":
			getter(addr, "decimals()")
		case "ProtocolConfig":
			for _, sig := range []string{"minFeeBps()", "maxFeeBps()", "baseFeeBps()", "protocolFeeBps()", "virtualUsdlDefault()", "virtualTokenDefault()", "feeDecayRate()", "volatilityWeight()", "concentrationWeight()", "creationFee()", "usdlAddress()"} {
				getter(addr, sig)
			}
		}
	}
	if len(calls) > 100 {
		return nil, errors.New("authority batch exceeds bound")
	}
	if err := r.batch(ctx, calls); err != nil {
		return nil, err
	}
	for _, call := range calls {
		if call.Error != nil {
			return nil, errors.New("authority batch read failed")
		}
	}
	return b, nil
}
func (b *authorityBlock) ChainID(context.Context) (*big.Int, error) { return b.chain.ToInt(), nil }
func (b *authorityBlock) HeaderByReportedHash(_ context.Context, h common.Hash) (*types.Header, error) {
	var reported struct{ Hash common.Hash }
	var header types.Header
	if h != b.block || json.Unmarshal(b.header, &reported) != nil || reported.Hash != h || json.Unmarshal(b.header, &header) != nil || header.Number == nil {
		return nil, errors.New("authority block mismatch")
	}
	return &header, nil
}
func (b *authorityBlock) read(method string, addr common.Address, input string, h common.Hash) ([]byte, error) {
	v := b.words[authorityRead{method, addr, input}]
	if h != b.block || v == nil {
		return nil, errors.New("unplanned authority read")
	}
	return *v, nil
}
func (b *authorityBlock) CodeAtHash(_ context.Context, addr common.Address, h common.Hash) ([]byte, error) {
	return b.read("eth_getCode", addr, "", h)
}
func (b *authorityBlock) StorageAtHash(_ context.Context, addr common.Address, slot, h common.Hash) ([]byte, error) {
	return b.read("eth_getStorageAt", addr, slot.Hex(), h)
}
func (b *authorityBlock) CallContractAtHash(_ context.Context, msg ethereum.CallMsg, h common.Hash) ([]byte, error) {
	if msg.To == nil {
		return nil, errors.New("missing authority destination")
	}
	return b.read("eth_call", *msg.To, string(msg.Data), h)
}

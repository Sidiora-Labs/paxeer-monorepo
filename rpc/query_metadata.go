package evmrpc

import (
	"maps"
	"sync"

	tmproto "github.com/Sidiora-Labs/Paxeer-X-Network/consensus/proto/tendermint/types"
	sdk "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/types"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/core/vm"
)

// QueryMetadata belongs to one app. Only committed RPC contexts opt in.
// A small ring bounds retention even when clients scan arbitrary heights.
type QueryMetadata struct {
	mu      sync.Mutex
	entries [32]*heightMetadata
}

type heightMetadata struct {
	height      int64
	paramsMu    sync.Mutex
	params      *tmproto.ConsensusParams
	contractsMu sync.Mutex
	contracts   map[common.Address]vm.PrecompiledContract
}

type metadataKey struct{}

func (m *QueryMetadata) WithParams(ctx sdk.Context, load func(sdk.Context) *tmproto.ConsensusParams) sdk.Context {
	h := ctx.BlockHeight()
	if h <= 0 {
		return ctx.WithConsensusParams(load(ctx))
	}
	m.mu.Lock()
	slot := &m.entries[h%int64(len(m.entries))]
	if *slot == nil || (*slot).height != h {
		*slot = &heightMetadata{height: h}
	}
	entry := *slot
	m.mu.Unlock()
	entry.paramsMu.Lock()
	defer entry.paramsMu.Unlock()
	if entry.params == nil {
		entry.params = load(ctx)
	}
	// ConsensusParams() clones on access. Never retain a context or store.
	return ctx.WithConsensusParams(entry.params).WithValue(metadataKey{}, entry)
}

func (b *Backend) queryContracts(ctx sdk.Context) map[common.Address]vm.PrecompiledContract {
	entry, _ := ctx.Value(metadataKey{}).(*heightMetadata)
	if entry == nil || entry.height != ctx.BlockHeight() || !ctx.IsTracing() {
		return b.keeper.CustomPrecompiles(ctx)
	}
	entry.contractsMu.Lock()
	defer entry.contractsMu.Unlock()
	if entry.contracts == nil {
		entry.contracts = b.keeper.CustomPrecompiles(ctx)
	}
	return maps.Clone(entry.contracts)
}

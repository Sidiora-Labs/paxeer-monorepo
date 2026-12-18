package evmrpc

import (
	"bytes"
	"maps"
	"sync"

	tmproto "github.com/Sidiora-Labs/Paxeer-X-Network/consensus/proto/tendermint/types"
	sdk "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/types"
	upgrade "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/x/upgrade/types"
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
		entry.contracts = b.keeper.CustomPrecompiles(ctx.WithMultiStore(&planStores{MultiStore: ctx.MultiStore()}))
	}
	return maps.Clone(entry.contracts)
}

// planStores lives only for one synchronous CustomPrecompiles lookup at a
// committed height. Leave gas accounting, module versions and all other
// stores on their normal paths. Never attach this view to the EVM state.
type planStores struct {
	sdk.MultiStore
	plans *completedPlans
}

func (s *planStores) GetKVStore(key sdk.StoreKey) sdk.KVStore {
	if key.Name() != upgrade.StoreKey {
		return s.MultiStore.GetKVStore(key)
	}
	if s.plans == nil {
		s.plans = &completedPlans{KVStore: s.MultiStore.GetKVStore(key)}
	}
	return s.plans
}

type completedPlans struct {
	sdk.KVStore
	values map[string][]byte
}

// Each contract tests many of the same upgrade names, including absent
// plans. Read the completed-plan prefix once from this exact historical view.
func (s *completedPlans) Get(key []byte) []byte {
	if len(key) < 2 || key[0] != upgrade.DoneByte {
		return s.KVStore.Get(key)
	}
	if s.values == nil {
		it := sdk.KVStorePrefixIterator(s.KVStore, []byte{upgrade.DoneByte})
		defer it.Close()
		s.values = make(map[string][]byte)
		for ; it.Valid(); it.Next() {
			s.values[string(it.Key())] = bytes.Clone(it.Value())
		}
		if err := it.Error(); err != nil {
			panic(err)
		}
	}
	return bytes.Clone(s.values[string(key)])
}

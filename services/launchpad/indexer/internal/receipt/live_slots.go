package receipt

import (
	"context"

	"github.com/Sidiora-Technologies/KindleLaunch/shared/config/deployment"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/core/types"
	"github.com/ethereum/go-ethereum/crypto"
)

// Only ERC-1967 slot bindings are carried. Runtime hashes, beacon getters,
// registry bindings and policy are still checked at each requested hash.
type slotKey struct {
	address common.Address
	slot    common.Hash
}

type slotEvidence struct {
	hash   common.Hash
	height uint64
	header *types.Header
	slots  map[slotKey]common.Hash
}

const slotRefreshBlocks = 4096

var slotTopics = []common.Hash{
	crypto.Keccak256Hash([]byte("Upgraded(address)")),
	crypto.Keccak256Hash([]byte("BeaconUpgraded(address)")),
	crypto.Keccak256Hash([]byte("AdminChanged(address,address)")),
	crypto.Keccak256Hash([]byte("OwnershipTransferred(address,address)")),
}

func slotBarrier(pin pinnedHeight, previous map[slotKey]common.Hash) bool {
	if pin.header.Number.Uint64()%slotRefreshBlocks == 0 {
		return true
	}
	for _, topic := range slotTopics {
		if !types.BloomLookup(pin.header.Bloom, topic) {
			continue
		}
		// A new pool emits BeaconUpgraded at initialization. Only its
		// own beacon slot is affected, and it has no previous proof.
		if topic == slotTopics[1] && !pin.skipped {
			for _, r := range pin.receipts {
				for _, l := range r.Logs {
					if len(l.Topics) > 0 && l.Topics[0] == topic {
						if _, ok := previous[slotKey{l.Address, deployment.BeaconSlot}]; ok {
							return true
						}
					}
				}
			}
			continue
		}
		return true
	}
	return false
}

// Advance only on the ordered authority path. A gap, a different parent
// or even a bloom false positive discards the old bindings.
func (r *rpcReadState) advanceSlots(pin pinnedHeight, p *liveReads) bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	h := pin.header
	n := h.Number.Uint64()
	if r.tip.hash == pin.block.Hash && r.tip.height == n {
		return false
	}
	if r.tip.header != nil {
		p.headers.Store(r.tip.hash, r.tip.header)
	}
	r.parent = r.tip
	r.tip = slotEvidence{hash: pin.block.Hash, height: n, header: h, slots: map[slotKey]common.Hash{}}
	if r.parent.height+1 != n || r.parent.hash != h.ParentHash || slotBarrier(pin, r.parent.slots) {
		return true
	}
	for k, v := range r.parent.slots {
		r.tip.slots[k] = v
	}
	return false
}

// Warm only the fixed manifest proxies. A failed prefetch is a miss;
// qualification still requires a full successful read at the requested hash.
func (a *RPCQualification) warmSlots(ctx context.Context, hash common.Hash) {
	var checks []func() error
	for _, role := range []string{valueRouter, valueEventEmitter, "ProtocolConfig", "PoolRegistry", "FeeAccumulator", valueSidioraFactory, "SidioraNFT"} {
		id := a.options.Manifest.Roles[role]
		if id.Kind != valueErc1967 {
			continue
		}
		checks = append(checks, func() error {
			_, err := a.liveSlot(ctx, common.HexToAddress(id.Address), deployment.ImplementationSlot, hash, common.HexToAddress(id.ImplementationAddress))
			return err
		})
	}
	_ = parallelReads(checks...)
}

func (r *rpcReadState) slots(block common.Hash) map[slotKey]common.Hash {
	if block == r.tip.hash {
		return r.tip.slots
	}
	if block == r.parent.hash {
		return r.parent.slots
	}
	return nil
}

func (a *RPCQualification) liveSlot(ctx context.Context, address common.Address, slot, block common.Hash, want common.Address) ([]byte, error) {
	r := a.reads
	if livePlan(ctx) == nil || r == nil {
		return a.storageAt(ctx, address, slot, block)
	}
	key := slotKey{address, slot}
	r.mu.Lock()
	v, ok := r.slots(block)[key]
	r.mu.Unlock()
	if ok {
		return v[:], nil
	}
	var raw []byte
	var err error
	if p := livePlan(ctx); p.newBeacon != nil && p.hint.Block == block && p.pool == address && slot == deployment.BeaconSlot {
		raw, err = p.newBeacon()
	} else {
		raw, err = a.storageAt(ctx, address, slot, block)
	}
	if err == nil && len(raw) == 32 && common.BytesToHash(raw) == common.BytesToHash(want[:]) {
		r.mu.Lock()
		if entries := r.slots(block); entries != nil && len(entries) < pinnedCacheEntries {
			entries[key] = common.BytesToHash(raw)
		}
		r.mu.Unlock()
	}
	return raw, err
}

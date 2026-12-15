package receipt

import (
	"context"
	"sync"

	"github.com/Sidiora-Technologies/KindleLaunch/core/indexer/internal/decode"
	"github.com/ethereum/go-ethereum/common"
)

// StateOpener overlaps cold state access with live range discovery. It stores
// no RPC answers. A missed or failed hint only costs latency.
type StateOpener struct {
	authority *RPCQualification
	mu        sync.Mutex
	recent    map[common.Hash]struct{}
	slots     chan struct{}
	read      func(context.Context, common.Hash)
}

func (a *RPCQualification) NewStateOpener() *StateOpener {
	return &StateOpener{authority: a, slots: make(chan struct{}, 8), read: func(ctx context.Context, hash common.Hash) {
		// The empty account has no code to transfer or execute. codeAt uses
		// the normal scalar admission limit and deadline.
		_, _ = a.codeAt(ctx, common.Address{}, hash)
	}}
}

type earlyFolds struct {
	block, parent     common.Hash
	pool, token       common.Address
	current, previous *foldedReads
}

// OpenHead uses the two actual simulations when the authority already
// knows the market. A recovering authority has to discover it first.
func (o *StateOpener) OpenHead(ctx context.Context, h SwapHint) {
	if o == nil || h.Block == (common.Hash{}) || ctx.Err() != nil {
		return
	}
	a := o.authority.current()
	if a.routerSwap(&h.To, h.Data) {
		p := &liveReads{ctx: ctx, authority: a, atHead: true}
		p.startSwap(h, true)
		if p.currentReads != nil {
			return
		}
	}
	o.Open(ctx, h.Block, h.Parent)
}

func (o *StateOpener) Open(ctx context.Context, block, parent common.Hash) {
	if o == nil || ctx.Err() != nil {
		return
	}
	o.mu.Lock()
	defer o.mu.Unlock()
	for _, hash := range []common.Hash{block, parent} {
		if hash == (common.Hash{}) {
			continue
		}
		if _, seen := o.recent[hash]; seen {
			continue
		}
		select {
		case o.slots <- struct{}{}:
		default:
			return
		}
		if o.recent == nil || len(o.recent) >= 128 {
			o.recent = make(map[common.Hash]struct{})
		}
		o.recent[hash] = struct{}{}
		go func() {
			defer func() { <-o.slots }()
			o.read(ctx, hash)
		}()
	}
}

type openStateKey struct{}

// WithStateOpener scopes hints for occupied blocks inside a live range.
// pinRange cancels its own child context as soon as receipts arrive.
func WithStateOpener(ctx context.Context, o *StateOpener) context.Context {
	if o == nil {
		return ctx
	}
	return context.WithValue(ctx, openStateKey{}, func(hash, parent common.Hash) { o.Open(ctx, hash, parent) })
}

// PrepareMarketReads lets a fresh authority start the two simulations while
// Rehydrate independently proves the durable market. The results are used
// only if the proven epochs select exactly the same addresses and hashes.
func (a *RPCQualification) PrepareMarketReads(ctx context.Context, h SwapHint, markets []DiscoveredMarket) {
	if !a.routerSwap(&h.To, h.Data) || h.Block == (common.Hash{}) || h.Parent == (common.Hash{}) {
		return
	}
	pool, err := rpcWordAddress(h.Data[4:36])
	if err != nil {
		return
	}
	for _, market := range markets {
		if market.Pool != pool || market.Height < a.options.Manifest.ActivationHeight {
			continue
		}
		p := &liveReads{ctx: ctx, authority: a, pool: pool}
		candidate, err := a.discoveryEpoch(a.options, market.Token, valueSidioraERC20, decode.Order{Block: market.Height, Transaction: market.TransactionIndex})
		if err == nil {
			p.prepareFolds(h, candidate)
		}
		return
	}
}

func (p *liveReads) prepareFolds(h SwapHint, candidate RPCCodeEpoch) {
	p.currentReads = p.fold(h.Block, candidate, false)
	p.parentReads = p.fold(h.Parent, candidate, true)
	p.authority.reads.early.Store(&earlyFolds{h.Block, h.Parent, p.pool, candidate.Deployment.Address, p.currentReads, p.parentReads})
}

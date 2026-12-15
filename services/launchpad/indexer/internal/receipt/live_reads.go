package receipt

import (
	"bytes"
	"context"
	"math/big"
	"sync"
	"sync/atomic"

	"github.com/Sidiora-Technologies/KindleLaunch/core/indexer/internal/decode"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/config/deployment"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/core/types"
	"github.com/ethereum/go-ethereum/crypto"
	"github.com/ethereum/go-ethereum/rpc"
)

// SwapHint is a scheduling hint from the first transaction in a full head.
// It is never used to construct a bundle, select a fill or qualify a header.
type SwapHint struct {
	Height                     uint64
	Block, Parent, Transaction common.Hash
	To                         common.Address
	Data                       []byte
}

func (a *RPCQualification) routerSwap(to *common.Address, data []byte) bool {
	return to != nil && *to == common.HexToAddress(a.options.Manifest.Roles[valueRouter].Address) && len(data) == 132 &&
		(bytes.Equal(data[:4], crypto.Keccak256([]byte("buy(address,uint256,uint256,uint256)"))[:4]) || bytes.Equal(data[:4], crypto.Keccak256([]byte("sell(address,uint256,uint256,uint256)"))[:4]))
}

type liveReadKey struct{}
type currentMetadataKey struct{}
type pinnedReceiptRead struct {
	hash common.Hash
	read func() ([]*types.Receipt, error)
}
type liveReads struct {
	atHead                    bool
	authority                 *RPCQualification
	ctx                       context.Context
	once                      sync.Once
	wg                        sync.WaitGroup
	codes                     sync.Map
	headers                   sync.Map
	currentReads, parentReads *foldedReads
	creation                  bool
	newBeacon                 func() ([]byte, error)
	blockReceipts             atomic.Pointer[pinnedReceiptRead]
	verified                  sync.Map // transaction hash -> independently checked pinned receipt
	hint                      SwapHint
	pool                      common.Address
	metadata                  func() (StablePoolMetadata, error)
	policy                    func() (feeInputs, error)
	receipt                   func() (*types.Receipt, error)
}

func livePlan(ctx context.Context) *liveReads {
	p, _ := ctx.Value(liveReadKey{}).(*liveReads)
	return p
}

// WithLiveReads scopes speculation to one range, including cancellation and
// join. At most one router transaction can start additional work per range.
func (a *RPCQualification) WithLiveReads(ctx context.Context, hint SwapHint) (context.Context, func()) {
	read, cancel := context.WithCancel(ctx)
	// Replay and archive callers need the ordinary by-hash reads. Only
	// speculate across blocks when the source actually observed the tip.
	p := &liveReads{authority: a.current(), atHead: hint.Block != (common.Hash{})}
	p.ctx = context.WithValue(read, liveReadKey{}, p)
	if hint.Height != 0 && hint.Block != (common.Hash{}) && hint.Transaction != (common.Hash{}) && hint.To == common.HexToAddress(p.authority.options.Manifest.Roles[valueRouter].Address) && len(hint.Data) >= 4 && bytes.Equal(hint.Data[:4], crypto.Keccak256([]byte("createMarket(string,string,uint8,address)"))[:4]) {
		p.once.Do(func() { p.hint = hint; p.creation = true; p.startReceipts(hint) })
	} else {
		p.start(hint)
	}
	return p.ctx, func() { cancel(); p.wg.Wait() }
}

// Read the node's transaction view alongside the block's emitter checks.
// Keep only the existing pinned receipt after an exact match. Bundle still
// checks the transaction hash, index and block against the signed payload.
func (p *liveReads) verifyReceipt(ctx context.Context, r *types.Receipt) error {
	var actual *types.Receipt
	var err error
	if p.receipt != nil && p.hint.Transaction == r.TxHash {
		actual, err = p.receipt()
	} else {
		actual, err = p.authority.client.TransactionReceipt(ctx, r.TxHash)
	}
	if err != nil || !receiptEqual(actual, r) {
		return ErrQualification
	}
	p.verified.Store(r.TxHash, r)
	return nil
}

func (p *liveReads) start(h SwapHint) {
	p.startSwap(h, false)
}

func (p *liveReads) startSwap(h SwapHint, early bool) {
	a := p.authority
	if h.Height == 0 || h.Block == (common.Hash{}) || h.Parent == (common.Hash{}) || h.Transaction == (common.Hash{}) || !a.routerSwap(&h.To, h.Data) {
		return
	}
	pool, err := rpcWordAddress(h.Data[4:36])
	if err != nil {
		return
	}
	order := decode.Order{Block: h.Height, Transaction: ^uint(0), Log: ^uint(0)}
	e, err := a.epoch(pool, order)
	if err != nil || e.Deployment.Role != valueSidioraPool {
		return
	}
	p.once.Do(func() {
		p.hint, p.pool = h, pool
		// The creation position is only a scheduling hint. tokenAddress
		// still selects the actual token, epoch and registry lookup.
		for _, candidate := range a.options.Epochs {
			if p.atHead && candidate.Deployment.Role == valueSidioraERC20 && candidate.Deployment.From == e.Deployment.From && !a.manifestAddress(candidate.Deployment.Address) {
				token := candidate.Deployment.Address
				if early {
					p.prepareFolds(h, candidate)
					return
				}
				if f := a.reads.early.Swap(nil); f != nil && f.block == h.Block && f.parent == h.Parent && f.pool == pool && f.token == token {
					p.currentReads, p.parentReads = f.current, f.previous
				} else {
					p.currentReads = p.fold(h.Block, candidate, false)
					p.parentReads = p.fold(h.Parent, candidate, true)
				}
				p.startReceipts(h)
				return
			}
		}
		if early {
			return
		}
		read, cancel := context.WithTimeout(p.ctx, a.options.Timeout)
		currentDone := make(chan struct{})
		p.metadata = sync.OnceValues(func() (StablePoolMetadata, error) {
			defer close(currentDone)
			return a.checkedMetadata(read, pool, h.Block, h.Height)
		})
		p.policy = sync.OnceValues(func() (feeInputs, error) {
			return a.readPolicyInputs(context.WithValue(read, currentMetadataKey{}, currentDone), pool, h.Parent, h.Height-1)
		})
		p.receipt = sync.OnceValues(func() (*types.Receipt, error) { return a.client.TransactionReceipt(read, h.Transaction) })
		p.wg.Go(func() {
			defer cancel()
			_ = parallelReads(func() error { _, err := p.metadata(); return err }, func() error { _, err := p.policy(); return err }, func() error { _, err := p.receipt(); return err }, func() error {
				router, err := a.epoch(h.To, order)
				if err != nil {
					return err
				}
				_, err = a.validateCode(read, router, h.Block)
				return err
			})
		})
	})
}

// A hash from a hint only schedules reads. Independently require the
// hash-bound header to confirm the height used to select the code epochs.
func (a *RPCQualification) checkedMetadata(ctx context.Context, pool common.Address, hash common.Hash, height uint64) (StablePoolMetadata, error) {
	var meta StablePoolMetadata
	err := parallelReads(func() error {
		header, err := a.headerByHash(ctx, hash)
		if err != nil || header == nil || header.Number == nil || !header.Number.IsInt64() || header.Number.Sign() < 0 || header.Number.Uint64() != height {
			return ErrQualification
		}
		return nil
	}, func() error {
		var err error
		meta, err = a.metadataAt(ctx, pool, hash, height)
		return err
	})
	return meta, err
}

var feeSignatures = []string{"baseFeeBps()", "minFeeBps()", "maxFeeBps()", "feeDecayRate()", "volatilityWeight()", "concentrationWeight()"}

type feeInputs struct {
	optical common.Address
	values  map[string]string
}

func (a *RPCQualification) policyInputs(ctx context.Context, pool common.Address, hash common.Hash, height uint64) (feeInputs, error) {
	if p := livePlan(ctx); p != nil && p.authority == a && p.pool == pool && p.hint.Parent == hash && p.hint.Height == height+1 && p.policy != nil {
		return p.policy()
	}
	return a.readPolicyInputs(ctx, pool, hash, height)
}

func (a *RPCQualification) readPolicyInputs(ctx context.Context, pool common.Address, hash common.Hash, height uint64) (feeInputs, error) {
	var out feeInputs
	if height < a.options.Manifest.ActivationHeight {
		header, err := a.headerByHash(ctx, hash)
		if err != nil || header == nil || header.Number == nil || header.Number.Cmp(new(big.Int).SetUint64(height)) != 0 {
			return out, ErrQualification
		}
		return out, nil
	}
	config := common.HexToAddress(a.options.Manifest.Roles["ProtocolConfig"].Address)
	signatures := feeSignatures
	words := make([]string, len(signatures))
	var feeErr error
	err := parallelReads(func() error {
		_, err := a.checkedMetadata(ctx, pool, hash, height)
		return err
	}, func() error {
		var err error
		out.optical, err = a.address(ctx, pool, "opticalAddress()", hash)
		return err
	}, func() error {
		feeErr = parallelItems(len(signatures), func(i int) error {
			word, err := a.word(ctx, config, signatures[i], hash)
			if err != nil {
				return err
			}
			words[i] = new(big.Int).SetBytes(word).String()
			return nil
		})
		return nil
	})
	// A hook makes the constant-fee inputs irrelevant, including their errors.
	if err != nil || out.optical != (common.Address{}) {
		return out, err
	}
	if feeErr != nil {
		return out, feeErr
	}
	out.values = make(map[string]string, len(signatures))
	for i, key := range signatures {
		out.values[key] = words[i]
	}
	return out, nil
}

func (p *liveReads) startReceipts(h SwapHint) {
	a := p.authority
	p.receipt = sync.OnceValues(func() (*types.Receipt, error) { return a.client.TransactionReceipt(p.ctx, h.Transaction) })
	blockReceipts := sync.OnceValues(func() ([]*types.Receipt, error) {
		return a.client.BlockReceipts(p.ctx, rpc.BlockNumberOrHashWithHash(h.Block, true))
	})
	p.wg.Go(func() { p.receipt() })
	p.blockReceipts.Store(&pinnedReceiptRead{h.Block, blockReceipts})
	p.wg.Go(func() { blockReceipts() })
}

// CreationHints only widens the independent log query. Discovery still
// requires the pinned block receipt, factory, code and deployment checks.
func CreationHints(ctx context.Context) []RPCCodeEpoch {
	p := livePlan(ctx)
	if p == nil || !p.creation {
		return nil
	}
	a, h := p.authority, p.hint
	r, err := p.receipt()
	if err != nil || r == nil || r.TxHash != h.Transaction || r.BlockHash != h.Block || r.TransactionIndex != 0 {
		return nil
	}
	factory := common.HexToAddress(a.options.Manifest.Roles[valueSidioraFactory].Address)
	for _, l := range r.Logs {
		if l == nil || l.Address != factory {
			continue
		}
		env, err := a.registry.Decode(*l)
		if err != nil || env.Status != valueDecoded || env.EventName != valueMarketCreated || env.Event == nil {
			continue
		}
		order := decode.Order{Block: h.Height}
		var hints []RPCCodeEpoch
		for _, item := range []struct{ key, role string }{{"token", valueSidioraERC20}, {"pool", valueSidioraPool}} {
			v, ok := env.Event.Args[item.key].(string)
			if !ok || !common.IsHexAddress(v) {
				return nil
			}
			e, err := a.discoveryEpoch(a.options, common.HexToAddress(v), item.role, order)
			if err != nil {
				return nil
			}
			hints = append(hints, e)
		}
		p.pool = hints[1].Deployment.Address
		p.currentReads = p.fold(h.Block, hints[0], false)
		if hints[1].Identity.Kind == valueBeaconProxy {
			p.newBeacon = sync.OnceValues(func() ([]byte, error) { return a.storageAt(ctx, p.pool, deployment.BeaconSlot, h.Block) })
			p.wg.Go(func() { p.newBeacon() })
		}
		return hints
	}
	return nil
}

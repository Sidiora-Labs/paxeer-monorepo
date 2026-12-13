package receipt

import (
	"bytes"
	"context"
	"math/big"
	"sync"

	"github.com/Sidiora-Technologies/KindleLaunch/core/indexer/internal/decode"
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
type liveReads struct {
	authority     *RPCQualification
	ctx           context.Context
	once          sync.Once
	wg            sync.WaitGroup
	codes         sync.Map
	verified      sync.Map // transaction hash -> independently checked pinned receipt
	hint          SwapHint
	pool          common.Address
	metadata      func() (StablePoolMetadata, error)
	policy        func() (feeInputs, error)
	receipt       func() (*types.Receipt, error)
	blockReceipts func() ([]*types.Receipt, error)
}

func livePlan(ctx context.Context) *liveReads {
	p, _ := ctx.Value(liveReadKey{}).(*liveReads)
	return p
}

// WithLiveReads scopes speculation to one range, including cancellation and
// join. At most one router transaction can start additional work per range.
func (a *RPCQualification) WithLiveReads(ctx context.Context, hint SwapHint) (context.Context, func()) {
	read, cancel := context.WithCancel(ctx)
	p := &liveReads{authority: a.current()}
	p.ctx = context.WithValue(read, liveReadKey{}, p)
	p.start(hint)
	// Only an initial head hint can get ahead of the height lookup. Publish
	// this future before any pin workers start, never from a worker.
	if p.hint.Block != (common.Hash{}) {
		p.blockReceipts = sync.OnceValues(func() ([]*types.Receipt, error) {
			c, stop := context.WithTimeout(read, a.options.Timeout)
			defer stop()
			return a.client.BlockReceipts(c, rpc.BlockNumberOrHashWithHash(hint.Block, true))
		})
		p.wg.Go(func() { _, _ = p.blockReceipts() })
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
	signatures := []string{"baseFeeBps()", "minFeeBps()", "maxFeeBps()", "feeDecayRate()", "volatilityWeight()", "concentrationWeight()"}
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

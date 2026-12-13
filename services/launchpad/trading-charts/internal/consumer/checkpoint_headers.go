package consumer

import (
	"context"
	"log/slog"
	"sync"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/core/trading-charts/internal/chainread"
)

// Paxeer blocks have committed finality. Keep recent node observations shared
// across pools, never a "last good" clock to substitute for another height.
type checkpointHeaders struct {
	source  sourceAuthorityReader
	reader  chainread.Reader
	mu      sync.RWMutex
	recent  [128]observedHeader
	missing chan int64
	pending [128]*HeaderPending
}

// HeaderPending lets the supervisor resume a rolled-back delivery as soon
// as the sampler observes this exact height. The retry still reauthorizes
// the publication, watermark and header from scratch.
type HeaderPending struct {
	height int64
	ready  chan struct{}
}

func (p *HeaderPending) Error() string          { return ErrAccountingSourceUnavailable.Error() }
func (p *HeaderPending) Unwrap() error          { return ErrAccountingSourceUnavailable }
func (p *HeaderPending) Ready() <-chan struct{} { return p.ready }

type observedHeader struct {
	chainread.Block
	conflict bool
}

func (h *checkpointHeaders) remember(block chainread.Block) {
	h.mu.Lock()
	defer h.mu.Unlock()
	slot := &h.recent[block.Height%int64(len(h.recent))]
	if slot.Height == block.Height && slot.Hash != "" && (slot.conflict || slot.Block != block) {
		// A second answer cannot resolve a conflict at a finalized height.
		slot.conflict = true
		return
	}
	*slot = observedHeader{Block: block}
	i := block.Height % int64(len(h.pending))
	if p := h.pending[i]; p != nil && p.height == block.Height {
		close(p.ready)
		h.pending[i] = nil
	}
}

func (h *checkpointHeaders) lookup(height int64) (chainread.Block, error) {
	if height < 0 {
		return chainread.Block{}, ErrAccountingAuthority
	}
	h.mu.RLock()
	defer h.mu.RUnlock()
	return h.lookupLocked(height)
}

func (h *checkpointHeaders) lookupLocked(height int64) (chainread.Block, error) {
	b := h.recent[height%int64(len(h.recent))]
	if b.Height != height || b.Hash == "" {
		return chainread.Block{}, ErrAccountingSourceUnavailable
	}
	if b.conflict {
		return chainread.Block{}, ErrAccountingAuthority
	}
	return b.Block, nil
}

func (h *checkpointHeaders) checkpoint(height int64) (chainread.Block, error) {
	if height < 0 {
		return chainread.Block{}, ErrAccountingAuthority
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	b, err := h.lookupLocked(height)
	if err == ErrAccountingSourceUnavailable {
		i := height % int64(len(h.pending))
		if h.pending[i] == nil || h.pending[i].height != height {
			h.pending[i] = &HeaderPending{height: height, ready: make(chan struct{})}
		}
		err = h.pending[i]
		select {
		case h.missing <- height:
		default:
		}
	}
	return b, err
}

func (h *checkpointHeaders) fetch(ctx context.Context, height int64) error {
	if _, err := h.lookup(height); err != ErrAccountingSourceUnavailable {
		return err
	}
	bounded, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	block, err := h.reader.Block(bounded, height)
	if err == nil {
		h.remember(block)
	}
	return err
}

func (h *checkpointHeaders) run(ctx context.Context, logger *slog.Logger) {
	ticker := time.NewTicker(250 * time.Millisecond)
	defer ticker.Stop()
	var warned time.Time
	for ctx.Err() == nil {
		var err error
		select {
		case <-ctx.Done():
			return
		case height := <-h.missing:
			err = h.fetch(ctx, height)
		case <-ticker.C:
			bounded, cancel := context.WithTimeout(ctx, 2*time.Second)
			var b chainread.Block
			b, err = h.reader.Latest(bounded)
			cancel()
			if err == nil {
				h.remember(b)
			}
		}
		if err != nil && ctx.Err() == nil && time.Since(warned) >= time.Minute {
			logger.Warn("chart checkpoint prefetch failed", "err", err)
			warned = time.Now()
		}
	}
}

// Recheck inside the transaction: a concurrent source advance is a cache
// miss, never permission to use the preflight watermark instead.
func (h *checkpointHeaders) prime(ctx context.Context) error {
	height, err := (sourceAuthority{reader: h.source}).watermark(ctx)
	if err != nil {
		return err
	}
	return h.fetch(ctx, height)
}

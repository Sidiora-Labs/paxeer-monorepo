package processor

import (
	"context"
	"errors"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/core/indexer/internal/store"
)

// One worker per acquired fence. Only the processing loop changes the
// processor's ownership state. Join this worker before release or takeover.
func (p *Processor) startHeartbeat(ctx context.Context, progress *commitProgress) {
	ctx, cancel := context.WithCancel(ctx)
	lost, done := make(chan struct{}), make(chan struct{})
	p.leaseLost = lost
	p.stopHeartbeat = func() { cancel(); <-done }
	fence := p.canonicalFence
	delay := canonicalLeaseRenewInterval - time.Since(p.canonicalRenewed)
	go func() {
		defer close(done)
		for sleep(ctx, delay) {
			started := time.Now()
			err := p.deps.Store.RenewLease(ctx, p.deps.ChainID, p.deps.CanonicalStreamID, p.deps.CanonicalOwner, fence, canonicalLeaseTTL)
			progress.renewNanos.Add(time.Since(started).Nanoseconds())
			switch {
			case ctx.Err() != nil:
				return
			case errors.Is(err, store.ErrFenced):
				close(lost)
				return
			case store.IsLockTimeout(err), errors.Is(err, store.ErrLeaseBusy):
				// The database checks expiry on each attempt. Keep the retry gap
				// smaller than a consumer's short interval between transactions.
				delay = 2 * time.Millisecond
			case err != nil:
				p.deps.Logger.Warn("canonical renewal failed, retrying", "err", err)
				delay = canonicalLeaseRetryInterval
			default:
				// Commit acknowledgement can arrive well after PostgreSQL
				// computed expires_at. Don't add that latency to each period.
				delay = canonicalLeaseRenewInterval - time.Since(started)
			}
		}
	}()
}

func (p *Processor) stopLeaseWorker() {
	p.stopCompletenessWarmup()
	if p.stopHeartbeat != nil {
		p.stopHeartbeat()
		p.stopHeartbeat = nil
		p.leaseLost = nil
	}
}

func (p *Processor) stopCompletenessWarmup() {
	if p.stopCompleteness != nil {
		p.stopCompleteness()
		p.stopCompleteness = nil
	}
}

// Standalone batch and snapshot callers do not have Run's heartbeat.
func (p *Processor) renewStandalone(ctx context.Context) error {
	if p.leaseLost != nil {
		return nil
	}
	err := p.deps.Store.RenewLease(ctx, p.deps.ChainID, p.deps.CanonicalStreamID, p.deps.CanonicalOwner, p.canonicalFence, canonicalLeaseTTL)
	if errors.Is(err, store.ErrFenced) {
		p.clearCanonicalLease()
	}
	if store.IsLockTimeout(err) {
		return nil
	}
	if err == nil {
		p.canonicalRenewed = time.Now()
		p.readyFence.Store(p.canonicalFence)
	} else {
		// An unavailable database cannot confirm readiness. Keep the
		// ownership token until a definitive refusal.
		p.readyFence.Store(0)
	}
	return err
}

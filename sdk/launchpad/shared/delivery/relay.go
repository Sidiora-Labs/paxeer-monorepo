package delivery

import (
	"context"
	"errors"
	"time"
)

// PersistentPublisher must await the server JetStream persistence acknowledgement
// (not socket write completion), set Nats-Msg-Id to eventID, and return the actual
// stream and sequence. The serial integration adapter supplies this contract.
type PersistentPublisher interface {
	Publish(context.Context, string, string, []byte) (PersistenceAck, error)
}

type Relay struct {
	Store                                     *Store
	Publisher                                 PersistentPublisher
	Owner                                     string
	Batch                                     int
	LeaseDuration, PublishTimeout, RetryDelay time.Duration
	MaxAttempts                               int
	Budget                                    *WorkBudget
	// Optimized enables the indexer's batched claim and asynchronous mark path.
	// Other relays leave it false to preserve their existing transaction policy.
	Optimized bool
}

const relayBudgetMaxAttempts = 100

func relayBudgetRetryDelay(delay time.Duration, attempts int) time.Duration {
	limit := max(5*time.Second, delay)
	for attempts > 1 && delay < limit {
		delay = min(delay*2, limit)
		attempts--
	}
	return delay
}

// RunOnce is bounded; independent replicas use SKIP LOCKED and fenced leases.
func (r Relay) RunOnce(ctx context.Context) error {
	if r.Store == nil || r.Publisher == nil || !token.MatchString(r.Owner) || r.Batch < 1 || r.Batch > 1000 || r.MaxAttempts < 1 || r.MaxAttempts > 100 || r.PublishTimeout <= 0 || r.PublishTimeout >= r.LeaseDuration || r.RetryDelay < time.Second || r.RetryDelay > time.Hour {
		return errors.New("delivery: invalid relay configuration")
	}
	if r.Optimized {
		return r.runOptimized(ctx)
	}
	// Claim one row at a time: a bounded batch must not expire rows waiting behind
	// slow publications. Each row receives its own complete lease budget.
	var poison error
	for i := 0; i < r.Batch; i++ {
		if r.Budget != nil {
			if err := r.Budget.limiter.Wait(ctx); err != nil {
				return errors.Join(poison, err)
			}
		}
		leases, err := r.Store.Claim(ctx, r.Owner, 1, r.LeaseDuration)
		if err != nil {
			return errors.Join(poison, err)
		}
		if len(leases) == 0 {
			return poison
		}
		l := leases[0]
		allowed, err := r.Store.CheckAttemptBudget(ctx, l, relayBudgetMaxAttempts)
		if err != nil {
			return errors.Join(poison, err)
		}
		if !allowed {
			continue
		}
		if _, err = Decode(l.Wire, r.Store.policy, l.Subject); err != nil {
			class := SchemaViolation
			if errors.Is(err, ErrIntegrity) {
				class = IntegrityConflict
			}
			if retryErr := r.Store.Retry(ctx, l, class, r.MaxAttempts, r.RetryDelay); retryErr != nil {
				return errors.Join(poison, err, retryErr)
			}
			poison = errors.Join(poison, err)
			continue
		}
		pubctx, cancel := context.WithTimeout(ctx, r.PublishTimeout)
		ack, puberr := r.Publisher.Publish(pubctx, l.Subject, l.EventID, append([]byte(nil), l.Wire...))
		cancel()
		if puberr == nil {
			puberr = r.Store.MarkPublished(ctx, l, ack)
		}
		if puberr != nil {
			// A crash here leaves the exact immutable row reclaimable after lease expiry.
			class := publicationFailureClass(puberr)
			delay := r.RetryDelay
			if class == Transient {
				delay = relayBudgetRetryDelay(delay, l.Attempts)
			}
			if retryErr := r.Store.Retry(ctx, l, class, relayBudgetMaxAttempts, delay); retryErr != nil {
				return errors.Join(poison, puberr, retryErr)
			}
			return errors.Join(poison, puberr)
		}
	}
	return poison
}

const relayLeaseMargin = 100 * time.Millisecond

func (r Relay) runOptimized(ctx context.Context) error {
	var poison error
	claimed := 0
	for claimed < r.Batch {
		limit := min(r.Batch-claimed, 8)
		leaseDeadline := time.Now().Add(r.LeaseDuration)
		leases, err := r.Store.ClaimBatch(ctx, r.Owner, limit, r.LeaseDuration, relayBudgetMaxAttempts)
		if err != nil {
			if ctx.Err() != nil {
				return errors.Join(poison, r.releaseAfterCancel(ctx, leases))
			}
			return errors.Join(poison, err)
		}
		if len(leases) == 0 {
			return poison
		}
		claimed += len(leases)
		for i, l := range leases {
			if r.Budget != nil {
				if err = r.Budget.limiter.Wait(ctx); err != nil {
					return errors.Join(poison, err, r.releaseAfterCancel(ctx, leases[i:]))
				}
			}
			remaining := time.Until(leaseDeadline)
			if remaining <= r.PublishTimeout+relayLeaseMargin {
				return errors.Join(poison, r.releaseLeases(ctx, leases[i:]))
			}
			if _, err = Decode(l.Wire, r.Store.policy, l.Subject); err != nil {
				class := SchemaViolation
				if errors.Is(err, ErrIntegrity) {
					class = IntegrityConflict
				}
				if retryErr := r.Store.Retry(ctx, l, class, r.MaxAttempts, r.RetryDelay); retryErr != nil {
					if ctx.Err() != nil {
						return errors.Join(poison, err, r.releaseAfterCancel(ctx, leases[i:]))
					}
					return errors.Join(poison, err, retryErr, r.releaseLeases(ctx, leases[i+1:]))
				}
				poison = errors.Join(poison, err)
				if releaseErr := r.releaseLeases(ctx, leases[i+1:]); releaseErr != nil {
					return errors.Join(poison, releaseErr)
				}
				break
			}
			pubctx, cancel := context.WithTimeout(ctx, r.PublishTimeout)
			ack, puberr := r.Publisher.Publish(pubctx, l.Subject, l.EventID, append([]byte(nil), l.Wire...))
			cancel()
			if puberr == nil {
				puberr = r.Store.MarkPublishedAsync(ctx, l, ack)
			}
			if puberr != nil {
				if ctx.Err() != nil {
					return errors.Join(poison, puberr, r.releaseAfterCancel(ctx, leases[i:]))
				}
				class := publicationFailureClass(puberr)
				delay := r.RetryDelay
				if class == Transient {
					delay = relayBudgetRetryDelay(delay, l.Attempts)
				}
				if retryErr := r.Store.Retry(ctx, l, class, relayBudgetMaxAttempts, delay); retryErr != nil {
					if ctx.Err() != nil {
						return errors.Join(poison, puberr, retryErr, r.releaseAfterCancel(ctx, leases[i:]))
					}
					return errors.Join(poison, puberr, retryErr, r.releaseLeases(ctx, leases[i+1:]))
				}
				poison = errors.Join(poison, puberr)
				if releaseErr := r.releaseLeases(ctx, leases[i+1:]); releaseErr != nil {
					return errors.Join(poison, releaseErr)
				}
				return poison
			}
		}
	}
	return poison
}

func (r Relay) releaseLeases(ctx context.Context, leases []Lease) error {
	if len(leases) == 0 {
		return nil
	}
	return r.Store.ReleaseBatch(ctx, leases)
}

func (r Relay) releaseAfterCancel(ctx context.Context, leases []Lease) error {
	if len(leases) == 0 {
		return nil
	}
	cleanup, cancel := context.WithTimeout(context.WithoutCancel(ctx), 2*time.Second)
	defer cancel()
	return r.Store.ReleaseBatch(cleanup, leases)
}

func (r Relay) RunOnceWithBudget(ctx context.Context, budget *WorkBudget) error {
	release, err := budget.acquire(ctx)
	if err != nil {
		return err
	}
	defer release()
	r.Budget = budget
	return r.RunOnce(ctx)
}

func publicationFailureClass(err error) FailureClass {
	if errors.Is(err, ErrAuthorization) {
		return Authorization
	}
	if errors.Is(err, ErrIntegrity) {
		return IntegrityConflict
	}
	if errors.Is(err, ErrSchema) {
		return SchemaViolation
	}
	return Transient
}

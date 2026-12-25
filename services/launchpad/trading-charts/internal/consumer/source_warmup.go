package consumer

import (
	"context"
	"errors"
	"log/slog"
	"sync"

	"github.com/jackc/pgx/v5"
)

const backgroundBootstrapLimit = 32

type sourceProof struct {
	bootstrap chartSourceBootstrap
	progress  bootstrapProgress
	complete  bool
}

type sourceProofState struct {
	done     chan struct{}
	proof    *sourceProof
	err      error
	finished bool
}

// sourceProofRuntime coordinates one proof per pool. The cache is process
// local and is discarded on restart, while a foreground trade can reuse a
// proof already being built for its own pool.
type sourceProofRuntime struct {
	config       SourceVerifiedAccountingConfig
	bootstrapper sourceBootstrapper
	logger       *slog.Logger

	mu          sync.Mutex
	initialized map[string]bool
	states      map[string]*sourceProofState
	locks       map[string]*sync.Mutex
	proofs      map[string]*sourceProof
}

func newSourceProofRuntime(config SourceVerifiedAccountingConfig) *sourceProofRuntime {
	logger := config.Logger
	if logger == nil {
		logger = slog.Default()
	}
	return &sourceProofRuntime{
		config: config, bootstrapper: sourceBootstrapper{config: config}, logger: logger,
		initialized: make(map[string]bool), states: make(map[string]*sourceProofState), locks: make(map[string]*sync.Mutex), proofs: make(map[string]*sourceProof),
	}
}

func (r *sourceProofRuntime) isInitialized(pool string) bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.initialized[pool]
}

func (r *sourceProofRuntime) markInitialized(pool string) {
	r.mu.Lock()
	r.initialized[pool] = true
	delete(r.states, pool)
	delete(r.proofs, pool)
	r.mu.Unlock()
}

func (r *sourceProofRuntime) invalidate(pool string) {
	r.mu.Lock()
	delete(r.states, pool)
	delete(r.proofs, pool)
	r.mu.Unlock()
}

func (r *sourceProofRuntime) lockPool(pool string) func() {
	r.mu.Lock()
	lock := r.locks[pool]
	if lock == nil {
		lock = &sync.Mutex{}
		r.locks[pool] = lock
	}
	r.mu.Unlock()
	lock.Lock()
	return lock.Unlock
}

func (r *sourceProofRuntime) build(ctx context.Context, pool string) (*sourceProof, error) {
	b, err := r.bootstrapper.load(ctx, bootstrapQueries{r.config.Pool}, pool)
	if err != nil {
		return nil, err
	}
	r.mu.Lock()
	prior := r.proofs[pool]
	r.mu.Unlock()
	var p bootstrapProgress
	if prior != nil && prior.bootstrap.Checkpoint == b.Checkpoint {
		b, p = prior.bootstrap, prior.progress
	} else {
		p = bootstrapProgress{Checkpoint: b.Checkpoint, LastHeight: b.ReplayFromHeight}
	}
	if err = r.bootstrapper.advance(ctx, r.config.Pool, b, &p); err != nil {
		proof := &sourceProof{bootstrap: b, progress: p}
		r.mu.Lock()
		if len(r.proofs) >= maxBootstrapProofs {
			for candidate := range r.proofs {
				delete(r.proofs, candidate)
				break
			}
		}
		r.proofs[pool] = proof
		r.mu.Unlock()
		return proof, err
	}
	proof := &sourceProof{bootstrap: b, progress: p, complete: true}
	r.mu.Lock()
	if len(r.proofs) >= maxBootstrapProofs {
		for candidate := range r.proofs {
			delete(r.proofs, candidate)
			break
		}
	}
	r.proofs[pool] = proof
	r.mu.Unlock()
	return proof, nil
}

func (r *sourceProofRuntime) proof(ctx context.Context, pool string) (*sourceProof, error) {
	for {
		if r.isInitialized(pool) {
			return nil, nil
		}
		r.mu.Lock()
		cached := r.proofs[pool]
		state := r.states[pool]
		owner := false
		if state == nil && (cached == nil || !cached.complete) {
			state = &sourceProofState{done: make(chan struct{})}
			r.states[pool] = state
			owner = true
		}
		r.mu.Unlock()
		if cached != nil && cached.complete {
			// A background proof is usable only when its source checkpoint is
			// still current. Rebuild here so the trade stays in this delivery.
			current, err := r.bootstrapper.load(ctx, bootstrapQueries{r.config.Pool}, pool)
			if err != nil {
				return nil, err
			}
			if current.Checkpoint == cached.bootstrap.Checkpoint {
				return cached, nil
			}
			r.invalidate(pool)
			continue
		}
		if owner {
			state.proof, state.err = r.build(ctx, pool)
			r.mu.Lock()
			state.finished = true
			// Waiters retain the state pointer, so it is safe to remove the
			// completed entry immediately. This keeps an evicted proof from
			// being returned through a stale state.
			delete(r.states, pool)
			close(state.done)
			r.mu.Unlock()
			return state.proof, state.err
		}
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-state.done:
			if state.err != nil {
				// The failed owner left resumable progress in the cache. Become
				// the foreground owner and finish the proof in this delivery.
				continue
			}
			if state.proof != nil {
				return state.proof, nil
			}
			// A failed warmup is deliberately not sticky. The trade retries
			// the proof through the normal foreground path.
		}
	}
}

func (r *sourceProofRuntime) warmPool(ctx context.Context, pool string) {
	if r.isInitialized(pool) {
		return
	}
	_, err := r.proof(ctx, pool)
	if err != nil && !errors.Is(err, context.Canceled) {
		r.logger.WarnContext(ctx, "charts: background source proof failed", slog.String("pool", pool), slog.Any("err", err))
	}
}

func (r *sourceProofRuntime) run(ctx context.Context) {
	q := pgx.Identifier{r.config.Exact.Schema}.Sanitize()
	rows, err := r.config.Pool.Query(ctx, `SELECT pool FROM `+q+`.chart_series_clock WHERE chain_id='125' ORDER BY watermark_timestamp DESC,pool DESC LIMIT $1`, backgroundBootstrapLimit)
	if err != nil {
		if !errors.Is(err, context.Canceled) {
			r.logger.WarnContext(ctx, "charts: background source pool scan failed", slog.Any("err", err))
		}
		return
	}
	var pools []string
	for rows.Next() {
		var pool string
		if err := rows.Scan(&pool); err != nil {
			rows.Close()
			r.logger.WarnContext(ctx, "charts: background source pool scan failed", slog.Any("err", err))
			return
		}
		pools = append(pools, pool)
	}
	rowsErr := rows.Err()
	rows.Close()
	if rowsErr != nil && !errors.Is(rowsErr, context.Canceled) {
		r.logger.WarnContext(ctx, "charts: background source pool scan failed", slog.Any("err", rowsErr))
		return
	}
	for _, pool := range pools {
		if ctx.Err() != nil {
			return
		}
		r.warmPool(ctx, pool)
	}
}

package notifications

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"sync"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/core/discovery"
)

type runtimeWait func(context.Context, time.Duration) error

func waitRuntime(ctx context.Context, delay time.Duration) error {
	timer := time.NewTimer(delay)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-timer.C:
		return nil
	}
}

func nextRuntimeBackoff(delay time.Duration) time.Duration {
	if delay >= 15*time.Second {
		return 30 * time.Second
	}
	return 2 * delay
}

type runtimeJob struct {
	name              string
	interval, timeout time.Duration
	pass              func(context.Context) error
}

const runtimeFailureGrace = 30 * time.Second

type runtimePass struct {
	readyUntil time.Time
	err        error
}

type runtimeJobs struct {
	logger  *slog.Logger
	mu      sync.RWMutex
	running bool
	failure error
	passes  map[string]runtimePass
	wait    runtimeWait
	now     func() time.Time
}

func (r *runtimeJobs) currentTime() time.Time {
	if r.now != nil {
		return r.now()
	}
	return time.Now()
}

func (r *runtimeJobs) ready() error {
	r.mu.RLock()
	defer r.mu.RUnlock()
	if !r.running || r.failure != nil || len(r.passes) == 0 {
		return ErrUnavailable
	}
	now := r.currentTime()
	for _, pass := range r.passes {
		if pass.readyUntil.IsZero() || !now.Before(pass.readyUntil) {
			return ErrUnavailable
		}
	}
	return nil
}

func (r *runtimeJobs) run(ctx context.Context, jobs []runtimeJob) error {
	r.mu.Lock()
	if r.running {
		r.mu.Unlock()
		return ErrInvalid
	}
	r.running, r.failure = true, nil
	r.passes = make(map[string]runtimePass, len(jobs))
	for _, job := range jobs {
		r.passes[job.name] = runtimePass{}
	}
	r.mu.Unlock()
	run, cancel := context.WithCancel(ctx)
	defer cancel()
	results := make(chan error, len(jobs))
	for _, job := range jobs {
		go func(job runtimeJob) { results <- r.runJob(run, job) }(job)
	}
	err := <-results
	cancel()
	for remaining := 1; remaining < len(jobs); remaining++ {
		err = errors.Join(err, <-results)
	}
	r.mu.Lock()
	r.running, r.failure = false, err
	r.mu.Unlock()
	return err
}

func (r *runtimeJobs) runJob(ctx context.Context, job runtimeJob) error {
	wait := r.wait
	if wait == nil {
		wait = waitRuntime
	}
	logger := r.logger
	if logger == nil {
		logger = slog.Default()
	}
	backoff := time.Second
	failures := 0
	for {
		if err := ctx.Err(); err != nil {
			return err
		}
		bounded, cancel := context.WithTimeout(ctx, job.timeout)
		err := job.pass(bounded)
		cancel()
		terminal := errors.Is(err, ErrInvalid) || errors.Is(err, discovery.ErrInvalid)
		r.mu.Lock()
		now := r.currentTime()
		pass := r.passes[job.name]
		switch {
		case terminal:
			pass.readyUntil = time.Time{}
		case err == nil:
			// Bound the next pass even if it ignores its context deadline.
			pass.readyUntil = now.Add(job.interval + job.timeout + runtimeFailureGrace)
		case pass.err == nil:
			// Only shorten an existing deadline. Startup failures get no grace,
			// and retries must not extend the first failure's deadline.
			if deadline := now.Add(runtimeFailureGrace); deadline.Before(pass.readyUntil) {
				pass.readyUntil = deadline
			}
		}
		pass.err = err
		r.passes[job.name] = pass
		r.mu.Unlock()
		if ctx.Err() != nil {
			return ctx.Err()
		}
		delay := job.interval
		if err != nil {
			failures++
			level := slog.LevelWarn
			if failures > 1 || terminal {
				level = slog.LevelError
			}
			logger.Log(ctx, level, "notification runtime job failed", "job", job.name, "error", err, "failures", failures)
			if terminal {
				return fmt.Errorf("%s: %w", job.name, err)
			}
			delay = backoff
			backoff = nextRuntimeBackoff(backoff)
		} else {
			backoff = time.Second
			failures = 0
		}
		if err := wait(ctx, delay); err != nil {
			return err
		}
	}
}

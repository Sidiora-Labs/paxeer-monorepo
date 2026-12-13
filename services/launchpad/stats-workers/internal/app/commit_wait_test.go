package app

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/core/stats-workers/internal/projectionstats"
)

func TestAccountingCommitWakesConcurrentRefreshes(t *testing.T) {
	var commits accountingCommits
	ctx, cancel := context.WithTimeout(t.Context(), time.Second)
	defer cancel()
	ready := make(chan struct{}, 2)
	resume := make(chan struct{})
	done := make(chan error, 2)
	for range 2 {
		go func() {
			first := true
			done <- commits.refresh(ctx, func(context.Context) error {
				if !first {
					return nil
				}
				first = false
				ready <- struct{}{}
				<-resume
				return projectionstats.ErrAccountingPending
			})
		}()
	}
	for range 2 {
		select {
		case <-ready:
		case <-ctx.Done():
			t.Fatal(ctx.Err())
		}
	}
	// Both snapshots predate this commit, but neither waiter has blocked yet.
	commits.signal()
	close(resume)
	for range 2 {
		if err := <-done; err != nil {
			t.Fatal(err)
		}
	}
}

func TestAccountingCommitWaitBoundedAndSpecific(t *testing.T) {
	var commits accountingCommits
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	err := commits.refresh(ctx, func(context.Context) error { return projectionstats.ErrUnavailable })
	if err != projectionstats.ErrUnavailable {
		t.Fatal(err)
	}
	err = commits.refresh(ctx, func(context.Context) error { cancel(); return projectionstats.ErrAccountingPending })
	if !errors.Is(err, context.Canceled) || !errors.Is(err, projectionstats.ErrUnavailable) {
		t.Fatal(err)
	}
}

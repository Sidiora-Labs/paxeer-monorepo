package app

import (
	"context"
	"errors"
	"sync"

	"github.com/Sidiora-Technologies/KindleLaunch/core/stats-workers/internal/projectionstats"
)

// Snapshot before beginning a read so a commit racing the query can't be
// missed. All waiters must release their transactions before waiting.
type accountingCommits struct {
	mu   sync.Mutex
	next chan struct{}
}

func (c *accountingCommits) signal() {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.next != nil {
		close(c.next)
		c.next = nil
	}
}

func (c *accountingCommits) refresh(ctx context.Context, run func(context.Context) error) error {
	for {
		c.mu.Lock()
		if c.next == nil {
			c.next = make(chan struct{})
		}
		next := c.next
		c.mu.Unlock()
		err := run(ctx)
		if !errors.Is(err, projectionstats.ErrAccountingPending) {
			return err
		}
		select {
		case <-ctx.Done():
			return errors.Join(err, ctx.Err())
		case <-next:
		}
	}
}

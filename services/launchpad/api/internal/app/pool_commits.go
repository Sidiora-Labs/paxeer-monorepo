package app

import (
	"context"
	"sync"
)

// A message only invalidates the read. The response always comes from Postgres.
type poolCommits struct {
	mu      sync.Mutex
	pending map[string]*poolWait
}
type poolWait struct {
	ready   chan struct{}
	readers int
}

func (c *poolCommits) watch(pool string) (<-chan struct{}, func()) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.pending == nil {
		c.pending = make(map[string]*poolWait)
	}
	w := c.pending[pool]
	if w == nil {
		w = &poolWait{ready: make(chan struct{})}
		c.pending[pool] = w
	}
	w.readers++
	return w.ready, func() {
		c.mu.Lock()
		defer c.mu.Unlock()
		w.readers--
		if w.readers == 0 && c.pending[pool] == w {
			delete(c.pending, pool)
		}
	}
}
func (c *poolCommits) signal(pool string) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if w := c.pending[pool]; w != nil {
		delete(c.pending, pool)
		close(w.ready)
	}
}

func (a *App) listenPoolCommits(ctx context.Context) {
	sub := a.subRdb.Subscribe(ctx, "launchpad:market:committed:v1")
	defer sub.Close()
	messages := sub.Channel()
	for {
		select {
		case <-ctx.Done():
			return
		case msg, ok := <-messages:
			if !ok {
				return
			}
			a.poolCommits.signal(msg.Payload)
		}
	}
}

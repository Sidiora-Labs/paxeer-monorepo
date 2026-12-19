package state

import (
	"sync"
	"time"
)

// Keep the durability decision with the height, even across validator changes.
type pruneRequest struct {
	height  int64
	reduced bool
}

// pruneWorker runs block and state pruning off the ApplyBlock path. At most
// one prune runs at a time; requests that arrive while it runs coalesce to the
// highest retain height.
type pruneWorker struct {
	prune   func(pruneRequest) (uint64, error)
	latency func(time.Duration)

	mtx     sync.Mutex
	pending pruneRequest
	stopped bool
	// idle is closed when the running prune goroutine exits; nil while no
	// goroutine runs.
	idle chan struct{}
}

func newPruneWorker(prune func(pruneRequest) (uint64, error), latency func(time.Duration)) *pruneWorker {
	return &pruneWorker{prune: prune, latency: latency}
}

// requestPrune schedules a prune below retainHeight. It never blocks on the
// prune itself and is a no-op for a non-positive height or after stop.
func (w *pruneWorker) requestPrune(req pruneRequest) {
	if req.height <= 0 {
		return
	}
	w.mtx.Lock()
	defer w.mtx.Unlock()
	if w.stopped {
		return
	}
	if req.height > w.pending.height {
		w.pending = req
	}
	if w.idle != nil {
		return
	}
	w.idle = make(chan struct{})
	go w.run(w.idle)
}

func (w *pruneWorker) run(idle chan struct{}) {
	defer close(idle)
	for {
		w.mtx.Lock()
		req := w.pending
		if req.height == 0 || w.stopped {
			w.idle = nil
			w.mtx.Unlock()
			return
		}
		w.pending = pruneRequest{}
		w.mtx.Unlock()

		start := time.Now()
		pruned, err := w.prune(req)
		w.latency(time.Since(start))
		if err != nil {
			logger.Error("failed to prune blocks", "retain_height", req.height, "err", err)
		} else {
			logger.Debug("pruned blocks", "pruned", pruned, "retain_height", req.height)
		}
	}
}

// stop refuses further requests, drops any request not yet started and waits
// for an in-flight prune to finish.
func (w *pruneWorker) stop() {
	w.mtx.Lock()
	w.stopped = true
	w.pending = pruneRequest{}
	idle := w.idle
	w.mtx.Unlock()
	if idle != nil {
		<-idle
	}
}

package processor

import (
	"context"
	"errors"
	"testing"
)

type progressReadyStore struct {
	ProcessorStore
	calls int
}

func (s *progressReadyStore) IngestReady(context.Context, int32, string, string, int64) error {
	s.calls++
	return nil
}

type progressReadySource struct{ QualifiedBatchSource }

type progressReadyHead struct {
	head, durable int64
	observed      bool
}

func (h *progressReadyHead) Head(context.Context) (int64, error) { return h.head, nil }
func (h *progressReadyHead) Name() string                        { return "progress" }
func (h *progressReadyHead) Close() error                        { return nil }
func (h *progressReadyHead) ObservedProgress() (int64, int64, bool) {
	return h.head, h.durable, h.observed
}

var _ HeadProgress = (*progressReadyHead)(nil)

func progressReadyProcessor(head *progressReadyHead) (*Processor, *progressReadyStore) {
	st := &progressReadyStore{}
	p := New(Deps{Store: st, QualifiedBatchSource: progressReadySource{}, Head: head, ChainID: 125, CanonicalStreamID: "live", CanonicalOwner: "owner"})
	p.readyFence.Store(1)
	return p, st
}

func standFor(p *Processor, height int64, passes int) {
	for range passes {
		p.recordStandingHeight(height, height)
	}
}

func TestIngestionNotReadyWhenStanding(t *testing.T) {
	ctx := context.Background()
	head := &progressReadyHead{head: 1_005, durable: 1_000, observed: true}
	p, st := progressReadyProcessor(head)
	standFor(p, 1_000, StandingPassLimit-1)
	if err := p.Ready(ctx); err != nil {
		t.Fatalf("ready before the standing limit: %v", err)
	}
	standFor(p, 1_000, 1)
	err := p.Ready(ctx)
	if !errors.Is(err, ErrIngestionStanding) {
		t.Fatalf("standing ingestion %d blocks behind admitted after %d passes: %v", head.head-head.durable, p.StandingHeightPasses(), err)
	}
	if calls := st.calls; calls != 1 {
		t.Fatalf("standing readiness consulted the lease %d times", calls)
	}
	progress := p.Progress()
	if !progress.Observed || progress.HeadHeight != 1_005 || progress.DurableHeight != 1_000 || progress.LagBlocks != 5 || progress.StandingHeightPasses != StandingPassLimit {
		t.Fatalf("progress = %+v", progress)
	}
	// At the head, an idle instance stands on every pass and stays ready.
	head.head = 1_000 + StandingLagLimit
	if err = p.Ready(ctx); err != nil {
		t.Fatalf("idle instance %d blocks from head reported not ready: %v", StandingLagLimit, err)
	}
	head.head = 1_000 + StandingLagLimit + 1
	if err = p.Ready(ctx); !errors.Is(err, ErrIngestionStanding) {
		t.Fatalf("lag over the limit admitted: %v", err)
	}
	// A standby performs no ingestion and is not judged by progress.
	p.readyFence.Store(0)
	if err = p.Ready(ctx); err != nil {
		t.Fatalf("standby judged by progress: %v", err)
	}
	p.readyFence.Store(1)
	// Advancing durable height clears the stall.
	p.recordStandingHeight(1_000, 1_001)
	if err = p.Ready(ctx); err != nil {
		t.Fatalf("advanced ingestion not ready: %v", err)
	}
}

func TestIngestionReadyWhileCatchingUp(t *testing.T) {
	ctx := context.Background()
	head := &progressReadyHead{head: 200_000, durable: 100_000, observed: true}
	p, st := progressReadyProcessor(head)
	for height := int64(100_000); height < 100_050; height++ {
		p.recordStandingHeight(height, height+1)
		head.durable = height + 1
		if err := p.Ready(ctx); err != nil {
			t.Fatalf("catching-up instance at %d not ready: %v", height+1, err)
		}
	}
	// Some passes do not move the height (a retried range); short of the
	// limit the instance remains ready however far behind it is.
	standFor(p, head.durable, StandingPassLimit-1)
	if err := p.Ready(ctx); err != nil {
		t.Fatalf("catching-up instance with %d standing passes not ready: %v", p.StandingHeightPasses(), err)
	}
	if st.calls != 51 {
		t.Fatalf("lease readiness consulted %d times", st.calls)
	}
	progress := p.Progress()
	if !progress.Observed || progress.HeadHeight != 200_000 || progress.DurableHeight != 100_050 || progress.LagBlocks != 99_950 || progress.StandingHeightPasses != StandingPassLimit-1 {
		t.Fatalf("progress = %+v", progress)
	}
	// Before any head is observed, readiness rests on the lease alone.
	head.observed = false
	standFor(p, head.durable, StandingPassLimit)
	if err := p.Ready(ctx); err != nil {
		t.Fatalf("unobserved head judged: %v", err)
	}
	if progress = p.Progress(); progress.Observed || progress.LagBlocks != 0 {
		t.Fatalf("unobserved progress = %+v", progress)
	}
}

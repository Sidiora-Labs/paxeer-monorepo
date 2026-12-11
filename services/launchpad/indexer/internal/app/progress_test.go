package app

import (
	"testing"

	"github.com/Sidiora-Technologies/KindleLaunch/core/indexer/internal/httpapi"
	"github.com/Sidiora-Technologies/KindleLaunch/core/indexer/internal/processor"
)

func TestRuntimeHeadReportsObservedProgress(t *testing.T) {
	head := &canonicalRuntimeHead{}
	if _, _, observed := head.ObservedProgress(); observed {
		t.Fatal("unobserved head reported")
	}
	var _ processor.HeadProgress = head
	proc := processor.New(processor.Deps{Head: head})
	progress := runtimeIngestionProgress(proc, head)
	if got := progress(); got != (httpapi.IngestionProgress{}) {
		t.Fatalf("unobserved progress = %+v", got)
	}
	head.observed.Store(&observedRuntimeHead{head: 1_700, durable: 1_000})
	if h, durable, observed := head.ObservedProgress(); !observed || h != 1_700 || durable != 1_000 {
		t.Fatalf("observed progress = %d %d %v", h, durable, observed)
	}
	if got := progress(); got != (httpapi.IngestionProgress{Observed: true, HeadHeight: 1_700}) {
		t.Fatalf("status progress = %+v", got)
	}
	if got := proc.Progress(); got.LagBlocks != 700 || got.DurableHeight != 1_000 {
		t.Fatalf("processor progress = %+v", got)
	}
	var missing *canonicalRuntimeHead
	if _, _, observed := missing.ObservedProgress(); observed || missing.historicalPaused() {
		t.Fatal("missing head reported progress")
	}
}

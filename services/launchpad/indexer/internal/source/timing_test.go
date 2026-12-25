package source

import (
	"context"
	"sync"
	"testing"
	"time"
)

func TestLiveReadTimesRecordsPartsAndTransportDetails(t *testing.T) {
	times := new(LiveReadTimes)
	_ = WithLiveReadTimes(context.Background(), times)
	parts := []string{"blocksLogs", "authority", "readBatch", "recoverMarkets", "rehydrate", "pinsWall", "warmSlots", "discover", "checks", "qualifiedBatch"}
	var wg sync.WaitGroup
	for _, part := range parts {
		part := part
		wg.Add(1)
		go func() {
			defer wg.Done()
			times.RecordReadPart(part, 300*time.Millisecond)
		}()
	}
	wg.Add(1)
	go func() {
		defer wg.Done()
		for i := 0; i < 4; i++ {
			times.RecordNodeRequest("eth_call", time.Duration(i+1)*time.Millisecond)
		}
		times.RecordRetry()
		times.RecordClientSlotWait(300 * time.Millisecond)
	}()
	wg.Wait()
	got := times.Snapshot()
	for _, want := range []time.Duration{got.Blocks, got.Authority, got.ReadBatch, got.RecoverMarkets, got.Rehydrate, got.PinsWall, got.WarmSlots, got.Discover, got.Checks, got.QualifiedBatch} {
		if want != 300*time.Millisecond {
			t.Fatalf("part duration = %s, want 300ms", want)
		}
	}
	if got.NodeRequests != 4 || got.Retries != 1 || got.ClientSlotWait != 300*time.Millisecond || got.LongestRequestMethod != "eth_call" {
		t.Fatalf("transport timing = %+v", got)
	}
}

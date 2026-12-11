package source

import (
	"context"
	"errors"
	"testing"
	"time"
)

// livePauseSource opens a source over a primary and an archive fixture node.
// The primary starts unpruned so the caller decides when its floor is learned.
func livePauseSource(t *testing.T, head uint64) (*CommittedSource, *sourceRecoveryNode, *sourceRecoveryNode) {
	t.Helper()
	primary, archive := sourceRecoveryServe(t), sourceRecoveryServe(t)
	primary.head.Store(head)
	archive.head.Store(head)
	opts := fopts(primary.server.URL)
	opts.HistoricalEndpoints = map[string]string{"archive": archive.server.URL}
	s := sourceRecoveryOpen(t, opts)
	observed, err := s.ObserveHead(context.Background(), 0)
	if err != nil || observed.Height != head {
		t.Fatalf("head %+v: %v", observed, err)
	}
	if _, err := s.CheckpointBlockAt(context.Background(), head); err != nil {
		t.Fatal(err)
	}
	return s, primary, archive
}

// livePauseLearnFloor makes the primary prune and reads a block below its
// floor, so the source learns the floor from the primary's refusal.
func livePauseLearnFloor(t *testing.T, s *CommittedSource, primary *sourceRecoveryNode, height uint64) {
	t.Helper()
	primary.pruned.Store(true)
	if _, err := s.CheckpointBlockAt(context.Background(), height); err != nil {
		t.Fatal(err)
	}
	if floor := s.ArchiveFloor(); floor != 256 {
		t.Fatalf("archive floor = %d, want 256", floor)
	}
}

func livePauseArmed(t *testing.T, s *CommittedSource, start time.Time, durable uint64) {
	t.Helper()
	if _, err := s.CheckpointBlockAt(context.Background(), durable); err != nil {
		t.Fatal(err)
	}
	for _, at := range []time.Duration{0, 31 * time.Second} {
		if err := s.ReportDurableHeight(start.Add(at), durable); err != nil {
			t.Fatal(err)
		}
	}
	if !s.TransportMetrics().HistoricalPaused {
		t.Fatal("historical pause not armed")
	}
}

func TestLiveReadBelowFloorIsNotPaused(t *testing.T) {
	s, primary, archive := livePauseSource(t, 256)
	// The pause is armed (head distance 248 for 31 s on the fake clock) while
	// no primary floor is known yet; the primary then reports its floor.
	const durable = 8
	livePauseArmed(t, s, time.Now().Add(-5*time.Minute), durable)
	livePauseLearnFloor(t, s, primary, durable+1)
	if durable+1 >= s.ArchiveFloor() {
		t.Fatal("durable height is not below the primary's floor")
	}
	before := archive.requests.Load()

	type outcome struct {
		result FetchResult
		err    error
	}
	live, replay := make(chan outcome, 1), make(chan error, 1)
	liveCtx, cancelLive := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancelLive()
	replayCtx, cancelReplay := context.WithTimeout(context.Background(), 300*time.Millisecond)
	defer cancelReplay()
	options := FetchOptions{FromBlock: durable + 1, ToBlock: durable + 8}
	go func() {
		result, err := s.FetchCommitted(liveCtx, options, false, nil)
		live <- outcome{result, err}
	}()
	go func() {
		history := &HistoricalSource{RPC: s}
		_, err := history.FetchHistoricalWith(replayCtx, options, durable, nil)
		replay <- err
	}()

	got := <-live
	if got.err != nil {
		t.Fatalf("live read below the floor: %v", got.err)
	}
	if !got.result.Complete || len(got.result.Blocks) != 8 {
		t.Fatalf("live coverage: complete=%v blocks=%d", got.result.Complete, len(got.result.Blocks))
	}
	for height := uint64(durable + 1); height <= durable+8; height++ {
		if got.result.Blocks[height].Hash != committedFixtureHash(height) {
			t.Fatalf("block %d: %+v", height, got.result.Blocks[height])
		}
	}
	if archive.requests.Load() == before {
		t.Fatal("live read did not reach the archive")
	}

	err := <-replay
	var failure *SourceError
	if !errors.As(err, &failure) || failure.Kind != TimeoutError || failure.SourceID != "historical-paused" {
		t.Fatalf("replay during the pause: %v", err)
	}
	if metrics := s.TransportMetrics(); !metrics.HistoricalPaused || metrics.HistoricalQueueDepth != 0 || metrics.PendingRanges != 0 {
		t.Fatalf("pause state after reads: %+v", metrics)
	}
}

func TestReportDurableHeightBelowFloorDoesNotArmPause(t *testing.T) {
	s, primary, _ := livePauseSource(t, 400)
	const below, above = 8, 300
	livePauseLearnFloor(t, s, primary, below)
	if _, err := s.CheckpointBlockAt(context.Background(), above); err != nil {
		t.Fatal(err)
	}
	start := time.Now().Add(-5 * time.Minute)
	for _, second := range []int{0, 31, 61, 120} {
		if err := s.ReportDurableHeight(start.Add(time.Duration(second)*time.Second), below); err != nil {
			t.Fatal(err)
		}
		if s.TransportMetrics().HistoricalPaused {
			t.Fatalf("second=%d: durable %d below floor %d armed the pause", second, below, s.ArchiveFloor())
		}
	}
	// At or above the floor the steady-distance rule is unchanged.
	for _, observation := range []struct {
		second int
		paused bool
	}{{121, false}, {150, false}, {151, true}} {
		if err := s.ReportDurableHeight(start.Add(time.Duration(observation.second)*time.Second), above); err != nil {
			t.Fatal(err)
		}
		if paused := s.TransportMetrics().HistoricalPaused; paused != observation.paused {
			t.Fatalf("second=%d durable=%d paused=%v", observation.second, above, paused)
		}
	}
}

func TestLiveReadAheadBelowFloorIsNotPaused(t *testing.T) {
	s, primary, _ := livePauseSource(t, 256)
	s.opts.HistoricalReadahead = 4
	const durable = 8
	livePauseArmed(t, s, time.Now().Add(-5*time.Minute), durable)
	livePauseLearnFloor(t, s, primary, durable+1)
	var archive *committedEndpoint
	for _, e := range s.endpoints {
		if e.historical {
			archive = e
		}
	}
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()

	// Replay read-ahead stays behind the pause.
	readAheadBelowFloor(s, nil, 40, false)
	for s.TransportMetrics().HistoricalQueueDepth != 4 {
		select {
		case <-ctx.Done():
			t.Fatalf("replay read-ahead not queued: %+v", s.TransportMetrics())
		case <-time.After(time.Millisecond):
		}
	}
	// Live read-ahead is read while the pause holds.
	readAheadBelowFloor(s, nil, durable, true)
	for height := uint64(durable + 1); height <= durable+4; height++ {
		block, ok := s.takeAhead(ctx, archive, height)
		if !ok || block.record.Hash != committedFixtureHash(height) {
			t.Fatalf("live read-ahead %d: ok=%v %+v", height, ok, block.record)
		}
	}
	// A live range does not wait on replay read-ahead the pause holds.
	result, err := s.FetchCommitted(ctx, FetchOptions{FromBlock: 41, ToBlock: 44}, false, nil)
	if err != nil || !result.Complete || len(result.Blocks) != 4 {
		t.Fatalf("live range over paused read-ahead: blocks=%d err=%v", len(result.Blocks), err)
	}
	if metrics := s.TransportMetrics(); !metrics.HistoricalPaused || metrics.HistoricalQueueDepth != 4 {
		t.Fatalf("replay read-ahead released: %+v", metrics)
	}
}

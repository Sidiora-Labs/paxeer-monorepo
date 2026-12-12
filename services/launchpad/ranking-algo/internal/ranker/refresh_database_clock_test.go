package ranker

import (
	"context"
	"strings"
	"testing"
	"time"

	v1 "github.com/Sidiora-Technologies/KindleLaunch/shared/interfaces/v1"
)

type databaseClockRefreshSource struct {
	input      InputSnapshot
	called     bool
	usedLegacy bool
}

func (s *databaseClockRefreshSource) FreezeAtDatabaseClock(_ context.Context, runID string) (InputSnapshot, error) {
	s.called = true
	in := s.input
	in.RunID = runID
	return in, nil
}

func (s *databaseClockRefreshSource) Freeze(_ context.Context, _ string, _ ...time.Time) (InputSnapshot, error) {
	s.usedLegacy = true
	return InputSnapshot{}, ErrUnavailable
}

type databaseClockRefreshSink struct{ completed int }

func (s *databaseClockRefreshSink) Complete(_ context.Context, snapshots []Snapshot) error {
	s.completed = len(snapshots)
	return nil
}

func refreshInput() InputSnapshot {
	in := fixture(0)
	in.CutoffTimeUTC = 100000
	in.Provenance = &Provenance{
		Watermark:      v1.Watermark{ChainId: "125", Height: "125", BlockHash: "0x" + strings.Repeat("a", 64), ProjectionRevision: "1", ObservedAt: time.Unix(99999, 0).UTC().Format("2006-01-02T15:04:05.000Z"), Integrity: "healthy"},
		UniverseDigest: CanonicalUniverse(in.Candidates),
		StatsRevision:  "stats:1000", ModerationRevision: "moderation", ActivityRevision: "activity:1000",
		WindowStart: 100000 - 86400, WindowEnd: 100000,
	}
	return in
}

func TestRefreshUsesDatabaseClock(t *testing.T) {
	source := &databaseClockRefreshSource{input: refreshInput()}
	sink := &databaseClockRefreshSink{}
	coordinator, err := NewCoordinator(source, sink)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = coordinator.Refresh(context.Background(), "be0ebdd7-e6e2-4f9a-b856-68e7fb31bf22", false); err != nil {
		t.Fatal(err)
	}
	if !source.called || source.usedLegacy || sink.completed != len(HeavyCategoryNames()) {
		t.Fatalf("database-clock refresh used legacy=%t called=%t completed=%d", source.usedLegacy, source.called, sink.completed)
	}
}

func TestCommittedMarketWakesRanking(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	wake := make(chan struct{}, 1)
	wake <- struct{}{}
	calls := 0
	sink := &databaseClockRefreshSink{}
	c, err := NewCoordinator(&databaseClockRefreshSource{input: refreshInput()}, sink)
	if err != nil {
		t.Fatal(err)
	}
	_ = c.RunOn(ctx, false, func(err error) {
		if err != nil || sink.completed != len(HeavyCategoryNames()) {
			t.Fatalf("published %d categories, err %v", sink.completed, err)
		}
		sink.completed = 0
		calls++
		if calls == 2 {
			cancel()
		}
	}, wake)
	if calls != 2 {
		t.Fatalf("refresh calls %d", calls)
	}
}

type supersededWakeSink struct{ attempts int }

func (s *supersededWakeSink) Complete(context.Context, []Snapshot) error {
	s.attempts++
	if s.attempts == 2 {
		return ErrSuperseded
	}
	return nil
}

func TestCommittedWakeRetriesSupersededCutoff(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	sink := &supersededWakeSink{}
	c, err := NewCoordinator(&databaseClockRefreshSource{input: refreshInput()}, sink)
	if err != nil {
		t.Fatal(err)
	}
	wake := make(chan struct{}, 1)
	wake <- struct{}{}
	reports := 0
	_ = c.RunOn(ctx, false, func(err error) {
		if err != nil {
			t.Fatal(err)
		}
		reports++
		if reports == 2 {
			cancel()
		}
	}, wake)
	if reports != 2 || sink.attempts != 3 {
		t.Fatalf("got %d reports from %d attempts", reports, sink.attempts)
	}
}

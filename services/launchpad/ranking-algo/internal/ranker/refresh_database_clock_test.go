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
	attempts   int
	usedLegacy bool
}

func (s *databaseClockRefreshSource) FreezeAtDatabaseClock(_ context.Context, runID string) (InputSnapshot, error) {
	s.called = true
	s.attempts++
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

func TestRefreshVisibilityWindowAndSuppression(t *testing.T) {
	ctx := context.Background()
	source := &databaseClockRefreshSource{input: refreshInput()}
	sink := &databaseClockRefreshSink{}
	c, err := NewCoordinator(source, sink)
	if err != nil {
		t.Fatal(err)
	}
	in := &source.input
	in.Candidates = fixture(2).Candidates
	for i := range in.Candidates {
		p := &in.Candidates[i]
		p.SourceObservedAt = in.CutoffTimeUTC
		p.Activity.WindowEnd = in.CutoffTimeUTC
	}
	const id = "be0ebdd7-e6e2-4f9a-b856-68e7fb31bf22"
	for _, newOnly := range []bool{false, true} {
		for _, observed := range []int64{0, in.CutoffTimeUTC + 1, in.CutoffTimeUTC - 61, in.CutoffTimeUTC - 60, in.CutoffTimeUTC} {
			for i := range in.Candidates {
				in.Candidates[i].ModerationObservedAt = observed
				in.Candidates[i].Suppressed = false
			}
			sink.completed = 0
			snapshots, err := c.Refresh(ctx, id, newOnly)
			if observed > in.CutoffTimeUTC || observed < in.CutoffTimeUTC-60 {
				step, _, ok := RefreshRefusalDetails(err)
				if !ok || step != "visibility" || sink.completed != 0 {
					t.Fatalf("observation %d published: %v", observed, err)
				}
			} else if err != nil || len(snapshots[0].Entries()) != 2 {
				t.Fatalf("observation %d refused: %v", observed, err)
			}
		}
		for i := range in.Candidates {
			in.Candidates[i].Suppressed = true
		}
		reports := 0
		c.ObserveSnapshot = func(category, runID string, eligible int, counts map[string]int) {
			reports++
			if runID != id || eligible != 0 || counts["suppressed"] != 2 {
				t.Fatalf("%s %d %v", category, eligible, counts)
			}
		}
		snapshots, err := c.Refresh(ctx, id, newOnly)
		if err != nil || reports == 0 || reports != len(snapshots) {
			t.Fatalf("suppressed refresh: %v reports=%d", err, reports)
		}
		c.ObserveSnapshot = nil
	}
}

func TestEvidenceWakeDoesNotRetry(t *testing.T) {
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	source := &databaseClockRefreshSource{input: refreshInput()}
	candidate := fixture(1).Candidates[0]
	candidate.SourceObservedAt = source.input.CutoffTimeUTC
	candidate.ModerationObservedAt = source.input.CutoffTimeUTC
	candidate.Activity.WindowEnd = source.input.CutoffTimeUTC
	candidate.Paused = true
	candidate.NullableMetrics = &NullableMetrics{}
	source.input.Candidates = []Candidate{candidate}
	sink := &databaseClockRefreshSink{}
	c, err := NewCoordinator(source, sink)
	if err != nil {
		t.Fatal(err)
	}
	wake := make(chan struct{}, 1)
	wake <- struct{}{}
	reports := 0
	_ = c.RunOn(ctx, false, func(err error) {
		step, class, _ := RefreshRefusalDetails(err)
		if step != "evidence" || class != "pause-unavailable" {
			t.Fatal(step, class, err)
		}
		reports++
		if reports == 2 {
			cancel()
		}
	}, wake)
	if reports != 2 || source.attempts != 2 || sink.completed != 0 {
		t.Fatal(reports, source.attempts, sink.completed)
	}
}

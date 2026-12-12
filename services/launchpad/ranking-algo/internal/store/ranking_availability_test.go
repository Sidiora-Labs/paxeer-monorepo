package store

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/core/ranking-algo/internal/ranker"
	v1 "github.com/Sidiora-Technologies/KindleLaunch/shared/interfaces/v1"
	"github.com/google/uuid"
)

type availabilityRun struct {
	input ranker.InputSnapshot
	heads map[string]ranker.Snapshot
}

func (r *availabilityRun) FreezeAtDatabaseClock(_ context.Context, id string) (ranker.InputSnapshot, error) {
	r.input.RunID = id
	return r.input, nil
}

func (r *availabilityRun) Complete(_ context.Context, snapshots []ranker.Snapshot) error {
	for _, s := range snapshots {
		r.heads[s.Category()] = s
	}
	return nil
}

// Two traded pools and one new pool with no fills. Social remains current
// throughout. The independent pause authority can omit any subset of pools.
func TestRankingAvailability(t *testing.T) {
	ctx := context.Background()
	start := time.Date(2026, 12, 12, 16, 11, 16, 0, time.UTC)
	r := &availabilityRun{heads: map[string]ranker.Snapshot{}}
	coordinator, err := ranker.NewCoordinator(r, r)
	if err != nil {
		t.Fatal(err)
	}
	coordinator.ObserveSnapshot = func(category, id string, eligible int, exclusions map[string]int) {
		if r.heads[category].RunID() != id {
			t.Fatal("reported before commit")
		}
		t.Logf("ranking snapshot committed category=%s runId=%s eligible=%d exclusions=%v", category, id, eligible, exclusions)
	}
	type tickData struct{ seconds, missing, trending, newest int }
	ticks := []tickData{
		{6, 0, 2, 3}, {36, 0, 2, 3}, {66, 0, 2, 3}, {96, 0, 2, 3}, {126, 0, 2, 3},
		{149, 2, -1, 1}, {156, 2, 0, 1}, {186, 3, 0, 0}, {216, 3, 0, 0}, {246, 3, 0, 0}, {276, 0, 2, 3},
	}
	// For the cross-module proof, replay the indexer's actual serialized
	// responses through the production HTTP decoder, one per cutoff.
	var frames []CanonicalRankingEvidence
	var reader *HTTPCanonicalEvidence
	if path := os.Getenv("PAUSE_CYCLES_FILE"); path != "" {
		data, err := os.ReadFile(path)
		if err != nil {
			t.Fatal(err)
		}
		if err = json.Unmarshal(data, &frames); err != nil || len(frames) != 20 {
			t.Fatalf("frames=%d err=%v", len(frames), err)
		}
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
			for _, frame := range frames {
				if req.URL.Query().Get("cutoffHeight") == strconv.FormatUint(frame.CutoffHeight, 10) {
					_ = json.NewEncoder(w).Encode(frame)
					return
				}
			}
			http.NotFound(w, req)
		}))
		defer server.Close()
		reader, err = NewHTTPCanonicalEvidence(server.URL, server.Client())
		if err != nil {
			t.Fatal(err)
		}
		ticks = nil
		for range frames {
			ticks = append(ticks, tickData{0, 0, 2, 3})
		}
	}
	for index, tick := range ticks {
		now := start.Add(time.Duration(tick.seconds) * time.Second)
		var evidence CanonicalRankingEvidence
		if reader != nil {
			frame := frames[index]
			now = time.Unix(frame.CutoffTime, 0).UTC()
			evidence, err = reader.Read(ctx, frame.CutoffHeight, frame.CutoffTime, frame.BlockHash)
			if err != nil {
				t.Fatal(err)
			}
		}
		social := newFixtureVisibility(t, now, map[string]bool{poolA: true, poolB: true, poolC: true})
		social.now = func() time.Time { return now }
		vis, err := social.ReadRankingVisibility(ctx)
		if err != nil {
			t.Fatal(err)
		}
		in := ranker.InputSnapshot{RunID: uuid.NewString(), Complete: true, AlgorithmVersion: ranker.AlgorithmVersion, FeatureSchemaVersion: ranker.FeatureSchemaVersion, CutoffTimeUTC: now.Unix(), CutoffHeight: 125,
			Provenance: &ranker.Provenance{Watermark: v1.Watermark{ChainId: "125", Height: "125", BlockHash: "0x" + strings.Repeat("a", 64), ProjectionRevision: "1", ObservedAt: now.Format("2006-01-02T15:04:05.000Z"), Integrity: "healthy"}, StatsRevision: "1", ActivityRevision: "1", ModerationRevision: vis.Revision, WindowStart: now.Unix() - 86400, WindowEnd: now.Unix()}}
		if reader != nil {
			in.CutoffHeight = evidence.CutoffHeight
			in.Provenance.Watermark.Height = v1.UInt256(strconv.FormatUint(in.CutoffHeight, 10))
			in.Provenance.Watermark.BlockHash = evidence.BlockHash
		}
		for i, address := range []string{poolA, poolB, poolC} {
			row := universeRow{pool: address, creationHeight: uint64(i + 1), day: "0", hour: "0", five: "0", roundTrip: "0", boughtTokens: "0", soldTokens: "0", reserveIn: "0", reserveOut: "0"}
			if i < 2 {
				row.day = "1000000"
				row.reserveIn = row.day
				row.actors = 1
				row.buys = 1
			}
			if reader != nil {
				row.evidence = evidence.Pools[address]
			} else if i >= tick.missing {
				row.evidence.Paused = boolPointer(false)
			}
			c, err := row.candidate(now.Unix())
			if err != nil {
				t.Fatal(err)
			}
			c.Suppressed = !vis.Pools[address]
			c.ModerationObservedAt = vis.ObservedAt.Unix()
			c.SourceObservedAt = now.Unix()
			c.SourceRevision = "1"
			in.Candidates = append(in.Candidates, c)
		}
		in.Provenance.UniverseDigest = ranker.CanonicalUniverse(in.Candidates)
		r.input = in
		for _, newOnly := range []bool{false, true} {
			want, full := tick.trending, 2
			if newOnly {
				want, full = tick.newest, 3
			}
			if want < 0 {
				continue
			}
			// Raw scoring is the old publication path. Preserve its diagnostic
			// artifact and verify what would actually reach the sink separately.
			raw, err := ranker.ComputeRun(in, newOnly)
			if err != nil {
				t.Fatal(err)
			}
			s := raw[0]
			if len(s.Entries()) != want {
				t.Fatalf("%s got %d want %d: %v", s.Category(), len(s.Entries()), want, s.Exclusions())
			}
			counts := map[string]int{}
			for _, e := range s.Exclusions() {
				counts[e.Reason]++
			}
			if counts["paused"] != tick.missing || counts["moderation-stale"] != 0 {
				t.Fatal(counts)
			}
			t.Logf("%s %s raw=%d exclusions=%v", now.Format("15:04:05"), s.Category(), want, counts)
			prior := r.heads[s.Category()].RunID()
			id := uuid.NewString()
			_, err = coordinator.Refresh(ctx, id, newOnly)
			head := r.heads[s.Category()]
			if tick.missing > 0 {
				if step, class, ok := ranker.RefreshRefusalDetails(err); !ok || step != "evidence" || class != "pause-unavailable" || head.RunID() != prior {
					t.Errorf("incomplete pause evidence replaced %s head: %v", s.Category(), err)
				}
			} else if err != nil || head.RunID() != id {
				t.Fatalf("recovery failed: %v", err)
			}
			if len(head.Entries()) != full {
				t.Errorf("%s retained %d want %d", s.Category(), len(head.Entries()), full)
			}
		}
	}
}

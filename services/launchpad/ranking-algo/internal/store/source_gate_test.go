package store

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/Sidiora-Technologies/KindleLaunch/core/ranking-algo/internal/ranker"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/canonicalsource"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/queue"
)

// sourceGateState describes the indexer rows one gate scenario seeds: the
// typed height is always 200.
type sourceGateState struct {
	head         int64         // newest healthy committed head; zero: no head row
	completedAgo time.Duration // age of the typed block's completion at the cutoff
	leaseIn      time.Duration // lease expiry relative to the database clock
}

type sourceGateFixture struct {
	pool     *pgxpool.Pool
	reader   *CanonicalInputReader
	cutoff   time.Time
	readings []canonicalsource.Freshness
}

// newSourceGateFixture seeds two visible, traded pools on the registered
// migrations; the source rows are set per scenario by seed.
func newSourceGateFixture(t *testing.T) *sourceGateFixture {
	t.Helper()
	pool := productionUniverseDatabase(t)
	cutoff := time.Now().UTC().Truncate(time.Second)
	insertCreation(t, pool, poolA, 100, cutoff.Unix()-2*86400)
	insertCreation(t, pool, poolB, 120, cutoff.Unix()-3600)
	insertFill(t, pool, 1, universeFill{pool: poolA, side: "buy", wallet: walletOne, height: 150, timestamp: cutoff.Unix() - 600, usdl: "500000000", token: "400" + strings.Repeat("0", 18), paid: "500000000", fee: "5000000"})
	insertFill(t, pool, 2, universeFill{pool: poolB, side: "buy", wallet: walletTwo, height: 160, timestamp: cutoff.Unix() - 300, usdl: "200000000", token: "100" + strings.Repeat("0", 18), paid: "200000000", fee: "2000000"})
	reader, err := NewCanonicalInputReader("indexer", "stats", universeStream, universeProjection, newFixtureVisibility(t, cutoff.Add(-time.Second), map[string]bool{poolA: true, poolB: true}))
	if err != nil {
		t.Fatal(err)
	}
	reader.Evidence = newFixtureCanonicalEvidence(t, cutoff, 200, fmt.Sprintf("0x%064x", 200), map[string]CanonicalPoolEvidence{
		poolA: {Paused: boolPointer(false), PauseEvidence: strings.Repeat("a", 64)},
		poolB: {Paused: boolPointer(false), PauseEvidence: strings.Repeat("b", 64)},
	})
	f := &sourceGateFixture{pool: pool, reader: reader, cutoff: cutoff}
	reader.ObserveSource = func(reading canonicalsource.Freshness) { f.readings = append(f.readings, reading) }
	return f
}

func (f *sourceGateFixture) seed(t *testing.T, s sourceGateState) {
	t.Helper()
	ctx := context.Background()
	for _, step := range []struct {
		sql  string
		args []any
	}{
		{`TRUNCATE indexer.indexer_ingest_leases, indexer.indexer_ingest_watermarks, indexer.indexer_block_completeness, indexer.indexer_committed_heads`, nil},
		{`INSERT INTO indexer.indexer_ingest_watermarks(chain_id,stream_id,raw_complete_height,typed_complete_height) VALUES(125,$1,200,200)`, []any{universeStream}},
		{`INSERT INTO indexer.indexer_block_completeness(chain_id,stream_id,height,block_hash,raw_count,fetch_complete,required_decode_complete,completed_at) VALUES(125,$1,200,$2,0,true,true,$3)`, []any{universeStream, fmt.Sprintf("0x%064x", 200), f.cutoff.Add(-s.completedAgo)}},
		{`INSERT INTO indexer.indexer_ingest_leases(chain_id,stream_id,owner_instance,fence_token,expires_at) VALUES(125,$1,'indexer-1',1,clock_timestamp()+make_interval(secs=>$2))`, []any{universeStream, s.leaseIn.Seconds()}},
	} {
		if _, err := f.pool.Exec(ctx, step.sql, step.args...); err != nil {
			t.Fatalf("%s: %v", step.sql, err)
		}
	}
	if s.head > 0 {
		if _, err := f.pool.Exec(ctx, `INSERT INTO indexer.indexer_committed_heads(chain_id,stream_id,height,block_hash,integrity,source_id) VALUES(125,$1,$2,$3,'healthy','primary')`, universeStream, s.head, fmt.Sprintf("0x%064x", s.head)); err != nil {
			t.Fatal(err)
		}
	}
	f.readings = nil
}

// read runs the detailed reader inside one repeatable-read transaction, the
// way the service freezes its inputs.
func (f *sourceGateFixture) read(t *testing.T) (ranker.InputSnapshot, error) {
	t.Helper()
	ctx := context.Background()
	tx, err := f.pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	return f.reader.ReadRankingUniverseTxDetailed(ctx, tx, uuid.NewString(), f.cutoff)
}

// TestSourceGateRefusesASourceThatIsNotCurrent: a run whose canonical source
// is behind or unavailable by the shared definition is refused at the source
// step, carries the reading, and never reaches a published list.
func TestSourceGateRefusesASourceThatIsNotCurrent(t *testing.T) {
	f := newSourceGateFixture(t)
	for _, tc := range []struct {
		name  string
		state sourceGateState
		want  canonicalsource.State
		lag   int64
	}{
		{"lag over the bound", sourceGateState{head: 200 + canonicalsource.DefaultMaxLagBlocks + 1, completedAgo: 2 * time.Second, leaseIn: time.Minute}, canonicalsource.StateBehind, canonicalsource.DefaultMaxLagBlocks + 1},
		{"stalled while the head moves", sourceGateState{head: 210, completedAgo: 200 * time.Second, leaseIn: time.Minute}, canonicalsource.StateBehind, 10},
		{"no committed head", sourceGateState{completedAgo: 2 * time.Second, leaseIn: time.Minute}, canonicalsource.StateUnavailable, 0},
		{"expired lease", sourceGateState{head: 200, completedAgo: 2 * time.Second, leaseIn: -time.Second}, canonicalsource.StateUnavailable, 0},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f.seed(t, tc.state)
			_, err := f.read(t)
			step, class, refused := ranker.RefreshRefusalDetails(err)
			if !refused || step != "source" || class != string(tc.want) {
				t.Fatalf("refusal = %q/%q (%t), err %v; want source/%s", step, class, refused, err, tc.want)
			}
			var notCurrent *SourceNotCurrent
			if !errors.As(err, &notCurrent) || notCurrent.Reading.State != tc.want || notCurrent.Reading.LagBlocks != tc.lag || notCurrent.Reading.TypedHeight != 200 {
				t.Fatalf("refusal reading = %+v", notCurrent)
			}
			if !errors.Is(err, ranker.ErrUnavailable) {
				t.Fatal("source refusal does not fail closed")
			}
			if len(f.readings) != 1 || f.readings[0] != notCurrent.Reading {
				t.Fatalf("observed readings = %+v", f.readings)
			}
			frozen, err := NewFrozenInputs(f.pool, f.reader)
			if err != nil {
				t.Fatal(err)
			}
			if _, err := frozen.Freeze(context.Background(), uuid.NewString(), f.cutoff); !errors.Is(err, ranker.ErrUnavailable) {
				t.Fatalf("freeze on a source that is not current: %v", err)
			}
		})
	}
}

// TestSourceGateCurrentSourceIsNeverSourceStale: whenever the shared
// definition calls the source current, the run completes and no candidate is
// excluded as source-stale for the age of the typed block's completion. The
// quiet-head and stall-window cases are the ones where the old per-candidate
// rule excluded every candidate.
func TestSourceGateCurrentSourceIsNeverSourceStale(t *testing.T) {
	f := newSourceGateFixture(t)
	for _, tc := range []struct {
		name  string
		state sourceGateState
		lag   int64
	}{
		{"fresh completion", sourceGateState{head: 200, completedAgo: 2 * time.Second, leaseIn: time.Minute}, 0},
		{"quiet head with an old completion", sourceGateState{head: 202, completedAgo: 10 * time.Minute, leaseIn: time.Minute}, 2},
		{"inside the stall window", sourceGateState{head: 210, completedAgo: 100 * time.Second, leaseIn: time.Minute}, 10},
		{"lag at the bound", sourceGateState{head: 200 + canonicalsource.DefaultMaxLagBlocks, completedAgo: 2 * time.Second, leaseIn: time.Minute}, canonicalsource.DefaultMaxLagBlocks},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f.seed(t, tc.state)
			in, err := f.read(t)
			if err != nil || !in.Complete || len(in.Candidates) != 2 || in.CutoffHeight != 200 {
				t.Fatalf("current source refused: complete=%t candidates=%d err=%v", in.Complete, len(in.Candidates), err)
			}
			if len(f.readings) != 1 || f.readings[0].State != canonicalsource.StateCurrent || f.readings[0].LagBlocks != tc.lag || f.readings[0].HeadHeight != tc.state.head {
				t.Fatalf("observed readings = %+v", f.readings)
			}
			for _, candidate := range in.Candidates {
				if candidate.SourceObservedAt != f.cutoff.Unix() {
					t.Fatalf("%s source observation = %d, want the cutoff %d", candidate.Pool.PoolAddress, candidate.SourceObservedAt, f.cutoff.Unix())
				}
			}
			run, err := ranker.ComputeRun(in, false)
			if err != nil {
				t.Fatal(err)
			}
			newest, err := ranker.ComputeRun(in, true)
			if err != nil {
				t.Fatal(err)
			}
			for _, snapshot := range append(run, newest...) {
				for _, exclusion := range snapshot.Exclusions() {
					if exclusion.Reason == "source-stale" {
						t.Fatalf("%s excluded %s as source-stale on a current source", snapshot.Category(), exclusion.Address)
					}
				}
			}
		})
	}
}

// TestStalledSourceKeepsLastList: lists published from a current source stay
// the category heads when the source then stalls; the refused runs publish
// nothing, and the retained heads read as stale once their freshness passes.
func TestStalledSourceKeepsLastList(t *testing.T) {
	f := newSourceGateFixture(t)
	ctx := context.Background()
	f.seed(t, sourceGateState{head: 200, completedAgo: 2 * time.Second, leaseIn: time.Minute})
	guard, err := queue.NewEpochGuard("recovery", 1, "fixture-loopback")
	if err != nil {
		t.Fatal(err)
	}
	publication, err := NewPublicationStore(f.pool, "ranking", guard)
	if err != nil {
		t.Fatal(err)
	}
	frozen, err := NewFrozenInputs(f.pool, f.reader)
	if err != nil {
		t.Fatal(err)
	}
	coordinator, err := ranker.NewCoordinator(frozen, publication)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := coordinator.Refresh(ctx, uuid.NewString(), f.cutoff, false); err != nil {
		t.Fatalf("heavy run on a current source: %v", err)
	}
	if _, err := coordinator.Refresh(ctx, uuid.NewString(), f.cutoff, true); err != nil {
		t.Fatalf("new run on a current source: %v", err)
	}
	before := map[string]ranker.Header{}
	for _, category := range ranker.Categories {
		head, err := publication.Current(ctx, category)
		if err != nil {
			t.Fatalf("%s head after the current run: %+v, %v", category, head, err)
		}
		before[category] = head
	}
	var outbox int
	if err := f.pool.QueryRow(ctx, `SELECT count(*) FROM ranking.publication_outbox`).Scan(&outbox); err != nil {
		t.Fatal(err)
	}
	// The indexer keeps observing the chain head but typed ingestion stops.
	f.seed(t, sourceGateState{head: 200 + canonicalsource.DefaultMaxLagBlocks + 50, completedAgo: 2 * time.Second, leaseIn: time.Minute})
	for _, newOnly := range []bool{false, true} {
		if _, err := coordinator.Refresh(ctx, uuid.NewString(), f.cutoff, newOnly); !errors.Is(err, ranker.ErrUnavailable) {
			t.Fatalf("run on a stalled source (new=%t) was not refused: %v", newOnly, err)
		}
	}
	var after int
	if err := f.pool.QueryRow(ctx, `SELECT count(*) FROM ranking.publication_outbox`).Scan(&after); err != nil {
		t.Fatal(err)
	}
	if after != outbox {
		t.Fatalf("refused runs published %d lists", after-outbox)
	}
	for _, category := range ranker.Categories {
		head, err := publication.Current(ctx, category)
		if err != nil || head.RunID != before[category].RunID || head.Total != before[category].Total {
			t.Fatalf("%s head changed on a stalled source: %+v, %v", category, head, err)
		}
		policy, _ := ranker.Policy(category)
		if head.Stale(f.cutoff) || !head.Stale(f.cutoff.Add(time.Duration(policy.FreshnessSeconds+1)*time.Second)) {
			t.Fatalf("%s retained head staleness is not bounded by its policy", category)
		}
	}
}

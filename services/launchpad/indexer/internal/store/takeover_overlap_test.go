package store

import (
	"context"
	"errors"
	"fmt"
	"math/rand"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/core/indexer/internal/internaltest"
	"github.com/jackc/pgx/v5/pgxpool"
)

const overlapHash = "0x" + "1111111111111111111111111111111111111111111111111111111111111111"

type overlapDB struct {
	old, next, observe  *pgxpool.Pool
	oldStore, nextStore *Store
}

func newOverlapDB(t *testing.T) *overlapDB {
	t.Helper()
	dsn, base := internaltest.NewPostgres(t)
	ddl, err := os.ReadFile(filepath.Join("..", "..", "..", "..", "..", "migrations", "60000.sql"))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := base.Exec(t.Context(), string(ddl)); err != nil {
		t.Fatal(err)
	}
	base.Close()
	open := func(name string) *pgxpool.Pool {
		cfg, err := pgxpool.ParseConfig(dsn)
		if err != nil {
			t.Fatal(err)
		}
		cfg.MaxConns = 2
		cfg.ConnConfig.RuntimeParams["application_name"] = name
		cfg.ConnConfig.RuntimeParams["search_path"] = "pg_catalog"
		pool, err := pgxpool.NewWithConfig(t.Context(), cfg)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(pool.Close)
		return pool
	}
	old, next, observe := open("overlap-old"), open("overlap-new"), open("overlap-observer")
	return &overlapDB{old: old, next: next, observe: observe, oldStore: New(old), nextStore: New(next)}
}

func overlapBatch(stream, owner, batchID, txHash string, previous, height int64, fence int64) CanonicalBatch {
	return CanonicalBatch{
		ChainID: 125, StreamID: stream, Owner: owner, BatchID: batchID, Fence: fence, PreviousHeight: previous,
		Blocks:  []BlockCompleteness{{Height: height, Hash: overlapHash, RawCount: 1, FetchComplete: true, RequiredDecodeComplete: true}},
		Records: []RawRecord{{TransactionHash: txHash, BlockHash: overlapHash, Emitter: "0x2222222222222222222222222222222222222222", Height: height, Data: []byte(`{}`)}},
		Outbox:  []OutboxIntent{{TransactionHash: txHash, Kind: "overlap", Payload: []byte(`{"owner":"` + owner + `"}`)}},
	}
}

func prepareOverlapStream(t *testing.T, db *overlapDB, stream string, previous int64) {
	t.Helper()
	if _, err := db.observe.Exec(t.Context(), `INSERT INTO indexer.indexer_ingest_watermarks VALUES(125,$1,$2,$2)`, stream, previous); err != nil {
		t.Fatal(err)
	}
}

func waitForAcquireLock(t *testing.T, db *overlapDB) {
	t.Helper()
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		var activity, locks int
		err := db.observe.QueryRow(t.Context(), `SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND application_name='overlap-new' AND wait_event_type='Lock'`).Scan(&activity)
		if err == nil {
			err = db.observe.QueryRow(t.Context(), `SELECT count(*) FROM pg_locks l JOIN pg_stat_activity a ON a.pid=l.pid WHERE a.application_name='overlap-new' AND NOT l.granted`).Scan(&locks)
		}
		if err == nil && activity > 0 && locks > 0 {
			t.Logf("new AcquireLease waiting: pg_stat_activity=%d pg_locks=%d", activity, locks)
			return
		}
		time.Sleep(5 * time.Millisecond)
	}
	t.Fatal("new AcquireLease was not observed waiting in pg_stat_activity/pg_locks")
}

func waitForLeaseWaiter(t *testing.T, db *overlapDB, application string) {
	t.Helper()
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		var waiting int
		err := db.observe.QueryRow(t.Context(), `SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND application_name=$1 AND wait_event_type='Lock'`, application).Scan(&waiting)
		if err == nil && waiting > 0 {
			t.Logf("%s lease operation waiting", application)
			return
		}
		time.Sleep(5 * time.Millisecond)
	}
	t.Fatalf("%s lease operation was not observed waiting", application)
}

func assertOverlapRows(t *testing.T, db *overlapDB, stream string, height int64, wantBatch string, wantCommits int64) {
	t.Helper()
	var watermark, commits, blocks, raw, outbox int64
	if err := db.observe.QueryRow(t.Context(), `SELECT raw_complete_height FROM indexer.indexer_ingest_watermarks WHERE chain_id=125 AND stream_id=$1`, stream).Scan(&watermark); err != nil {
		t.Fatal(err)
	}
	if err := db.observe.QueryRow(t.Context(), `SELECT count(*) FROM indexer.indexer_ingest_commits WHERE chain_id=125 AND stream_id=$1`, stream).Scan(&commits); err != nil {
		t.Fatal(err)
	}
	if err := db.observe.QueryRow(t.Context(), `SELECT count(*) FROM indexer.indexer_block_completeness WHERE chain_id=125 AND stream_id=$1 AND height=$2`, stream, height).Scan(&blocks); err != nil {
		t.Fatal(err)
	}
	if err := db.observe.QueryRow(t.Context(), `SELECT count(*) FROM indexer.indexer_raw_logs WHERE chain_id=125 AND height=$1`, height).Scan(&raw); err != nil {
		t.Fatal(err)
	}
	if err := db.observe.QueryRow(t.Context(), `SELECT count(*) FROM indexer.indexer_ingest_outbox o JOIN indexer.indexer_raw_logs r USING(chain_id,transaction_hash,log_index) WHERE r.height=$1`, height).Scan(&outbox); err != nil {
		t.Fatal(err)
	}
	var got string
	if err := db.observe.QueryRow(t.Context(), `SELECT batch_id FROM indexer.indexer_ingest_commits WHERE chain_id=125 AND stream_id=$1 AND last_complete_height=$2`, stream, height).Scan(&got); err != nil {
		t.Fatal(err)
	}
	if watermark != height || commits != wantCommits || blocks != 1 || raw != 1 || outbox != 1 || got != wantBatch {
		t.Fatalf("durable overlap rows watermark=%d commits=%d blocks=%d raw=%d outbox=%d batch=%q", watermark, commits, blocks, raw, outbox, got)
	}
}

// awaitOverlapEntry also observes the commit result. A lease can expire while
// the transaction is acquiring its initial share lock, so waiting only on the
// callback would leave the test hanging after a valid ErrFenced result.
func awaitOverlapEntry(t *testing.T, entered <-chan struct{}, done <-chan error, label string) (error, bool) {
	t.Helper()
	select {
	case <-entered:
		return nil, true
	default:
	}
	timer := time.NewTimer(3 * time.Second)
	defer timer.Stop()
	select {
	case <-entered:
		return nil, true
	case err := <-done:
		return err, false
	case <-timer.C:
		t.Fatalf("%s did not enter callback or return a commit result", label)
		return nil, false
	}
}

func TestTakeoverOverlapCases(t *testing.T) {
	db := newOverlapDB(t)
	t.Run("valid lease old finishes", func(t *testing.T) {
		stream := "overlap-valid"
		prepareOverlapStream(t, db, stream, 100)
		oldFence, err := db.oldStore.AcquireLease(t.Context(), 125, stream, "old", 5*time.Second)
		if err != nil {
			t.Fatal(err)
		}
		entered, release := make(chan struct{}), make(chan struct{})
		oldDone := make(chan error, 1)
		go func() {
			oldDone <- db.oldStore.CommitCanonical(t.Context(), overlapBatch(stream, "old", "old-101", "0x"+strings.Repeat("a", 64), 100, 101, oldFence), func(context.Context, *Store) error {
				close(entered)
				<-release
				return nil
			})
		}()
		if err, ok := awaitOverlapEntry(t, entered, oldDone, "valid old commit"); !ok {
			t.Fatalf("valid old commit returned before callback: %v", err)
		}
		nextDone := make(chan struct {
			fence int64
			err   error
		}, 1)
		go func() {
			f, e := db.nextStore.AcquireLease(t.Context(), 125, stream, "new", 5*time.Second)
			nextDone <- struct {
				fence int64
				err   error
			}{f, e}
		}()
		waitForAcquireLock(t, db)
		close(release)
		if err := <-oldDone; err != nil {
			t.Fatalf("old commit: %v", err)
		}
		if got := <-nextDone; !errors.Is(got.err, ErrFenced) {
			t.Fatalf("new takeover before lease ended: fence=%d err=%v", got.fence, got.err)
		}
		if err := db.oldStore.ReleaseLease(t.Context(), 125, stream, "old", oldFence); err != nil {
			t.Fatal(err)
		}
		newFence, err := db.nextStore.AcquireLease(t.Context(), 125, stream, "new", 5*time.Second)
		if err != nil {
			t.Fatal(err)
		}
		duplicate := overlapBatch(stream, "new", "new-101", "0x"+strings.Repeat("b", 64), 100, 101, newFence)
		if err := db.nextStore.CommitCanonical(t.Context(), duplicate, nil); !errors.Is(err, ErrWatermark) {
			t.Fatalf("duplicate H = %v, want ErrWatermark", err)
		}
		next := overlapBatch(stream, "new", "new-102", "0x"+strings.Repeat("c", 64), 101, 102, newFence)
		if err := db.nextStore.CommitCanonical(t.Context(), next, nil); err != nil {
			t.Fatal(err)
		}
		assertOverlapRows(t, db, stream, 102, "new-102", 2)
	})

	t.Run("expired lease fences old", func(t *testing.T) {
		stream := "overlap-expired"
		prepareOverlapStream(t, db, stream, 200)
		oldFence, err := db.oldStore.AcquireLease(t.Context(), 125, stream, "old", 20*time.Millisecond)
		if err != nil {
			t.Fatal(err)
		}
		entered, release := make(chan struct{}), make(chan struct{})
		oldDone := make(chan error, 1)
		go func() {
			oldDone <- db.oldStore.CommitCanonical(t.Context(), overlapBatch(stream, "old", "old-201", "0x"+strings.Repeat("d", 64), 200, 201, oldFence), func(context.Context, *Store) error {
				close(entered)
				<-release
				return nil
			})
		}()
		oldErr, enteredOK := awaitOverlapEntry(t, entered, oldDone, "expired old commit")
		if !enteredOK {
			if !errors.Is(oldErr, ErrFenced) {
				t.Fatalf("expired old commit returned before callback: %v", oldErr)
			}
			t.Logf("expired old commit returned before callback: %v (expected lease expiry)", oldErr)
		}
		nextDone := make(chan struct {
			fence int64
			err   error
		}, 1)
		go func() {
			f, e := db.nextStore.AcquireLease(t.Context(), 125, stream, "new", 5*time.Second)
			nextDone <- struct {
				fence int64
				err   error
			}{f, e}
		}()
		if enteredOK {
			waitForAcquireLock(t, db)
			time.Sleep(40 * time.Millisecond)
			close(release)
			oldErr = <-oldDone
		}
		if !errors.Is(oldErr, ErrFenced) {
			t.Fatalf("expired old commit = %v, want ErrFenced", oldErr)
		}
		got := <-nextDone
		if got.err != nil {
			t.Fatalf("new takeover = %v", got.err)
		}
		if err := db.nextStore.CommitCanonical(t.Context(), overlapBatch(stream, "new", "new-201", "0x"+strings.Repeat("e", 64), 200, 201, got.fence), nil); err != nil {
			t.Fatal(err)
		}
		assertOverlapRows(t, db, stream, 201, "new-201", 1)
	})

	t.Run("cancelled old rolls back", func(t *testing.T) {
		stream := "overlap-cancel"
		prepareOverlapStream(t, db, stream, 300)
		oldFence, err := db.oldStore.AcquireLease(t.Context(), 125, stream, "old", 5*time.Second)
		if err != nil {
			t.Fatal(err)
		}
		oldCtx, cancel := context.WithCancel(t.Context())
		entered := make(chan struct{})
		oldDone := make(chan error, 1)
		go func() {
			oldDone <- db.oldStore.CommitCanonical(oldCtx, overlapBatch(stream, "old", "old-301", "0x"+strings.Repeat("f", 64), 300, 301, oldFence), func(ctx context.Context, _ *Store) error {
				close(entered)
				<-ctx.Done()
				return ctx.Err()
			})
		}()
		if err, ok := awaitOverlapEntry(t, entered, oldDone, "cancelled old commit"); !ok {
			t.Fatalf("cancelled old commit returned before callback: %v", err)
		}
		cancel()
		if err := <-oldDone; err == nil {
			t.Fatal("cancelled old commit unexpectedly succeeded")
		}
		if err := db.oldStore.ReleaseLease(t.Context(), 125, stream, "old", oldFence); err != nil {
			t.Fatal(err)
		}
		newFence, err := db.nextStore.AcquireLease(t.Context(), 125, stream, "new", 5*time.Second)
		if err != nil {
			t.Fatal(err)
		}
		if err := db.nextStore.CommitCanonical(t.Context(), overlapBatch(stream, "new", "new-301", "0x"+strings.Repeat("1", 64), 300, 301, newFence), nil); err != nil {
			t.Fatal(err)
		}
		assertOverlapRows(t, db, stream, 301, "new-301", 1)
	})

	for _, releaseFirst := range []bool{true, false} {
		name := "acquire-first"
		if releaseFirst {
			name = "release-first"
		}
		t.Run("release and acquire queue behind block "+name, func(t *testing.T) {
			stream := "overlap-release-" + name
			prepareOverlapStream(t, db, stream, 400)
			oldFence, err := db.oldStore.AcquireLease(t.Context(), 125, stream, "old", 5*time.Second)
			if err != nil {
				t.Fatal(err)
			}
			entered, release := make(chan struct{}), make(chan struct{})
			oldDone := make(chan error, 1)
			go func() {
				oldDone <- db.oldStore.CommitCanonical(t.Context(), overlapBatch(stream, "old", "old-401", "0x"+strings.Repeat("2", 64), 400, 401, oldFence), func(context.Context, *Store) error {
					close(entered)
					<-release
					return nil
				})
			}()
			if err, ok := awaitOverlapEntry(t, entered, oldDone, "queued old commit"); !ok {
				t.Fatalf("queued old commit returned before callback: %v", err)
			}
			releaseDone := make(chan error, 1)
			newDone := make(chan struct {
				fence int64
				err   error
			}, 1)
			startAcquire := func() {
				go func() {
					f, e := db.nextStore.AcquireLease(t.Context(), 125, stream, "new", 5*time.Second)
					newDone <- struct {
						fence int64
						err   error
					}{f, e}
				}()
			}
			startRelease := func() {
				go func() { releaseDone <- db.oldStore.ReleaseLease(t.Context(), 125, stream, "old", oldFence) }()
			}
			if releaseFirst {
				startRelease()
				waitForLeaseWaiter(t, db, "overlap-old")
				startAcquire()
			} else {
				startAcquire()
				waitForAcquireLock(t, db)
				startRelease()
			}
			close(release)
			if err := <-oldDone; err != nil {
				t.Fatal(err)
			}
			if err := <-releaseDone; err != nil {
				t.Fatal(err)
			}
			got := <-newDone
			if got.err != nil && !errors.Is(got.err, ErrFenced) {
				t.Fatalf("queued new acquire = %v", got.err)
			}
			newFence := got.fence
			if errors.Is(got.err, ErrFenced) {
				var err error
				newFence, err = db.nextStore.AcquireLease(t.Context(), 125, stream, "new", 5*time.Second)
				if err != nil {
					t.Fatal(err)
				}
			}
			if newFence <= oldFence {
				t.Fatalf("new fence=%d old fence=%d", newFence, oldFence)
			}
			assertOverlapRows(t, db, stream, 401, "old-401", 1)
			if err := db.nextStore.CommitCanonical(t.Context(), overlapBatch(stream, "new", "new-401", "0x"+strings.Repeat("3", 64), 400, 401, newFence), nil); !errors.Is(err, ErrWatermark) {
				t.Fatalf("duplicate H = %v, want ErrWatermark", err)
			}
			if err := db.nextStore.CommitCanonical(t.Context(), overlapBatch(stream, "new", "new-402", "0x"+strings.Repeat("4", 64), 401, 402, newFence), nil); err != nil {
				t.Fatal(err)
			}
			assertOverlapRows(t, db, stream, 402, "new-402", 2)
			t.Logf("queue order=%s", name)
		})
	}
}

func TestCommitCanonicalRejectsOldFenceAfterSameOwnerReacquires(t *testing.T) {
	db := newOverlapDB(t)
	stream := "overlap-same-owner-fence"
	const previous = int64(500)
	prepareOverlapStream(t, db, stream, previous)
	oldFence, err := db.oldStore.AcquireLease(t.Context(), 125, stream, "same-owner", 20*time.Millisecond)
	if err != nil {
		t.Fatal(err)
	}
	var expires time.Time
	if err := db.observe.QueryRow(t.Context(), `SELECT expires_at FROM indexer.indexer_ingest_leases WHERE chain_id=125 AND stream_id=$1`, stream).Scan(&expires); err != nil {
		t.Fatal(err)
	}
	if delay := time.Until(expires); delay > 0 {
		time.Sleep(delay + 5*time.Millisecond)
	}
	newFence, err := db.nextStore.AcquireLease(t.Context(), 125, stream, "same-owner", 5*time.Second)
	if err != nil {
		t.Fatal(err)
	}
	if newFence <= oldFence {
		t.Fatalf("reacquired fence=%d old fence=%d", newFence, oldFence)
	}
	stale := overlapBatch(stream, "same-owner", "stale-fence-501", "0x"+strings.Repeat("9", 64), previous, previous+1, oldFence)
	if err := db.oldStore.CommitCanonical(t.Context(), stale, nil); !errors.Is(err, ErrFenced) {
		t.Fatalf("stale fence commit=%v, want ErrFenced", err)
	}
	var watermark, commits, blocks, raw, outbox int64
	if err := db.observe.QueryRow(t.Context(), `SELECT raw_complete_height FROM indexer.indexer_ingest_watermarks WHERE chain_id=125 AND stream_id=$1`, stream).Scan(&watermark); err != nil {
		t.Fatal(err)
	}
	if err := db.observe.QueryRow(t.Context(), `SELECT count(*) FROM indexer.indexer_ingest_commits WHERE chain_id=125 AND stream_id=$1`, stream).Scan(&commits); err != nil {
		t.Fatal(err)
	}
	if err := db.observe.QueryRow(t.Context(), `SELECT count(*) FROM indexer.indexer_block_completeness WHERE chain_id=125 AND stream_id=$1`, stream).Scan(&blocks); err != nil {
		t.Fatal(err)
	}
	if err := db.observe.QueryRow(t.Context(), `SELECT count(*) FROM indexer.indexer_raw_logs WHERE chain_id=125`).Scan(&raw); err != nil {
		t.Fatal(err)
	}
	if err := db.observe.QueryRow(t.Context(), `SELECT count(*) FROM indexer.indexer_ingest_outbox WHERE chain_id=125`).Scan(&outbox); err != nil {
		t.Fatal(err)
	}
	if watermark != previous || commits != 0 || blocks != 0 || raw != 0 || outbox != 0 {
		t.Fatalf("stale fence left durable rows watermark=%d commits=%d blocks=%d raw=%d outbox=%d", watermark, commits, blocks, raw, outbox)
	}
}

func TestTakeoverOverlapManyRounds(t *testing.T) {
	db := newOverlapDB(t)
	const seed int64 = 20261223
	rng := rand.New(rand.NewSource(seed))
	var oldWins, newWins, neither, retries int
	t.Logf("overlap seed=%d rounds=%d", seed, 200)
	for round := 0; round < 200; round++ {
		stream := fmt.Sprintf("overlap-round-%03d", round)
		previous := int64(1000 + round)
		prepareOverlapStream(t, db, stream, previous)
		ttl := 300 * time.Millisecond
		offset := time.Duration(rng.Intn(21)-10) * time.Millisecond
		oldFence, err := db.oldStore.AcquireLease(t.Context(), 125, stream, "old", ttl)
		if err != nil {
			t.Fatal(err)
		}
		var expires time.Time
		if err := db.observe.QueryRow(t.Context(), `SELECT expires_at FROM indexer.indexer_ingest_leases WHERE chain_id=125 AND stream_id=$1`, stream).Scan(&expires); err != nil {
			t.Fatal(err)
		}
		entered := make(chan struct{})
		oldDone := make(chan error, 1)
		go func() {
			oldDone <- db.oldStore.CommitCanonical(t.Context(), overlapBatch(stream, "old", fmt.Sprintf("old-%d", round), fmt.Sprintf("0x%064x", 100000+round*2), previous, previous+1, oldFence), func(ctx context.Context, txStore *Store) error {
				close(entered)
				if delay := time.Until(expires.Add(offset)); delay > 0 {
					time.Sleep(delay)
				}
				return nil
			})
		}()
		newDone := make(chan struct {
			fence int64
			err   error
		}, 1)
		go func() {
			f, e := db.nextStore.AcquireLease(t.Context(), 125, stream, "new", 5*time.Second)
			newDone <- struct {
				fence int64
				err   error
			}{f, e}
		}()
		oldErr, enteredOK := awaitOverlapEntry(t, entered, oldDone, fmt.Sprintf("round %d old commit", round))
		if !enteredOK {
			if !errors.Is(oldErr, ErrFenced) {
				t.Fatalf("round %d old commit returned before callback: %v", round, oldErr)
			}
			t.Logf("round %d old refused before callback: %v (lease expired before callback)", round, oldErr)
		}
		if enteredOK {
			oldErr = <-oldDone
		}
		got := <-newDone
		if oldErr == nil {
			oldWins++
			newFence := got.fence
			if errors.Is(got.err, ErrFenced) {
				if err := db.oldStore.ReleaseLease(t.Context(), 125, stream, "old", oldFence); err != nil {
					t.Fatal(err)
				}
				var err error
				newFence, err = db.nextStore.AcquireLease(t.Context(), 125, stream, "new", 5*time.Second)
				if err != nil {
					t.Fatal(err)
				}
			} else if got.err != nil {
				t.Fatalf("round %d new acquire = %v", round, got.err)
			}
			if err := db.nextStore.CommitCanonical(t.Context(), overlapBatch(stream, "new", fmt.Sprintf("new-duplicate-%d", round), fmt.Sprintf("0x%064x", 200000+round*2), previous, previous+1, newFence), nil); !errors.Is(err, ErrWatermark) {
				t.Fatalf("round %d duplicate = %v", round, err)
			}
		} else {
			if !errors.Is(oldErr, ErrFenced) {
				t.Fatalf("round %d old commit = %v", round, oldErr)
			}
			if got.err != nil {
				retries++
				time.Sleep(2 * time.Millisecond)
				got.fence, got.err = db.nextStore.AcquireLease(t.Context(), 125, stream, "new", 5*time.Second)
			}
			if got.err != nil {
				t.Fatal(got.err)
			}
			if err := db.nextStore.CommitCanonical(t.Context(), overlapBatch(stream, "new", fmt.Sprintf("new-%d", round), fmt.Sprintf("0x%064x", 300000+round*2), previous, previous+1, got.fence), nil); err != nil {
				t.Fatal(err)
			}
			newWins++
		}
		var count int
		if err := db.observe.QueryRow(t.Context(), `SELECT count(*) FROM indexer.indexer_ingest_commits WHERE chain_id=125 AND stream_id=$1 AND last_complete_height=$2`, stream, previous+1).Scan(&count); err != nil {
			t.Fatal(err)
		}
		if count != 1 {
			t.Fatalf("round %d commit count=%d", round, count)
		}
	}
	t.Logf("overlap counts old_won=%d new_won=%d neither=%d retries=%d", oldWins, newWins, neither, retries)
	if oldWins < 20 || newWins < 20 {
		t.Fatalf("unbalanced overlap rounds old=%d new=%d neither=%d", oldWins, newWins, neither)
	}
}

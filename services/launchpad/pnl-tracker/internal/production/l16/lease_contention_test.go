package l16

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Trace from sending the first lock statement to receiving COMMIT/ROLLBACK.
// This includes the round trips and any lock wait, so overestimates hold time.
type leaseTrace struct {
	start     time.Time
	longest   time.Duration
	finishing bool
}

func (l *leaseTrace) TraceQueryStart(ctx context.Context, _ *pgx.Conn, data pgx.TraceQueryStartData) context.Context {
	if strings.Contains(data.SQL, "indexer.lock_ingest_lease_v1") && l.start.IsZero() {
		l.start = time.Now()
	}
	l.finishing = data.SQL == "commit" || data.SQL == "rollback"
	return ctx
}
func (l *leaseTrace) TraceQueryEnd(context.Context, *pgx.Conn, pgx.TraceQueryEndData) {
	if l.finishing && !l.start.IsZero() {
		l.longest = max(l.longest, time.Since(l.start))
		l.start = time.Time{}
	}
}

func leaseFixture(t *testing.T, pairs int, delay time.Duration) (*realMarketStage, realMarketAuthorities, *leaseTrace, *atomic.Int64) {
	t.Helper()
	ctx := t.Context()
	s := loadRealMarketStage(t, ctx, "creation")
	cfg := s.runtime.Config()
	trace := new(leaseTrace)
	cfg.ConnConfig.Tracer = trace
	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	s.runtime = pool
	// The creator is already a candidate.
	if _, err = s.admin.Exec(ctx, `INSERT INTO pnl.inventory_l16_live_owners_v1(wallet,account_id,session_id,auth_epoch,proof_at,expires_at) SELECT '0x'||lpad(to_hex(i),40,'0'),'account','session',1,now(),now()+interval '1 hour' FROM generate_series(1,$1::int) i`, pairs-1); err != nil {
		t.Fatal(err)
	}
	origin := coordinatorReplayRecordedRPC(t)
	calls := new(atomic.Int64)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		if delay < 0 {
			io.Copy(io.Discard, r.Body)
			<-r.Context().Done()
			return
		}
		select {
		case <-r.Context().Done():
			return
		case <-time.After(delay):
		}
		resp, e := http.Post(origin, "application/json", r.Body)
		if e != nil {
			t.Error(e)
			return
		}
		defer resp.Body.Close()
		io.Copy(w, resp.Body)
	}))
	t.Cleanup(server.Close)
	t.Setenv("L16_BASELINE_RPC", server.URL)
	t.Setenv("L16_SECOND_RPC", server.URL+"/archive")
	return s, realMarketBaselineRuntime(t, ctx, s), trace, calls
}

func TestCaptureAttestationBytes(t *testing.T) {
	s, rt, _, _ := leaseFixture(t, 1, 0)
	digest, err := rt.primary.Capture(t.Context(), realMarketCreator, realMarketToken)
	if err != nil {
		t.Fatal(err)
	}
	var raw []byte
	if err = s.admin.QueryRow(t.Context(), "SELECT attestation FROM pnl.inventory_l16_baselines WHERE baseline_digest=$1", string(digest)).Scan(&raw); err != nil {
		t.Fatal(err)
	}
	// Captured from 2e4e6ea1 using the same historical RPC transcript.
	const expected = `{"ConsumerID":"pnl","Generation":"g1","Partition":"125:0x1dae78b53c9f39930a2ff2b6b7aac12ec75fb154:0x0f92fdd087c96dd3413ef98646b94d0d986192fa","Wallet":"0x1dae78b53c9f39930a2ff2b6b7aac12ec75fb154","Token":"0x0f92fdd087c96dd3413ef98646b94d0d986192fa","CreationHeight":33963716,"CreationBlockHash":"0x81a18d822e327fbcbfe2be91b7f666bfa043016cb0e3f094c5bbabe91f9d192b","Pool":"0xce20da50f92d21d8bee497910c782e9aa25b6263","SourceStream":"chain125-canonical","SourceOwner":"indexer-test","SourceEpoch":1,"MovementDigest":"2b253175a60e90a650731e50b418c22b7f09be902c3a252809a4cb0f18ddf199","ObservedBalanceRaw":"0","CodeSHA256":"e795d8ed8bb8d779aeeca39d4324b76aa308b1fb72b8e9a188431ff9bb4dc8e2"}`
	if string(raw) != expected {
		t.Fatalf("digest=%s raw=%s", digest, raw)
	}
}

type probeCount struct {
	attempts, failures int
	first              error
}

// Mirror store/canonical.go RenewLease and the lease and watermark part of
// CommitCanonical. Recommit the recorded frontier to keep the fixture fixed.
func indexerProbe(ctx context.Context, pool *pgxpool.Pool, heartbeat bool, done chan<- probeCount) {
	var count probeCount
	defer func() { done <- count }()
	interval := 100 * time.Millisecond
	if heartbeat {
		interval = 10 * time.Second
	}
	ticker := time.NewTicker(interval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
		err := pgx.BeginFunc(ctx, pool, func(tx pgx.Tx) error {
			if _, err := tx.Exec(ctx, "SET LOCAL lock_timeout='100ms'; SET LOCAL statement_timeout='350ms'"); err != nil {
				return err
			}
			if heartbeat {
				tag, err := tx.Exec(ctx, `UPDATE indexer.indexer_ingest_leases SET expires_at=clock_timestamp()+interval '30 seconds',last_heartbeat_at=clock_timestamp() WHERE chain_id=125 AND stream_id=$1 AND owner_instance=$2 AND fence_token=1 AND expires_at>clock_timestamp()`, realMarketStream, realIndexerOwner)
				if err == nil && tag.RowsAffected() != 1 {
					return errors.New("lost heartbeat fence")
				}
				return err
			}
			var fence int64
			if err := tx.QueryRow(ctx, `SELECT fence_token FROM indexer.indexer_ingest_leases WHERE chain_id=125 AND stream_id=$1 AND owner_instance=$2 AND expires_at>clock_timestamp() FOR UPDATE`, realMarketStream, realIndexerOwner).Scan(&fence); err != nil {
				return err
			}
			if fence != 1 {
				return fmt.Errorf("fence moved to %d", fence)
			}
			tag, err := tx.Exec(ctx, `UPDATE indexer.indexer_ingest_watermarks SET raw_complete_height=$2,typed_complete_height=$2 WHERE chain_id=125 AND stream_id=$1 AND raw_complete_height=$2 AND typed_complete_height=$2 AND EXISTS(SELECT 1 FROM indexer.indexer_ingest_leases WHERE chain_id=125 AND stream_id=$1 AND fence_token=1 AND owner_instance=$3 AND expires_at>clock_timestamp())`, realMarketStream, 33963716, realIndexerOwner)
			if err == nil && tag.RowsAffected() != 1 {
				return errors.New("lost commit fence")
			}
			return err
		})
		if ctx.Err() != nil {
			return
		}
		count.attempts++
		if err != nil {
			count.failures++
			if count.first == nil {
				count.first = err
			}
		}
	}
}

func TestBaselineLeaseContention(t *testing.T) {
	if os.Getenv("L16_SLOW_LEASE_TEST") == "" {
		t.Skip("set L16_SLOW_LEASE_TEST=1 for the six-minute contention run")
	}
	for _, tc := range []struct {
		name         string
		delay, limit time.Duration
		want         int
	}{{"never", -1, 12 * time.Second, 0}, {"slow", 900 * time.Millisecond, 8 * time.Minute, 50}} {
		t.Run(tc.name, func(t *testing.T) {
			s, rt, trace, calls := leaseFixture(t, 50, tc.delay)
			ctx, cancel := context.WithTimeout(t.Context(), tc.limit)
			defer cancel()
			beats, commits := make(chan probeCount, 1), make(chan probeCount, 1)
			// As in processor.Run, renewal and commit share a single writer.
			// Independent tickers must not contend with each other.
			cfg := s.indexer.Config()
			cfg.MaxConns = 1
			writer, e := pgxpool.NewWithConfig(ctx, cfg)
			if e != nil {
				t.Fatal(e)
			}
			defer writer.Close()
			go indexerProbe(ctx, writer, true, beats)
			go indexerProbe(ctx, writer, false, commits)
			var issued int
			var err error
			for issued < 50 && ctx.Err() == nil {
				var n int
				n, err = rt.ahead.RunOnce(ctx)
				issued += n
				if err != nil {
					break
				}
				// Yielding to a concurrent indexer commit can leave a whole
				// pass empty. Keep ticking until the deferred pair is due.
				if issued < tc.want {
					select {
					case <-ctx.Done():
					case <-time.After(250 * time.Millisecond):
					}
				}
			}
			cancel()
			b, c := <-beats, <-commits
			var rows, fence int
			if e := s.admin.QueryRow(t.Context(), `SELECT (SELECT count(*) FROM pnl.inventory_l16_baselines),fence_token FROM indexer.indexer_ingest_leases`).Scan(&rows, &fence); e != nil {
				t.Fatal(e)
			}
			t.Logf("issued=%d rows=%d calls=%d maxLock=%s heartbeat=%d/%d failed (%v) commit=%d/%d failed (%v) fence=%d drain=%v", issued, rows, calls.Load(), trace.longest, b.failures, b.attempts, b.first, c.failures, c.attempts, c.first, fence, err)
			if issued != tc.want || rows != tc.want || calls.Load() == 0 || b.attempts == 0 || c.attempts == 0 || b.failures+c.failures != 0 || fence != 1 || trace.longest >= 100*time.Millisecond || tc.want > 0 && (err != nil || trace.longest == 0) {
				t.Fail()
			}
		})
	}
}

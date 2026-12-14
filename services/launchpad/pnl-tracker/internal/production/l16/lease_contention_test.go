package l16

import (
	"bufio"
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/shared/db/production/coordinatortest"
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

// Run inside the indexer package through the same test overlay as the local
// chain fixture. The pipe controls start/stop without touching the lease.
func startLeaseWriter(t *testing.T, s *realMarketStage, hostile bool) func() {
	t.Helper()
	ctx, cancel := context.WithTimeout(t.Context(), 10*time.Minute)
	t.Cleanup(cancel)
	root := coordinatortest.RepositoryRoot(t)
	binary := localCanonicalProducer.load(t, "canonical producer", func() (string, error) {
		return buildLocalCanonicalProducer(ctx, root, os.Environ())
	})
	cmd := exec.CommandContext(ctx, binary, "-test.v", "-test.run=^TestPnlLeaseWriter$")
	cmd.Env = append(os.Environ(), "L16_WRITER_DSN="+s.db.Runtimes["indexer_runtime"].DSN)
	cmd.Stderr = os.Stderr
	input, err := cmd.StdinPipe()
	if err != nil {
		t.Fatal(err)
	}
	output, err := cmd.StdoutPipe()
	if err != nil {
		t.Fatal(err)
	}
	if err = cmd.Start(); err != nil {
		t.Fatal(err)
	}
	lines := bufio.NewScanner(output)
	waitFor := func(message string) {
		for lines.Scan() {
			t.Log(lines.Text())
			if lines.Text() == message {
				return
			}
		}
		t.Fatalf("writer exited before %q: %v", message, lines.Err())
	}
	stop := sync.OnceFunc(func() {
		input.Close()
		for lines.Scan() {
			t.Log(lines.Text())
		}
		if err := cmd.Wait(); err != nil {
			t.Error(err)
		}
	})
	t.Cleanup(stop)
	waitFor("writer ready")
	if hostile {
		tx, err := s.runtime.Begin(ctx)
		if err != nil {
			t.Fatal(err)
		}
		defer inventoryRollback(tx)
		a := &BaselineAuthority{sourceStream: realMarketStream}
		if err = a.fenceSourceLease(ctx, tx, realIndexerOwner, 1); err != nil {
			t.Fatal(err)
		}
		start := time.Now()
		if _, err = input.Write([]byte("h")); err != nil {
			t.Fatal(err)
		}
		waitFor("renewal succeeded")
		time.Sleep(5 * time.Second)
		if err = tx.Commit(ctx); err != nil {
			t.Fatal(err)
		}
		t.Logf("consumer committed after %s", time.Since(start))
	} else if _, err = input.Write([]byte("n")); err != nil {
		t.Fatal(err)
	}
	return stop
}

func TestBaselineDescheduledConsumer(t *testing.T) {
	s, _, _, _ := leaseFixture(t, 1, 0)
	stop := startLeaseWriter(t, s, true)
	// The next heartbeat must retain the original fence. Five seconds of
	// the ten-second renewal interval elapsed during the consumer pause.
	// Allow for scheduling and the round trip after the heartbeat is due.
	ctx, cancel := context.WithTimeout(t.Context(), 10*time.Second)
	defer cancel()
	for {
		var renewed bool
		if err := s.admin.QueryRow(ctx, `SELECT fence_token=1 AND last_heartbeat_at>clock_timestamp()-interval '1 second' FROM indexer.indexer_ingest_leases`).Scan(&renewed); err != nil {
			t.Fatal(err)
		}
		if renewed {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	stop()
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
			stop := startLeaseWriter(t, s, false)
			ctx, cancel := context.WithTimeout(t.Context(), tc.limit)
			defer cancel()
			var issued int
			var err error
			for issued < 50 && ctx.Err() == nil {
				var n int
				n, err = rt.ahead.RunOnce(ctx)
				issued += n
				if err != nil {
					break
				}
				// Yielding to a concurrent renewal can leave a whole
				// pass empty. Keep ticking until the deferred pair is due.
				if issued < tc.want {
					select {
					case <-ctx.Done():
					case <-time.After(250 * time.Millisecond):
					}
				}
			}
			cancel()
			stop()
			var rows, fence int
			if e := s.admin.QueryRow(t.Context(), `SELECT (SELECT count(*) FROM pnl.inventory_l16_baselines),fence_token FROM indexer.indexer_ingest_leases`).Scan(&rows, &fence); e != nil {
				t.Fatal(e)
			}
			t.Logf("issued=%d rows=%d calls=%d maxLock=%s fence=%d drain=%v", issued, rows, calls.Load(), trace.longest, fence, err)
			if issued != tc.want || rows != tc.want || calls.Load() == 0 || fence != 1 || trace.longest != 0 || tc.want > 0 && err != nil {
				t.Fail()
			}
		})
	}
}

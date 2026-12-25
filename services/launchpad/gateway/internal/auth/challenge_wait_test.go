package auth

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"errors"
	"fmt"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

func interactiveChallenges(t *testing.T) *identityHTTPFixture {
	t.Helper()
	f := ownerHTTPFixture(t)
	cfg := f.pool.Config()
	cfg.ConnConfig.RuntimeParams["lock_timeout"] = "100ms"
	cfg.ConnConfig.RuntimeParams["statement_timeout"] = "350ms"
	pool, err := pgxpool.NewWithConfig(f.ctx, cfg)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	f.s.pool = pool
	checkInteractiveLimits(t, f)
	return f
}

func checkInteractiveLimits(t *testing.T, f *identityHTTPFixture) {
	t.Helper()
	var lock, statement string
	if err := f.s.pool.QueryRow(f.ctx, "SELECT current_setting('lock_timeout'), current_setting('statement_timeout')").Scan(&lock, &statement); err != nil {
		t.Fatal(err)
	}
	size := f.s.pool.Stat().MaxConns()
	t.Logf("pool=%d lock=%s statement=%s", size, lock, statement)
	if size != 8 || lock != "100ms" || statement != "350ms" {
		t.Fatal("unexpected Interactive limits")
	}
}

// Hold the exact IP counter for the loopback HTTP client in an independent transaction.
func holdChallengeIP(t *testing.T, f *identityHTTPFixture) pgx.Tx {
	t.Helper()
	tx, err := f.pool.Begin(f.ctx)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = tx.Rollback(f.ctx) })
	mac := hmac.New(sha256.New, f.s.limiterKey)
	mac.Write([]byte("ip:127.0.0.1"))
	if _, err = tx.Exec(f.ctx, "INSERT INTO identity_limits(key_hash,window_at,requests) VALUES($1,clock_timestamp(),1)", mac.Sum(nil)); err != nil {
		t.Fatal(err)
	}
	return tx
}

func TestChallengeWaitHeldIP(t *testing.T) {
	f := interactiveChallenges(t)
	tx := holdChallengeIP(t, f)
	released := make(chan error, 1)
	time.AfterFunc(1500*time.Millisecond, func() { released <- tx.Commit(f.ctx) })
	start := time.Now()
	status, _, _ := f.request(t, "POST", "/v2/auth/challenges", "", uuid.NewString(), ChallengeRequest{f.wallet, "https://kindle.test"})
	elapsed := time.Since(start)
	t.Logf("held=1500ms status=%d elapsed=%v", status, elapsed)
	if err := <-released; err != nil {
		t.Fatal(err)
	}
	if status != 201 || elapsed < 1500*time.Millisecond || elapsed >= 3*time.Second {
		t.Fatal("expected successful challenge after holder committed")
	}
	checkInteractiveLimits(t, f)
}

func TestChallengeWaitBurst(t *testing.T) {
	for _, tc := range []struct {
		name               string
		requests, accepted int
		sameWallet, slow   bool
	}{
		{"slow", 20, 20, false, true},
		{"ip", 31, 30, false, false},
		{"wallet", 11, 10, true, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := interactiveChallenges(t)
			var token string
			if tc.slow {
				credentials, _ := f.loginHTTP(t)
				token = credentials.AccessToken
				_, err := f.pool.Exec(f.ctx, `CREATE FUNCTION slow_challenge() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM pg_sleep(0.1); RETURN NEW; END $$;
                CREATE TRIGGER slow_challenge BEFORE INSERT ON identity_challenges FOR EACH ROW EXECUTE FUNCTION slow_challenge()`)
				if err != nil {
					t.Fatal(err)
				}
			}
			start := make(chan struct{})
			statuses := make(chan int, tc.requests)
			var ready sync.WaitGroup
			ready.Add(tc.requests)
			for i := range tc.requests {
				wallet := fmt.Sprintf("0x%040x", i+1)
				if tc.sameWallet {
					wallet = f.wallet
				}
				go func() {
					status := 0
					defer func() { statuses <- status }()
					ready.Done()
					<-start
					status, _, _ = f.request(t, "POST", "/v2/auth/challenges", "", uuid.NewString(), ChallengeRequest{wallet, "https://kindle.test"})
				}()
			}
			ready.Wait()
			begin := time.Now()
			close(start)
			if tc.slow {
				for len(f.s.admission) < tc.requests && time.Since(begin) < time.Second {
					time.Sleep(time.Millisecond)
				}
				active := len(f.s.admission)
				acquired := f.s.pool.Stat().AcquiredConns()
				readStart := time.Now()
				status, _, _ := f.request(t, "GET", "/v2/auth/sessions", token, "", nil)
				readTime := time.Since(readStart)
				t.Logf("concurrent=%d acquired=%d sessions=%d elapsed=%v", active, acquired, status, readTime)
				if active < 2 || acquired >= 8 || status != 200 || readTime >= time.Second {
					t.Error("session read did not get pool headroom")
				}
			}
			counts := map[int]int{}
			for range tc.requests {
				counts[<-statuses]++
			}
			t.Logf("responses=%v elapsed=%v", counts, time.Since(begin))
			if counts[201] != tc.accepted || counts[429] != tc.requests-tc.accepted {
				t.Error("unexpected response counts")
			}
			var challenges, requests, total, keys int
			if err := f.pool.QueryRow(f.ctx, `SELECT (SELECT count(*) FROM identity_challenges WHERE consumed_at IS NULL), (SELECT count(*) FROM identity_challenge_requests), sum(requests), count(*) FROM identity_limits`).Scan(&challenges, &requests, &total, &keys); err != nil {
				t.Fatal(err)
			}
			wantKeys, wantTotal := tc.accepted+1, 2*tc.accepted
			if tc.sameWallet {
				wantKeys = 2
			}
			if tc.slow {
				wantKeys++
				wantTotal += 2
			} // the authenticated reader
			t.Logf("pending=%d requests=%d increments=%d keys=%d", challenges, requests, total, keys)
			if challenges != tc.accepted || requests != tc.accepted || total != wantTotal || keys != wantKeys {
				t.Error("counter, request or challenge rows differ from successful issues")
			}
			checkInteractiveLimits(t, f)
		})
	}
}

func TestChallengeWaitTimeout(t *testing.T) {
	f := interactiveChallenges(t)
	holdChallengeIP(t, f)
	logs := captureChallengeLogs(t)
	start := time.Now()
	status, body, _ := f.request(t, "POST", "/v2/auth/challenges", "", uuid.NewString(), ChallengeRequest{f.wallet, "https://kindle.test"})
	elapsed := time.Since(start)
	t.Logf("status=%d elapsed=%v", status, elapsed)
	if status != 503 || elapsed < challengeBudget || elapsed >= challengeBudget+time.Second || !bytes.Contains(body, []byte("DEPENDENCY_UNAVAILABLE")) {
		t.Fatal("expected bounded failure")
	}
	if strings.Count(logs.String(), "identity challenge unavailable") != 1 || !strings.Contains(logs.String(), `"class":"lock_wait"`) || !strings.Contains(logs.String(), `"sqlstate":"55P03"`) || strings.Contains(logs.String(), f.wallet) || strings.Contains(logs.String(), "127.0.0.1") || strings.Contains(logs.String(), "identity_limits") {
		t.Error("wrong or unsafe failure log")
	}
	var rows int
	if err := f.pool.QueryRow(f.ctx, `SELECT (SELECT count(*) FROM identity_challenges)+(SELECT count(*) FROM identity_challenge_requests)+(SELECT count(*) FROM identity_limits)`).Scan(&rows); err != nil || rows != 0 {
		t.Fatalf("visible rows=%d err=%v", rows, err)
	}
	t.Log("one lock_wait 55P03, zero rows")
}

func TestChallengeWaitCancellation(t *testing.T) {
	f := interactiveChallenges(t)
	holdChallengeIP(t, f)
	ctx, cancel := context.WithTimeout(f.ctx, 250*time.Millisecond)
	defer cancel()
	start := time.Now()
	_, err := f.s.IssueLoginIdempotent(ctx, ChallengeRequest{f.wallet, "https://kindle.test"}, "127.0.0.1", uuid.NewString(), nil)
	var failure *challengeFailure
	if !errors.As(err, &failure) || failure.class != "context" || time.Since(start) > time.Second {
		t.Fatalf("caller cancellation: %v elapsed=%v", err, time.Since(start))
	}
	t.Logf("canceled after %v", time.Since(start))
}

type slowCommit struct{ pgx.Tx }

func (slowCommit) Commit(ctx context.Context) error {
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-time.After(200 * time.Millisecond):
		return nil
	}
}

func TestChallengeCommitOutlivesBudget(t *testing.T) {
	ctx, cancel := context.WithTimeout(t.Context(), 20*time.Millisecond)
	defer cancel()
	if err := commitChallenge(ctx, slowCommit{}); err != nil {
		t.Fatalf("commit ended with the waiting budget: %v", err)
	}
	if ctx.Err() == nil {
		t.Fatal("budget should have ended during the commit")
	}
}

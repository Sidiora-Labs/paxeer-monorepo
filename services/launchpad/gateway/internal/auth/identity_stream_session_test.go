package auth

import (
	"context"
	"errors"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
)

// Prepare the connections before timing the reads, including the first query
// on each connection. The lock holder keeps one connection throughout.
func warmSessionPool(t *testing.T, f *identityFixture, p Principal) {
	t.Helper()
	for range f.pool.Config().MaxConns {
		if err := f.s.CheckStreamSession(f.ctx, f.s.streamPrincipal(p)); err != nil {
			t.Fatal(err)
		}
		conn, err := f.pool.Acquire(f.ctx)
		if err != nil {
			t.Fatal(err)
		}
		defer conn.Release()
	}
}

func TestCheckStreamSessionDoesNotWaitOnIdentityLocks(t *testing.T) {
	f := fixtureIdentity(t)
	_, p := f.login(t)
	stream := f.s.streamPrincipal(p)
	warmSessionPool(t, f, p)
	for _, tc := range []struct{ name, lock string }{
		{"update", "FOR UPDATE OF a,s"},
		{"share", "FOR SHARE OF a,s,w"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			tx, err := f.pool.Begin(f.ctx)
			if err != nil {
				t.Fatal(err)
			}
			defer tx.Rollback(f.ctx)
			var wallet string
			err = tx.QueryRow(f.ctx, `SELECT s.wallet FROM identity_sessions s JOIN identity_accounts a USING(account_id)
				JOIN identity_wallet_links w ON w.account_id=a.account_id AND w.wallet=s.wallet AND w.state='verified'
				WHERE s.session_id=$1 AND s.wallet=$2 AND s.auth_epoch=a.auth_epoch AND s.revoked_at IS NULL
				AND s.access_expires_at>clock_timestamp() AND w.chain_id=125 `+tc.lock, p.sessionID, p.wallet).Scan(&wallet)
			if err != nil {
				t.Fatal(err)
			}

			const checks = 20
			start := make(chan struct{})
			var ready sync.WaitGroup
			ready.Add(checks)
			var readers sync.WaitGroup
			var durations [checks]time.Duration
			var failures [checks]error
			for i := range checks {
				readers.Go(func() {
					ready.Done()
					<-start
					ctx, cancel := context.WithTimeout(f.ctx, time.Second)
					defer cancel()
					begin := time.Now()
					failures[i] = f.s.CheckStreamSession(ctx, stream)
					durations[i] = time.Since(begin)
				})
			}
			ready.Wait()
			close(start)
			readers.Wait()
			var slowest time.Duration
			var failed int
			for i, elapsed := range durations {
				slowest = max(slowest, elapsed)
				if failures[i] != nil {
					failed++
				}
			}
			t.Logf("checks=%d failed=%d max=%v", checks, failed, slowest)
			if failed != 0 {
				t.Fatalf("checks under %s: %v", tc.lock, failures)
			}
		})
	}
}

func TestCheckStreamSessionMatchesAuthorizeTx(t *testing.T) {
	for _, tc := range []struct {
		name   string
		edit   func(*Principal)
		change string
		valid  bool
	}{
		{name: "valid", valid: true},
		{name: "wrong epoch", edit: func(p *Principal) { p.epoch++ }},
		{name: "account epoch changed", change: `UPDATE identity_accounts SET auth_epoch=auth_epoch+1 WHERE account_id=$1`},
		{name: "session epoch changed", change: `UPDATE identity_sessions SET auth_epoch=auth_epoch+1 WHERE account_id=$1`},
		{name: "other account session", change: `INSERT INTO identity_accounts(account_id,created_at) VALUES ($1,clock_timestamp())`, edit: func(p *Principal) { p.accountID = uuid.NewString() }},
		{name: "revoked session", change: `UPDATE identity_sessions SET revoked_at=clock_timestamp() WHERE account_id=$1`},
		{name: "expired access", change: `UPDATE identity_sessions SET access_expires_at=clock_timestamp() WHERE account_id=$1`},
		{name: "wallet link not verified", change: `UPDATE identity_wallet_links SET state='revoked' WHERE account_id=$1`},
		{name: "wrong wallet", edit: func(p *Principal) { p.wallet = "0x2222222222222222222222222222222222222222" }},
		{name: "invalid account id", edit: func(p *Principal) { p.accountID = "invalid" }},
		{name: "invalid session id", edit: func(p *Principal) { p.sessionID = "invalid" }},
		{name: "missing account", edit: func(p *Principal) { p.accountID = uuid.NewString() }},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := fixtureIdentity(t)
			_, p := f.login(t)
			p.accessID = ""
			if tc.edit != nil {
				tc.edit(&p)
			}
			if tc.change != "" {
				tag, err := f.pool.Exec(f.ctx, tc.change, p.accountID)
				if err != nil || tag.RowsAffected() != 1 {
					t.Fatalf("fixture change: %v %v", tag, err)
				}
			}
			// Expiry must use the database clock even when the app clock lags.
			f.now.Add(-time.Hour.Milliseconds())
			streamErr := f.s.CheckStreamSession(f.ctx, f.s.streamPrincipal(p))
			tx, err := f.pool.Begin(f.ctx)
			if err != nil {
				t.Fatal(err)
			}
			defer tx.Rollback(f.ctx)
			txErr := f.s.AuthorizeTx(f.ctx, tx, p)
			for name, result := range map[string]error{"CheckStreamSession": streamErr, "AuthorizeTx": txErr} {
				if tc.valid && result == nil {
					continue
				}
				var public *PublicError
				if tc.valid || !errors.As(result, &public) || public.Status != 401 || public.Code != "AUTH_EXPIRED" {
					t.Errorf("%s: valid=%t, got %v", name, tc.valid, result)
				}
			}
		})
	}
}

func TestCheckStreamSessionLogoutVisibility(t *testing.T) {
	for _, tc := range []struct {
		name string
		all  bool
	}{
		{"session", false},
		{"everywhere", true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := fixtureIdentity(t)
			_, p := f.login(t)
			_, other := f.login(t)
			stream := f.s.streamPrincipal(p)
			if err := f.s.CheckStreamSession(f.ctx, stream); err != nil {
				t.Fatal(err)
			}
			tx, err := f.pool.Begin(f.ctx)
			if err != nil {
				t.Fatal(err)
			}
			defer tx.Rollback(f.ctx)
			if tc.all {
				if _, err := tx.Exec(f.ctx, `UPDATE identity_accounts SET auth_epoch=auth_epoch+1 WHERE account_id=$1`, p.accountID); err != nil {
					t.Fatal(err)
				}
			}
			if _, err := tx.Exec(f.ctx, `UPDATE identity_sessions SET revoked_at=clock_timestamp() WHERE account_id=$1 AND ($2 OR session_id=$3)`, p.accountID, tc.all, p.sessionID); err != nil {
				t.Fatal(err)
			}
			begin := time.Now()
			err = f.s.CheckStreamSession(f.ctx, stream)
			elapsed := time.Since(begin)
			t.Logf("uncommitted check=%v", elapsed)
			if err != nil {
				t.Fatalf("uncommitted logout affected check: %v", err)
			}
			if err := tx.Rollback(f.ctx); err != nil {
				t.Fatal(err)
			}
			if tc.all {
				err = f.s.Logout(f.ctx, other, true)
			} else {
				err = f.s.LogoutSession(f.ctx, p, p.sessionID)
			}
			if err != nil {
				t.Fatal(err)
			}
			requireCode(t, f.s.CheckStreamSession(f.ctx, stream), "AUTH_EXPIRED")
		})
	}
}

func TestCheckStreamSessionDatabaseUnavailable(t *testing.T) {
	f := fixtureIdentity(t)
	_, p := f.login(t)
	f.pool.Close()
	err := f.s.CheckStreamSession(f.ctx, f.s.streamPrincipal(p))
	var public *PublicError
	if !errors.As(err, &public) || public.Status != 503 || public.Code != "DEPENDENCY_UNAVAILABLE" {
		t.Fatalf("closed database pool: %v", err)
	}
}

package account

import (
	"bytes"
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"crypto/tls"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	sharedauth "github.com/Sidiora-Technologies/KindleLaunch/shared/auth"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/testpki"
	"github.com/google/uuid"
)

type watchlistDoor struct {
	server   *httptest.Server
	client   *http.Client
	issuer   sharedauth.ServiceAssertionIssuer
	identity sharedauth.IdentityPrincipal
}

func newWatchlistDoor(t *testing.T, s Store, account uuid.UUID, wallet string, session uuid.UUID, epoch int64) watchlistDoor {
	t.Helper()
	ctx := context.Background()
	identity := sharedauth.IdentityPrincipal{AccountID: account.String(), SessionID: session.String(), Wallet: wallet, AuthEpoch: epoch, ProofAt: time.Now().UTC(), AccessExpiresAt: time.Now().Add(time.Hour).UTC()}
	resolved, resolveErr := (sharedauth.PostgresIdentityResolver{Pool: s.DB}).Resolve(ctx, sharedauth.Principal{Wallet: wallet, SessionID: session.String()})
	if resolveErr == nil {
		identity = resolved
	}
	const token = "watchlist-door-identity-service-token"
	identityServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost || r.URL.Path != "/internal/v2/identity/request:authenticate" || r.Header.Get("Authorization") != "Bearer "+token {
			http.NotFound(w, r)
			return
		}
		_ = json.NewEncoder(w).Encode(identity)
	}))
	t.Cleanup(identityServer.Close)
	pki := testpki.New(t)
	serverLeaf := pki.Leaf("user", "user.test")
	clientLeaf := pki.Leaf("gateway", "gateway.test")
	publicKey, privateKey, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	transport := sharedauth.AssertionTransport{AssertionHeader: "X-Test-Assertion", SignatureHeader: "X-Test-Signature"}
	issuer := sharedauth.ServiceAssertionIssuer{Issuer: "gateway", Audience: "user", Key: privateKey, Transport: transport}
	verifier := sharedauth.ServiceAssertionVerifier{Issuer: "gateway", Audience: "user", PeerCertSHA256: clientLeaf.SHA256, Key: publicKey, Transport: transport}
	runtime := &Runtime{IdentityAuthority: sharedauth.HTTPIdentityAuthority{Endpoint: identityServer.URL, ServiceToken: token, AllowPlainHTTP: true}}
	server := httptest.NewUnstartedServer((HTTP{Store: s, Runtime: runtime, CursorKey: bytes.Repeat([]byte{7}, 32)}).GatewayHandler(verifier, sharedauth.PostgresIdentityResolver{Pool: s.DB}, sharedauth.OperationAuthorizer{}))
	server.TLS = &tls.Config{MinVersion: tls.VersionTLS13, Certificates: []tls.Certificate{serverLeaf.Pair}, ClientAuth: tls.RequireAndVerifyClientCert, ClientCAs: pki.Roots()}
	server.StartTLS()
	client := &http.Client{Timeout: 5 * time.Second, Transport: &http.Transport{TLSClientConfig: &tls.Config{MinVersion: tls.VersionTLS13, RootCAs: pki.Roots(), Certificates: []tls.Certificate{clientLeaf.Pair}}}}
	t.Cleanup(func() { client.CloseIdleConnections(); server.Close() })
	_ = ctx
	return watchlistDoor{server: server, client: client, issuer: issuer, identity: identity}
}

func (d watchlistDoor) get(t *testing.T, path string) (int, time.Duration, string) {
	t.Helper()
	r, err := http.NewRequest(http.MethodGet, d.server.URL+path, strings.NewReader(""))
	if err != nil {
		t.Fatal(err)
	}
	r.Header.Set("X-Request-ID", uuid.NewString())
	r.Header.Set("Authorization", "Bearer browser-session")
	if err := d.issuer.SignRequest(r, d.identity, []string{"owner"}, []byte{}); err != nil {
		t.Fatal(err)
	}
	started := time.Now()
	response, err := d.client.Do(r)
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	raw, err := io.ReadAll(response.Body)
	if err != nil {
		t.Fatal(err)
	}
	return response.StatusCode, time.Since(started), string(raw)
}

func setWatchlistCommitDelay(t *testing.T, s Store) {
	t.Helper()
	if _, err := s.DB.Exec(context.Background(), `ALTER SYSTEM SET commit_delay=100000`); err != nil {
		t.Skipf("ALTER SYSTEM unavailable: %v", err)
	}
	if _, err := s.DB.Exec(context.Background(), `ALTER SYSTEM SET commit_siblings=0`); err != nil {
		t.Fatal(err)
	}
	if _, err := s.DB.Exec(context.Background(), `SELECT pg_reload_conf()`); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_, _ = s.DB.Exec(context.Background(), `ALTER SYSTEM RESET commit_delay`)
		_, _ = s.DB.Exec(context.Background(), `ALTER SYSTEM RESET commit_siblings`)
		_, _ = s.DB.Exec(context.Background(), `SELECT pg_reload_conf()`)
	})
}

func measureWatchlistCommitDelay(t *testing.T, s Store, account uuid.UUID) {
	t.Helper()
	ctx := context.Background()
	measure := func(lock bool) time.Duration {
		tx, err := s.DB.Begin(ctx)
		if err != nil {
			t.Fatal(err)
		}
		if lock {
			if _, err = tx.Exec(ctx, `SELECT account_id FROM account_state WHERE account_id=$1 FOR UPDATE`, account); err != nil {
				t.Fatal(err)
			}
		}
		started := time.Now()
		if err = tx.Commit(ctx); err != nil {
			t.Fatal(err)
		}
		return time.Since(started)
	}
	t.Logf("commit_delay measurement locked=%s unlocked=%s", measure(true), measure(false))
}

func runWatchlistRounds(t *testing.T, door watchlistDoor, rounds, parallel int) (counts [4]int, slowest time.Duration) {
	for round := 0; round < rounds; round++ {
		start := make(chan struct{})
		results := make(chan struct {
			status  int
			elapsed time.Duration
		}, parallel)
		var wg sync.WaitGroup
		for i := 0; i < parallel; i++ {
			wg.Add(1)
			go func() {
				defer wg.Done()
				<-start
				status, elapsed, body := door.get(t, "/v1/me/watchlist")
				if status != http.StatusOK && round == 0 {
					t.Logf("round=%d status=%d body=%s", round, status, body)
				}
				results <- struct {
					status  int
					elapsed time.Duration
				}{status, elapsed}
			}()
		}
		close(start)
		wg.Wait()
		close(results)
		for result := range results {
			if result.status == http.StatusOK {
				counts[0]++
			}
			if result.status == http.StatusUnauthorized {
				counts[1]++
			}
			if result.status == http.StatusServiceUnavailable {
				counts[2]++
			}
			if result.status != http.StatusOK && result.status != http.StatusUnauthorized && result.status != http.StatusServiceUnavailable {
				counts[3]++
			}
			if result.elapsed > slowest {
				slowest = result.elapsed
			}
		}
	}
	return counts, slowest
}

func refreshWatchlistSession(t *testing.T, s Store, session uuid.UUID) {
	t.Helper()
	ctx := context.Background()
	tx, err := s.DB.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(ctx)
	var wallet string
	if err = tx.QueryRow(ctx, `SELECT s.wallet FROM identity_sessions s JOIN identity_accounts a USING(account_id) WHERE s.session_id=$1 AND revoked_at IS NULL AND s.auth_epoch=a.auth_epoch AND s.refresh_expires_at>clock_timestamp() FOR UPDATE OF s`, session).Scan(&wallet); err != nil {
		t.Fatal(err)
	}
	if _, err = tx.Exec(ctx, `UPDATE identity_sessions SET access_hash=$2,csrf_hash=$3,access_expires_at=clock_timestamp()+interval '1 hour',last_seen_at=clock_timestamp() WHERE session_id=$1`, session, []byte(uuid.NewString()), []byte(uuid.NewString())); err != nil {
		t.Fatal(err)
	}
	if err = tx.Commit(ctx); err != nil {
		t.Fatal(err)
	}
}

func runWatchlistRoundsWithRenewal(t *testing.T, door watchlistDoor, s Store, session uuid.UUID, rounds, parallel int) (counts [4]int, slowest time.Duration) {
	for round := 0; round < rounds; round++ {
		start := make(chan struct{})
		results := make(chan struct {
			status  int
			elapsed time.Duration
		}, parallel)
		var wg sync.WaitGroup
		wg.Add(1)
		go func() { defer wg.Done(); <-start; refreshWatchlistSession(t, s, session) }()
		for i := 0; i < parallel; i++ {
			wg.Add(1)
			go func() {
				defer wg.Done()
				<-start
				status, elapsed, _ := door.get(t, "/v1/me/watchlist")
				results <- struct {
					status  int
					elapsed time.Duration
				}{status, elapsed}
			}()
		}
		close(start)
		wg.Wait()
		close(results)
		for result := range results {
			if result.status == http.StatusOK {
				counts[0]++
			}
			if result.status == http.StatusUnauthorized {
				counts[1]++
			}
			if result.status == http.StatusServiceUnavailable {
				counts[2]++
			}
			if result.status != http.StatusOK && result.status != http.StatusUnauthorized && result.status != http.StatusServiceUnavailable {
				counts[3]++
			}
			if result.elapsed > slowest {
				slowest = result.elapsed
			}
		}
	}
	return counts, slowest
}

func TestWatchlistGatewayDoorRace(t *testing.T) {
	if os.Getenv("WATCHLIST_GATEWAY_RACE") == "" {
		t.Skip("set WATCHLIST_GATEWAY_RACE=1 for the through-door PostgreSQL race")
	}
	s := connectedFixture(t)
	ctx := context.Background()
	ownerID := uuid.New()
	wallet := "0x00000000000000000000000000000000000020a9"
	session := uuid.New()
	if _, err := s.DB.Exec(ctx, `INSERT INTO identity_accounts(account_id,auth_epoch,created_at) VALUES($1,1,clock_timestamp())`, ownerID); err != nil {
		t.Fatal(err)
	}
	if _, err := s.DB.Exec(ctx, `INSERT INTO identity_wallet_links(link_id,account_id,chain_id,wallet,visibility,state,linked_at) VALUES($1,$2,125,$3,'private','verified',clock_timestamp())`, uuid.New(), ownerID, wallet); err != nil {
		t.Fatal(err)
	}
	if _, err := s.DB.Exec(ctx, `INSERT INTO identity_sessions(session_id,account_id,wallet,auth_epoch,access_hash,csrf_hash,issued_at,access_expires_at,refresh_expires_at,reauthenticated_at,last_seen_at,device_label) VALUES($1,$2,$3,1,$4,$5,clock_timestamp(),clock_timestamp()+interval '1 hour',clock_timestamp()+interval '1 day',clock_timestamp(),clock_timestamp(),'watchlist-race')`, session, ownerID, wallet, []byte(uuid.NewString()), []byte(uuid.NewString())); err != nil {
		t.Fatal(err)
	}
	if _, err := s.DB.Exec(ctx, `INSERT INTO account_state(account_id,wallet,profile,preferences) VALUES($1,$2,'{}','{}')`, ownerID, wallet); err != nil {
		t.Fatal(err)
	}
	setWatchlistCommitDelay(t, s)
	measureWatchlistCommitDelay(t, s, ownerID)
	door := newWatchlistDoor(t, s, ownerID, wallet, session, 1)
	counts, slowest := runWatchlistRounds(t, door, 50, 12)
	t.Logf("case=slow-flush-no-renewal rounds=50 reads=600 200=%d 401=%d 503=%d other=%d slowest=%dms", counts[0], counts[1], counts[2], counts[3], slowest.Milliseconds())
	if counts[3] != 0 {
		t.Fatalf("unexpected statuses: %+v", counts)
	}
	counts, slowest = runWatchlistRoundsWithRenewal(t, door, s, session, 100, 6)
	t.Logf("case=slow-flush-with-renewal rounds=100 reads=600 200=%d 401=%d 503=%d other=%d slowest=%dms", counts[0], counts[1], counts[2], counts[3], slowest.Milliseconds())
	if counts[2] != 0 || counts[3] != 0 {
		t.Fatalf("renewal statuses: %+v", counts)
	}
	for _, path := range []string{"/v1/me/preferences", "/v1/me/devices", "/v1/me/exports/" + uuid.NewString()} {
		status, elapsed, body := door.get(t, path)
		t.Logf("other GET path=%s status=%d elapsed=%dms body=%s", path, status, elapsed.Milliseconds(), body)
	}
}

func TestWatchlistGatewayRevokedIsUnauthorized(t *testing.T) {
	if os.Getenv("WATCHLIST_GATEWAY_RACE") == "" {
		t.Skip("set WATCHLIST_GATEWAY_RACE=1 for the through-door PostgreSQL race")
	}
	s := connectedFixture(t)
	ctx := context.Background()
	ownerID := uuid.New()
	wallet := fmt.Sprintf("0x%040x", 0x20aa)
	session := uuid.New()
	if _, err := s.DB.Exec(ctx, `INSERT INTO identity_accounts(account_id,auth_epoch,created_at) VALUES($1,1,clock_timestamp())`, ownerID); err != nil {
		t.Fatal(err)
	}
	if _, err := s.DB.Exec(ctx, `INSERT INTO identity_wallet_links(link_id,account_id,chain_id,wallet,visibility,state,linked_at) VALUES($1,$2,125,$3,'private','verified',clock_timestamp())`, uuid.New(), ownerID, wallet); err != nil {
		t.Fatal(err)
	}
	if _, err := s.DB.Exec(ctx, `INSERT INTO identity_sessions(session_id,account_id,wallet,auth_epoch,access_hash,csrf_hash,issued_at,access_expires_at,refresh_expires_at,reauthenticated_at,last_seen_at,device_label,revoked_at) VALUES($1,$2,$3,1,$4,$5,clock_timestamp(),clock_timestamp()+interval '1 hour',clock_timestamp()+interval '1 day',clock_timestamp(),clock_timestamp(),'watchlist-revoked',clock_timestamp())`, session, ownerID, wallet, []byte(uuid.NewString()), []byte(uuid.NewString())); err != nil {
		t.Fatal(err)
	}
	if _, err := s.DB.Exec(ctx, `INSERT INTO account_state(account_id,wallet,profile,preferences) VALUES($1,$2,'{}','{}')`, ownerID, wallet); err != nil {
		t.Fatal(err)
	}
	door := newWatchlistDoor(t, s, ownerID, wallet, session, 1)
	for i := 0; i < 20; i++ {
		status, _, _ := door.get(t, "/v1/me/watchlist")
		if status != http.StatusUnauthorized {
			t.Fatalf("revoked read %d = %d", i, status)
		}
	}
}

func TestWatchlistGatewayFirstReadAndEpochMismatch(t *testing.T) {
	if os.Getenv("WATCHLIST_GATEWAY_RACE") == "" {
		t.Skip("set WATCHLIST_GATEWAY_RACE=1 for the through-door PostgreSQL race")
	}
	s := connectedFixture(t)
	ctx := context.Background()
	ownerID := uuid.New()
	wallet := fmt.Sprintf("0x%040x", 0x20ab)
	session := uuid.New()
	if _, err := s.DB.Exec(ctx, `INSERT INTO identity_accounts(account_id,auth_epoch,created_at) VALUES($1,1,clock_timestamp())`, ownerID); err != nil {
		t.Fatal(err)
	}
	if _, err := s.DB.Exec(ctx, `INSERT INTO identity_wallet_links(link_id,account_id,chain_id,wallet,visibility,state,linked_at) VALUES($1,$2,125,$3,'private','verified',clock_timestamp())`, uuid.New(), ownerID, wallet); err != nil {
		t.Fatal(err)
	}
	if _, err := s.DB.Exec(ctx, `INSERT INTO identity_sessions(session_id,account_id,wallet,auth_epoch,access_hash,csrf_hash,issued_at,access_expires_at,refresh_expires_at,reauthenticated_at,last_seen_at,device_label) VALUES($1,$2,$3,1,$4,$5,clock_timestamp(),clock_timestamp()+interval '1 hour',clock_timestamp()+interval '1 day',clock_timestamp(),clock_timestamp(),'watchlist-first')`, session, ownerID, wallet, []byte(uuid.NewString()), []byte(uuid.NewString())); err != nil {
		t.Fatal(err)
	}
	door := newWatchlistDoor(t, s, ownerID, wallet, session, 1)
	counts, slowest := runWatchlistRounds(t, door, 1, 50)
	var states int
	if err := s.DB.QueryRow(ctx, `SELECT count(*) FROM account_state WHERE account_id=$1`, ownerID).Scan(&states); err != nil {
		t.Fatal(err)
	}
	t.Logf("case=first-read-missing-state rounds=1 reads=50 200=%d 401=%d 503=%d rows=%d slowest=%dms", counts[0], counts[1], counts[2], states, slowest.Milliseconds())
	if counts[0] != 50 || states != 1 {
		t.Fatalf("first read result=%+v rows=%d", counts, states)
	}
	if _, err := s.DB.Exec(ctx, `UPDATE identity_accounts SET auth_epoch=2 WHERE account_id=$1`, ownerID); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 10; i++ {
		status, _, _ := door.get(t, "/v1/me/watchlist")
		if status != http.StatusUnauthorized {
			t.Fatalf("epoch mismatch read %d = %d", i, status)
		}
	}
}

func TestWatchlistGatewayDatabaseGoneIsLoggedOnce(t *testing.T) {
	if os.Getenv("WATCHLIST_GATEWAY_RACE") == "" {
		t.Skip("set WATCHLIST_GATEWAY_RACE=1 for the through-door PostgreSQL race")
	}
	s := connectedFixture(t)
	ctx := context.Background()
	ownerID := uuid.New()
	wallet := fmt.Sprintf("0x%040x", 0x20ac)
	session := uuid.New()
	if _, err := s.DB.Exec(ctx, `INSERT INTO identity_accounts(account_id,auth_epoch,created_at) VALUES($1,1,clock_timestamp())`, ownerID); err != nil {
		t.Fatal(err)
	}
	if _, err := s.DB.Exec(ctx, `INSERT INTO identity_wallet_links(link_id,account_id,chain_id,wallet,visibility,state,linked_at) VALUES($1,$2,125,$3,'private','verified',clock_timestamp())`, uuid.New(), ownerID, wallet); err != nil {
		t.Fatal(err)
	}
	if _, err := s.DB.Exec(ctx, `INSERT INTO identity_sessions(session_id,account_id,wallet,auth_epoch,access_hash,csrf_hash,issued_at,access_expires_at,refresh_expires_at,reauthenticated_at,last_seen_at,device_label) VALUES($1,$2,$3,1,$4,$5,clock_timestamp(),clock_timestamp()+interval '1 hour',clock_timestamp()+interval '1 day',clock_timestamp(),clock_timestamp(),'watchlist-down')`, session, ownerID, wallet, []byte(uuid.NewString()), []byte(uuid.NewString())); err != nil {
		t.Fatal(err)
	}
	if _, err := s.DB.Exec(ctx, `INSERT INTO account_state(account_id,wallet,profile,preferences) VALUES($1,$2,'{}','{}')`, ownerID, wallet); err != nil {
		t.Fatal(err)
	}
	door := newWatchlistDoor(t, s, ownerID, wallet, session, 1)
	s.DB.Close()
	var logs bytes.Buffer
	prior := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(&logs, nil)))
	t.Cleanup(func() { slog.SetDefault(prior) })
	for i := 0; i < 3; i++ {
		status, _, _ := door.get(t, "/v1/me/watchlist")
		if status != http.StatusServiceUnavailable {
			t.Fatalf("database-down read %d = %d", i, status)
		}
	}
	lines := 0
	for _, line := range strings.Split(strings.TrimSpace(logs.String()), "\n") {
		if line != "" {
			lines++
		}
	}
	t.Logf("case=database-gone status=503 reads=3 log_lines=%d logs=%s", lines, logs.String())
	if lines != 1 {
		t.Fatalf("database-down log lines=%d, logs=%s", lines, logs.String())
	}
}

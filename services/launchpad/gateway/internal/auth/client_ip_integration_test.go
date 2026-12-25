package auth

import (
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"strings"
	"testing"

	sharedhttp "github.com/Sidiora-Technologies/KindleLaunch/shared/http"
	"github.com/google/uuid"
)

func challengePost(t *testing.T, server *httptest.Server, wallet int, xff, real string, want int) {
	t.Helper()
	body := fmt.Sprintf(`{"wallet":"0x%040x","origin":"https://kindle.test"}`, wallet)
	req, err := http.NewRequest(http.MethodPost, server.URL+"/v2/auth/challenges", strings.NewReader(body))
	if err != nil {
		t.Fatal("request construction failed")
	}
	req.Header.Set("Origin", "https://kindle.test")
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Idempotency-Key", uuid.NewString())
	if xff != "" {
		req.Header.Set("X-Forwarded-For", xff)
	}
	if real != "" {
		req.Header.Set("X-Real-IP", real)
	}
	resp, err := server.Client().Do(req)
	if err != nil {
		t.Fatal("challenge request failed")
	}
	defer resp.Body.Close()
	_, _ = io.Copy(io.Discard, resp.Body)
	if resp.StatusCode != want {
		t.Fatalf("challenge returned %d, want %d", resp.StatusCode, want)
	}
}

func challengeRouter(t *testing.T, trusted []netip.Prefix) http.Handler {
	t.Helper()
	f := ownerHTTPFixture(t)
	mux := sharedhttp.NewRouter(sharedhttp.ServerOptions{TrustedProxies: trusted})
	if err := f.s.RegisterV2Routes(mux, IdentityHTTPConfig{ServiceToken: strings.Repeat("t", 32)}); err != nil {
		t.Fatal("identity routes unavailable")
	}
	return mux
}

func TestHTTPChallengeCountersSeparateForwardedVisitors(t *testing.T) {
	web := []netip.Prefix{netip.MustParsePrefix("127.0.0.0/8")}
	server := httptest.NewServer(ObserveChallenges(challengeRouter(t, nil), web, nil))
	t.Cleanup(server.Close)
	const a, b, tail = "192.0.2.7", "192.0.2.9", ", 198.51.100.5"
	for i := 1; i <= 30; i++ {
		challengePost(t, server, i, a+tail, a, 201)
	}
	challengePost(t, server, 31, a+tail, a, 429)
	challengePost(t, server, 32, b+tail, b, 201)
	challengePost(t, server, 33, "::ffff:"+a+tail, a, 429)
	for range 10 {
		challengePost(t, server, 34, b+tail, b, 201)
	}
	challengePost(t, server, 34, "192.0.2.10"+tail, "192.0.2.10", 429)
}

func TestHTTPChallengeUnknownPeerSharesLimit(t *testing.T) {
	web := []netip.Prefix{netip.MustParsePrefix("10.0.0.0/8")}
	handler := ObserveChallenges(challengeRouter(t, nil), web, nil)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// Simulate a transport with a different unparseable peer on every call.
		r.RemoteAddr = "unknown-" + uuid.NewString()
		handler.ServeHTTP(w, r)
	}))
	t.Cleanup(server.Close)
	for i := 1; i <= 31; i++ {
		visitor := fmt.Sprintf("192.0.2.%d", i)
		want := http.StatusCreated
		if i == 31 {
			want = http.StatusTooManyRequests
		}
		challengePost(t, server, i, visitor+", 198.51.100.5", visitor, want)
	}
}

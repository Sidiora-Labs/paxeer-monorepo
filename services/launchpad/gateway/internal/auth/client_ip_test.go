package auth

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"testing"
)

func TestChallengeHeaderFallback(t *testing.T) {
	local := []netip.Prefix{netip.MustParsePrefix("127.0.0.0/8")}
	for _, tc := range []struct {
		name      string
		web, edge []netip.Prefix
		tail      string
	}{
		{"web", local, nil, ", 198.51.100.7"},
		{"edge", nil, local, ""},
		{"untrusted", nil, nil, ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			server := httptest.NewServer(ObserveChallenges(challengeRouter(t, local), tc.web, tc.edge))
			t.Cleanup(server.Close)
			for i := 1; i <= 30; i++ {
				challengePost(t, server, i, "", "", 201)
			}
			const visitor = "192.0.2.8"
			for i := 1; i <= 4; i++ {
				forged := fmt.Sprintf("203.0.113.%d", i)
				challengePost(t, server, 31, forged+tc.tail, visitor, 429)
				challengePost(t, server, 31, visitor+tc.tail, forged, 429)
				challengePost(t, server, 31, forged, "", 429)
				challengePost(t, server, 31, "", forged, 429)
				challengePost(t, server, 31, forged+", "+visitor+tc.tail, forged, 429)
			}
			for _, bad := range []string{"10.0.0.8", "100.64.2.3", "fd00::1", "bad", "fe80::1%en0", "::1", "224.0.0.1"} {
				challengePost(t, server, 31, bad+tc.tail, bad, 429)
			}
			if tc.name == "untrusted" {
				challengePost(t, server, 31, visitor, visitor, 429)
				return
			}
			for i := 1; i <= 30; i++ {
				v := fmt.Sprintf("2001:db8:5:6::%x", i)
				challengePost(t, server, i, v+tc.tail, v, 201)
			}
			challengePost(t, server, 31, "2001:db8:5:6::fe"+tc.tail, "2001:db8:5:6::fe", 429)
			challengePost(t, server, 32, "2001:db8:5:7::fe"+tc.tail, "2001:db8:5:7::fe", 201)
		})
	}
}

func TestChallengeRouteFamily(t *testing.T) {
	web := []netip.Prefix{netip.MustParsePrefix("fd00::/8")}
	for _, path := range []string{"/v2/auth/challenges", "/v2/auth/reauth/challenges", "/v2/me/wallet-links/challenges"} {
		for _, duplicate := range []string{"", "X-Real-IP", "X-Forwarded-For"} {
			r := httptest.NewRequest(http.MethodPost, path, nil)
			r.RemoteAddr = "[fd12::4]:4444"
			r.Header.Set("X-Real-IP", "192.0.2.1")
			r.Header.Set("X-Forwarded-For", "192.0.2.1, 203.0.113.1")
			want := "192.0.2.1"
			if duplicate != "" {
				r.Header.Add(duplicate, r.Header.Get(duplicate))
				want = "fd12::"
			}
			ObserveChallenges(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if identityClientIP(r) != want {
					t.Error("wrong challenge counter")
				}
			}), web, nil).ServeHTTP(httptest.NewRecorder(), r)
		}
	}
}

func TestChallengeProxyBoundary(t *testing.T) {
	const visitor = "192.0.2.8"
	const relay = "198.51.100.7"
	const pair = visitor + ", " + relay
	web := []netip.Prefix{netip.MustParsePrefix("10.0.0.0/24")}
	// Even an existing edge list that covers public peers must not give
	// those peers control of challenge counters.
	edges := []netip.Prefix{netip.MustParsePrefix("192.0.2.0/24"), netip.MustParsePrefix("10.0.1.0/24")}
	for _, tc := range []struct {
		name, peer, xff, real, want string
	}{
		{"public_peer", "192.0.2.1:80", visitor, visitor, "192.0.2.1"},
		{"mapped_public_peer", "[::ffff:192.0.2.1]:80", visitor, visitor, "192.0.2.1"},
		{"unlisted_private_peer", "10.0.2.1:80", pair, visitor, "10.0.2.1"},
		{"edge", "10.0.1.1:80", visitor, visitor, visitor},
		{"edge_extra_hop", "10.0.1.1:80", pair, visitor, "10.0.1.1"},
		{"web", "10.0.0.1:80", pair, visitor, visitor},
		{"web_short_chain", "10.0.0.1:80", visitor, visitor, "10.0.0.1"},
		{"web_long_chain", "10.0.0.1:80", pair + ", 203.0.113.4", visitor, "10.0.0.1"},
		{"web_contradiction", "10.0.0.1:80", pair, relay, "10.0.0.1"},
		{"web_private_relay", "10.0.0.1:80", visitor + ", 10.0.1.1", visitor, "10.0.0.1"},
		{"direct_ipv6", "[2001:db8:1:2:3:4:5:6]:80", pair, visitor, "2001:db8:1:2::"},
		{"invalid_peer", "10.0.0.1:bad", pair, visitor, netip.IPv4Unspecified().String()},
	} {
		t.Run(tc.name, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodPost, "/v2/auth/challenges", nil)
			req.RemoteAddr = tc.peer
			req.Header.Set("X-Forwarded-For", tc.xff)
			req.Header.Set("X-Real-IP", tc.real)
			ingress := resolveChallengeIngress(req, web, edges)
			if limitAddress(ingress.client) != tc.want {
				t.Fatal("incorrect challenge bucket")
			}
		})
	}
}

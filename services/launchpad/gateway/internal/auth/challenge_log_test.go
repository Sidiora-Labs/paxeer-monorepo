package auth

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"strings"
	"testing"

	sharedhttp "github.com/Sidiora-Technologies/KindleLaunch/shared/http"
	"github.com/jackc/pgx/v5/pgconn"
)

func captureChallengeLogs(t *testing.T) *bytes.Buffer {
	t.Helper()
	var logs bytes.Buffer
	prior := slog.Default()
	slog.SetDefault(slog.New(slog.NewJSONHandler(&logs, nil)))
	t.Cleanup(func() { slog.SetDefault(prior) })
	return &logs
}

func TestChallengeIngress(t *testing.T) {
	trusted := []netip.Prefix{netip.MustParsePrefix("10.10.0.0/16"), netip.MustParsePrefix("fd00::/8")}
	for _, tc := range []struct {
		name, peer                           string
		fields                               []string
		real, classes, match, source, client string
		trusted                              bool
	}{
		{"ipv4", "10.10.1.1:8000", []string{"192.0.2.1, 192.168.0.2", "10.10.1.2"}, "::ffff:192.168.0.2", "public,private,trusted", "1", "connection", "10.10.1.1", true},
		{"ipv6", "[fd00::1]:8000", []string{"2001:db8:2::4,2001:db8:1::2"}, "2001:db8:2::4", "public,public", "0", "forwarded", "2001:db8:2::", true},
		{"malformed", "10.10.1.1:8000", []string{"192.0.2.1,,secret-text,fe80::1%zone"}, "192.0.2.3", "public,bad,bad,bad", "none", "connection", "10.10.1.1", true},
		{"real", "10.10.1.1:8000", nil, "2001:db8:2::5", "", "none", "connection", "10.10.1.1", true},
		{"untrusted", "192.0.2.1:8000", []string{"10.10.1.2,203.0.113.2"}, "", "trusted,public", "none", "connection", "192.0.2.1", false},
		{"all trusted", "10.10.1.1:8000", []string{"10.10.1.2"}, "203.0.113.3", "trusted", "none", "connection", "10.10.1.1", true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			logs := captureChallengeLogs(t)
			router := sharedhttp.NewRouter(sharedhttp.ServerOptions{TrustedProxies: trusted})
			router.Post("/v2/auth/challenges", func(w http.ResponseWriter, r *http.Request) {
				if identityClientIP(r) != tc.client {
					t.Error("counted address changed")
				}
				w.WriteHeader(201)
			})
			handler := ObserveChallenges(router, trusted, nil)
			for range 2 {
				req := httptest.NewRequest("POST", "/v2/auth/challenges", nil)
				req.RemoteAddr = tc.peer
				for _, field := range tc.fields {
					req.Header.Add("X-Forwarded-For", field)
				}
				if tc.real != "" {
					req.Header.Set("X-Real-IP", tc.real)
				}
				handler.ServeHTTP(httptest.NewRecorder(), req)
			}
			var actual map[string]any
			if err := json.Unmarshal(logs.Bytes(), &actual); err != nil {
				t.Fatal("expected just one sample", err)
			}
			delete(actual, "time")
			classes := []string{}
			if tc.classes != "" {
				classes = strings.Split(tc.classes, ",")
			}
			peerClass := "private"
			if tc.name == "ipv6" {
				peerClass = "unique-local IPv6"
			}
			if !tc.trusted {
				peerClass = "public"
			}
			want := map[string]any{"peer_class": peerClass, "level": "INFO", "msg": "identity challenge ingress", "xff_hops": len(classes), "xff_classes": classes, "real_ip_present": tc.real != "", "real_ip_hop": tc.match, "peer_trusted": tc.trusted, "counted_source": tc.source}
			got, _ := json.Marshal(actual)
			expected, _ := json.Marshal(want)
			if !bytes.Equal(got, expected) {
				t.Fatal("unexpected fields, raw data or incorrect classification in sample")
			}
		})
	}
}

func TestChallengeUnavailableLog(t *testing.T) {
	for _, tc := range []struct {
		class, state string
		err          error
	}{
		{"lock_wait", "55P03", &pgconn.PgError{Code: "55P03", Message: "private statement"}},
		{"lock_wait", "40P01", &pgconn.PgError{Code: "40P01"}},
		{"statement_time", "57014", &pgconn.PgError{Code: "57014"}},
		{"other", "23505", &pgconn.PgError{Code: "23505", Detail: "sensitive wallet"}},
		{"pool", "", errors.New("private pool error")},
		{"context", "", context.Canceled},
	} {
		t.Run(tc.class, func(t *testing.T) {
			logs := captureChallengeLogs(t)
			handler := ObserveChallenges(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				fallback := "other"
				if tc.class == "pool" {
					fallback = "pool"
				}
				recordChallengeError(r.Context(), challengeUnavailable(tc.err, fallback))
				w.WriteHeader(503)
			}), nil, nil)
			for range 2 {
				handler.ServeHTTP(httptest.NewRecorder(), httptest.NewRequest("POST", "/v2/auth/challenges", nil))
			}
			lines := bytes.Split(bytes.TrimSpace(logs.Bytes()), []byte("\n"))
			if len(lines) != 3 {
				t.Fatal("expected one sample and two failures")
			}
			for _, line := range lines[1:] {
				var actual map[string]any
				if json.Unmarshal(line, &actual) != nil || len(actual) != 5 || actual["msg"] != "identity challenge unavailable" || actual["class"] != tc.class || actual["sqlstate"] != tc.state || actual["level"] != "ERROR" {
					t.Error("incorrect cause or unsafe log fields")
				}
			}
		})
	}
}

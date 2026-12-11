package http

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/Sidiora-Technologies/KindleLaunch/shared/buildinfo"
)

// TestBuildRouteReportsCommit checks that every router built by NewRouter
// answers GET /health/build with the commit set at link time, and with
// "unknown" (never an empty string) when none or a malformed one was set.
func TestBuildRouteReportsCommit(t *testing.T) {
	const sha = "f791ad00a3b5663bd4dc1954ed7c8715e9ff50f7"
	cases := []struct {
		name, linked, want string
	}{
		{"linked commit", sha, sha},
		{"unset", "", "unknown"},
		{"short", "f791ad0", "unknown"},
		{"not hex", "z791ad00a3b5663bd4dc1954ed7c8715e9ff50f7", "unknown"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			previous := buildinfo.Commit
			buildinfo.Commit = tc.linked
			t.Cleanup(func() { buildinfo.Commit = previous })

			rec := httptest.NewRecorder()
			NewRouter(ServerOptions{}).ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/health/build", nil))
			if rec.Code != http.StatusOK {
				t.Fatalf("status = %d, body = %s", rec.Code, rec.Body)
			}
			if got := rec.Header().Get("Content-Type"); got != "application/json" {
				t.Errorf("Content-Type = %q", got)
			}
			if got := rec.Header().Get("Cache-Control"); got != "no-store" {
				t.Errorf("Cache-Control = %q", got)
			}
			var body map[string]any
			if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
				t.Fatalf("body %q: %v", rec.Body, err)
			}
			if len(body) != 1 || body["commit"] != tc.want {
				t.Fatalf("body = %v, want {commit: %q}", body, tc.want)
			}
		})
	}
}

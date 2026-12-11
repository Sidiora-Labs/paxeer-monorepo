package http

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/Sidiora-Technologies/KindleLaunch/shared/buildinfo"
)

// TestAPIKeyHealthPathsBypass checks that the exact health paths, /health/build
// included, answer GET and HEAD without a key, and that anything else under
// /health still needs one.
func TestAPIKeyHealthPathsBypass(t *testing.T) {
	t.Parallel()
	mw, err := APIKeyAuth(APIKeyOptions{APIKey: "s3cr3t"})
	if err != nil {
		t.Fatal(err)
	}
	h := mw(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusOK) }))

	for _, path := range []string{"/health", "/health/live", "/health/ready", "/health/build"} {
		for _, method := range []string{http.MethodGet, http.MethodHead} {
			rec := httptest.NewRecorder()
			h.ServeHTTP(rec, httptest.NewRequest(method, path, nil))
			if rec.Code != http.StatusOK {
				t.Errorf("%s %s without key = %d, want 200", method, path, rec.Code)
			}
		}
	}
	for _, tc := range []struct{ method, path string }{
		{http.MethodPost, "/health/build"},
		{http.MethodGet, "/health/build/"},
		{http.MethodGet, "/health/builds"},
		{http.MethodGet, "/health/other"},
	} {
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, httptest.NewRequest(tc.method, tc.path, nil))
		if rec.Code != http.StatusUnauthorized {
			t.Errorf("%s %s without key = %d, want 401", tc.method, tc.path, rec.Code)
		}
	}
}

// TestAPIKeyRouterServesBuildWithoutKey checks /health/build end to end on a
// NewRouter guarded by the key middleware: it reports the commit without a key
// while other routes still require one.
func TestAPIKeyRouterServesBuildWithoutKey(t *testing.T) {
	const sha = "f791ad00a3b5663bd4dc1954ed7c8715e9ff50f7"
	previous := buildinfo.Commit
	buildinfo.Commit = sha
	t.Cleanup(func() { buildinfo.Commit = previous })

	mw, err := APIKeyAuth(APIKeyOptions{APIKey: "s3cr3t"})
	if err != nil {
		t.Fatal(err)
	}
	r := NewRouter(ServerOptions{})
	r.Get("/admin", func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusOK) })
	h := mw(r)

	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/health/build", nil))
	if rec.Code != http.StatusOK || rec.Body.String() == "" {
		t.Fatalf("GET /health/build without key = %d %q, want 200", rec.Code, rec.Body)
	}
	if want := `"commit":"` + sha + `"`; !strings.Contains(rec.Body.String(), want) {
		t.Fatalf("body = %q, want it to carry %s", rec.Body, want)
	}
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/admin", nil))
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("GET /admin without key = %d, want 401", rec.Code)
	}
}

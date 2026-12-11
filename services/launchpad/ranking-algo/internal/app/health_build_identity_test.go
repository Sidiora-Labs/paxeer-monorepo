package app

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/Sidiora-Technologies/KindleLaunch/shared/buildinfo"
	sharedhttp "github.com/Sidiora-Technologies/KindleLaunch/shared/http"
	sharedprocess "github.com/Sidiora-Technologies/KindleLaunch/shared/process"
)

// TestHealthListenerServesBuildIdentity builds the plain health listener the
// way Run does when the service also opens its TLS listener, over a router from
// the shared constructor, and checks that GET /health/build answers with the
// shared build identity document while liveness and readiness answer as before.
func TestHealthListenerServesBuildIdentity(t *testing.T) {
	previous := buildinfo.Commit
	buildinfo.Commit = ""
	t.Cleanup(func() { buildinfo.Commit = previous })

	tracker := sharedprocess.NewTracker()
	if err := tracker.SetReady(); err != nil {
		t.Fatal(err)
	}
	healthy := func(context.Context) error { return nil }
	shared := sharedhttp.NewRouter(sharedhttp.ServerOptions{Health: sharedhttp.HealthDeps{State: tracker.Ready, DB: healthy, Redis: healthy}})
	router := runtimeHandler(tracker, trustedGatewayIngress(shared, "gateway.invalid", "0000"), nil)
	listener := httptest.NewServer(healthOnlyHandler(router))
	defer listener.Close()

	want := httptest.NewRecorder()
	buildinfo.Handler(want, httptest.NewRequest(http.MethodGet, "/health/build", nil))
	status, header, body := healthListenerAnswer(t, listener, http.MethodGet, "/health/build")
	if status != http.StatusOK {
		t.Fatalf("GET /health/build = %d %s", status, body)
	}
	if body != want.Body.String() || header.Get("Content-Type") != want.Header().Get("Content-Type") || header.Get("Cache-Control") != want.Header().Get("Cache-Control") {
		t.Fatalf("GET /health/build = %q (%v), want %q (%v)", body, header, want.Body.String(), want.Header())
	}
	var document map[string]any
	if err := json.Unmarshal([]byte(body), &document); err != nil {
		t.Fatalf("body %q: %v", body, err)
	}
	if len(document) != 1 || document["commit"] != buildinfo.Unknown {
		t.Fatalf("document = %v, want {commit: %q}", document, buildinfo.Unknown)
	}

	head := httptest.NewRecorder()
	shared.ServeHTTP(head, httptest.NewRequest(http.MethodHead, "/health/build", nil))
	if status, _, _ := healthListenerAnswer(t, listener, http.MethodHead, "/health/build"); status != head.Code {
		t.Fatalf("HEAD /health/build = %d, shared constructor answers %d", status, head.Code)
	}

	for _, path := range []string{"/health/live", "/health/ready"} {
		direct := httptest.NewRecorder()
		router.ServeHTTP(direct, httptest.NewRequest(http.MethodGet, path, nil))
		status, header, body := healthListenerAnswer(t, listener, http.MethodGet, path)
		if status != http.StatusOK || status != direct.Code || header.Get("Content-Type") != direct.Header().Get("Content-Type") {
			t.Fatalf("GET %s = %d %q, router answers %d %q", path, status, body, direct.Code, direct.Body.String())
		}
		got, wantAnswer := healthAnswerShape(t, body), healthAnswerShape(t, direct.Body.String())
		if got != wantAnswer || !strings.Contains(got, `"status":"ok"`) {
			t.Fatalf("GET %s = %s, want %s", path, got, wantAnswer)
		}
	}
	if status, _, _ := healthListenerAnswer(t, listener, http.MethodGet, "/health/builds"); status != http.StatusNotFound {
		t.Fatalf("GET /health/builds = %d, want 404", status)
	}
}

func healthListenerAnswer(t *testing.T, listener *httptest.Server, method, path string) (int, http.Header, string) {
	t.Helper()
	request, err := http.NewRequest(method, listener.URL+path, nil)
	if err != nil {
		t.Fatal(err)
	}
	response, err := listener.Client().Do(request)
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	body, err := io.ReadAll(response.Body)
	if err != nil {
		t.Fatal(err)
	}
	return response.StatusCode, response.Header, string(body)
}

// healthAnswerShape drops the fields of a liveness or readiness answer that
// change from one request to the next (time, memory in use).
func healthAnswerShape(t *testing.T, body string) string {
	t.Helper()
	var answer map[string]any
	if err := json.Unmarshal([]byte(body), &answer); err != nil {
		t.Fatalf("body %q: %v", body, err)
	}
	delete(answer, "timestamp")
	if checks, ok := answer["checks"].(map[string]any); ok {
		delete(checks, "memory_alloc_mb")
	}
	shape, err := json.Marshal(answer)
	if err != nil {
		t.Fatal(err)
	}
	return string(shape)
}

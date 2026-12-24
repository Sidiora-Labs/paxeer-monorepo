package log

import (
	"bytes"
	"context"
	"crypto/tls"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

type redactionStringer string

func (s redactionStringer) String() string { return string(s) }

type redactionLogValuer string

func (v redactionLogValuer) LogValue() slog.Value { return slog.StringValue(string(v)) }

type nilError struct{}

func (*nilError) Error() string { return "nil error" }

type nilStringer struct{}

func (*nilStringer) String() string { return "nil stringer" }

type nilLogValuer struct{}

func (*nilLogValuer) LogValue() slog.Value { return slog.StringValue("nil logvaluer") }

type formLogValuer struct{ group bool }

func (v formLogValuer) LogValue() slog.Value {
	if v.group {
		return slog.GroupValue(slog.String("url", "ws://form-redaction.example/long-form-path"))
	}
	return slog.IntValue(7)
}

func capturedError(value any) string {
	var lines bytes.Buffer
	NewTo(&lines, "svc", "info").Error("node request failed", slog.Any("err", value))
	return lines.String()
}

func assertNodePartsAbsent(t *testing.T, line string, parts ...string) {
	t.Helper()
	for _, part := range parts {
		if strings.Contains(line, part) {
			t.Fatalf("log contains node detail %q: %s", part, line)
		}
	}
}

func TestNodeAddressNeverInLines(t *testing.T) {
	secretPath := "/candle-redaction-path"
	secretQuery := "token=never-log-this"
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/status-500" {
			w.WriteHeader(http.StatusInternalServerError)
			_, _ = io.WriteString(w, r.URL.Path)
			return
		}
		time.Sleep(100 * time.Millisecond)
	}))
	serverURL := server.URL + secretPath + "?" + secretQuery
	RegisterNodeURLs(serverURL)
	client := server.Client()

	// A real HTTP client supplies the URL-bearing timeout and status errors.
	timeoutClient := &http.Client{Timeout: 5 * time.Millisecond}
	_, timeoutErr := timeoutClient.Get(serverURL)
	if timeoutErr == nil {
		t.Fatal("timeout request unexpectedly succeeded")
	}
	statusURL := server.URL + "/status-500?" + secretQuery
	response, err := client.Get(statusURL)
	if err != nil {
		t.Fatal(err)
	}
	body, readErr := io.ReadAll(response.Body)
	response.Body.Close()
	if readErr != nil {
		t.Fatal(readErr)
	}
	server.Close()

	refusedURL := serverURL
	failedLookupURL := "http://lookup-redaction-host.invalid" + secretPath + "?" + secretQuery
	RegisterNodeURLs(failedLookupURL)
	transport := &http.Transport{DialContext: func(context.Context, string, string) (net.Conn, error) {
		return nil, &net.DNSError{Name: "lookup-redaction-host.invalid", Err: "no such host"}
	}}
	_, lookupErr := (&http.Client{Transport: transport}).Get(failedLookupURL)
	transport.CloseIdleConnections()
	tlsServer := httptest.NewTLSServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {}))
	tlsURL := tlsServer.URL + secretPath
	RegisterNodeURLs(tlsURL)
	_, certificateErr := (&http.Client{Transport: &http.Transport{TLSClientConfig: &tls.Config{MinVersion: tls.VersionTLS13}}}).Get(tlsURL)
	tlsServer.Close()

	cases := map[string]error{
		"time-out":           timeoutErr,
		"connection refused": fmt.Errorf("request %q: %w", refusedURL, &net.OpError{Op: "dial", Net: "tcp", Err: errors.New("connect: connection refused")}),
		"status 500 body":    fmt.Errorf("rpc status %d: %s", response.StatusCode, body),
		"wrong certificate":  fmt.Errorf("tls: failed to verify certificate for %q", serverURL),
		"certificate":        certificateErr,
		"failed lookup":      lookupErr,
		"malformed address":  errors.New(`parse "://bad/candle-redaction-path": missing protocol scheme`),
		"wrapped":            fmt.Errorf("outer: %w", timeoutErr),
		"joined":             errors.Join(timeoutErr, errors.New("second cause")),
	}
	for name, err := range cases {
		t.Run(name, func(t *testing.T) {
			line := capturedError(err)
			assertNodePartsAbsent(t, line, server.URL, secretPath, secretQuery, "lookup-redaction-host.invalid")
			if !strings.Contains(line, "context deadline exceeded") && !strings.Contains(line, "connection refused") && !strings.Contains(line, "500") && !strings.Contains(line, "certificate") && !strings.Contains(line, "no such host") && !strings.Contains(line, "missing protocol") && !strings.Contains(line, "second cause") {
				t.Fatalf("log lost readable cause: %s", line)
			}
		})
	}
}

func TestNodeErrorKindUnchanged(t *testing.T) {
	sentinel := context.DeadlineExceeded
	RegisterNodeURLs("https://user:pass@node-kind-redaction.example/candle-redaction-path?token=x")
	err := fmt.Errorf("outer: %w", sentinel)
	_ = capturedError(err)
	if !errors.Is(err, sentinel) {
		t.Fatal("logging changed the original error")
	}
}

func TestPlainLinesUnchanged(t *testing.T) {
	line := `slashes / dates 2026-12-24 paths /rpc /v1 other https://foreign.example/rpc`
	var output bytes.Buffer
	NewTo(&output, "svc", "info").Info("plain", slog.String("line", line))
	if !strings.Contains(output.String(), `"line":"`+line+`"`) {
		t.Fatalf("plain line changed: %s", output.String())
	}
}

func TestTrailingSlashAddress(t *testing.T) {
	RegisterNodeURLs("HTTP://TRAILING-SLASH-REDACTION.EXAMPLE/")
	line := capturedError(errors.New("dial tcp TRAILING-SLASH-REDACTION.EXAMPLE:443: connection refused; keep /rpc and /v1"))
	assertNodePartsAbsent(t, line, "TRAILING-SLASH-REDACTION.EXAMPLE")
	if !strings.Contains(line, "/rpc") || !strings.Contains(line, "/v1") || !strings.Contains(line, "connection refused") {
		t.Fatalf("unrelated slash text changed or cause lost: %s", line)
	}
}

func TestGroupedAndNestedValuesRedact(t *testing.T) {
	RegisterNodeURLs("ws://group-redaction.example/long-group-path?secret=group")
	value := slog.Group("details",
		slog.Any("joined", errors.Join(errors.New("ws://group-redaction.example/long-group-path?secret=group"), errors.New("kept cause"))),
		slog.Any("values", []any{
			redactionStringer("ws://group-redaction.example/long-group-path?secret=group"),
			redactionLogValuer("ws://group-redaction.example/long-group-path?secret=group"),
		}),
	)
	var output bytes.Buffer
	NewTo(&output, "svc", "info").Error("grouped", value)
	assertNodePartsAbsent(t, output.String(), "group-redaction.example", "long-group-path", "secret=group")
	if !strings.Contains(output.String(), "kept cause") {
		t.Fatalf("joined cause was lost: %s", output.String())
	}
}

func TestForeignURLKeepsHostAndPath(t *testing.T) {
	line := capturedError(errors.New("foreign https://user:password@foreign.example/readable-path?secret=hidden"))
	if !strings.Contains(line, "foreign.example/readable-path") || strings.Contains(line, "password") || strings.Contains(line, "secret=hidden") {
		t.Fatalf("foreign URL was handled incorrectly: %s", line)
	}
}

func TestLettersThatChangeLength(t *testing.T) {
	address := "http://letters-redaction.example/long-letter-path"
	RegisterNodeURLs(address)
	line := "before İ and Ⱥ, " + address + ", after İ and Ⱥ"
	got := redactNodeText(line)
	if !strings.Contains(got, "before İ and Ⱥ, ") || !strings.Contains(got, ", after İ and Ⱥ") {
		t.Fatalf("non-ASCII bytes moved: %q", got)
	}
	assertNodePartsAbsent(t, got, "letters-redaction.example", "long-letter-path")
}

func TestShortPathStaysReadable(t *testing.T) {
	RegisterNodeURLs("http://short-path-redaction.example/rpc")
	line := "paths /rpc /v1 and host short-path-redaction.example:80"
	got := redactNodeText(line)
	if !strings.Contains(got, "/rpc") || !strings.Contains(got, "/v1") {
		t.Fatalf("short paths were hidden: %q", got)
	}
	if strings.Contains(got, "short-path-redaction.example") {
		t.Fatalf("registered host was not hidden: %q", got)
	}
}

func TestPercentEncodedAddressIsHidden(t *testing.T) {
	address := "https://encoded-redaction.example/long-encoded-path?token=encoded"
	RegisterNodeURLs(address)
	encoded := strings.ReplaceAll(strings.ReplaceAll(address, ":", "%3A"), "/", "%2F")
	line := redactNodeText("request " + encoded)
	assertNodePartsAbsent(t, line, "encoded-redaction.example", "long-encoded-path", "token=encoded")
}

func TestNilValuesDoNotPanic(t *testing.T) {
	var errValue *nilError
	var stringerValue *nilStringer
	var logValue *nilLogValuer
	line := capturedError([]any{errValue, stringerValue, logValue})
	if line == "" {
		t.Fatal("nil values produced no log line")
	}
}

func TestLogValuerFormsStayIntact(t *testing.T) {
	RegisterNodeURLs("ws://form-redaction.example/long-form-path")
	var output bytes.Buffer
	NewTo(&output, "svc", "info").Info("forms", slog.Any("group", formLogValuer{group: true}), slog.Any("number", formLogValuer{}))
	line := output.String()
	if !strings.Contains(line, `"group":{"url":"***REDACTED_NODE***"}`) || !strings.Contains(line, `"number":7`) {
		t.Fatalf("LogValuer forms changed: %s", line)
	}
}

func BenchmarkPlainLineRedaction(b *testing.B) {
	RegisterNodeURLs("https://benchmark-redaction.example/long-benchmark-path")
	logger := NewTo(io.Discard, "svc", "info")
	for i := 0; i < b.N; i++ {
		logger.Info("plain", slog.String("line", "ordinary line with no node address"))
	}
}

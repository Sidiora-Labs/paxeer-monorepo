// Package log is the structured JSON logger factory for every service,
// replacing the TS pino createLogger (shared/src/logger). It uses stdlib
// log/slog, lowercases level labels to match pino, and redacts the secret-
// bearing keys pino redacted (DATABASE_URL, REDIS_URL, REDIS_BULL_URL,
// authorization) so secrets are never logged (SECTION 17 security).
package log

import (
	"fmt"
	"io"
	"log/slog"
	"net/url"
	"os"
	"reflect"
	"regexp"
	"sort"
	"strings"
	"sync"
)

// redactKeys are attribute keys whose values are replaced with the censor.
var redactKeys = map[string]struct{}{
	"DATABASE_URL":   {},
	"REDIS_URL":      {},
	"REDIS_BULL_URL": {},
	"authorization":  {},
	"Authorization":  {},
}

const censor = "***REDACTED***"

const nodeCensor = "***REDACTED_NODE***"

var (
	nodeURLsMu sync.RWMutex
	nodeParts  []string
	urlPattern = regexp.MustCompile(`(?i)\b(?:https?|wss?)://[^\s"'<>]+`)
)

// RegisterNodeURLs records the configured node addresses before a client can
// return an error containing one. Only useful URL components are registered so
// a root path does not turn every slash in an unrelated line into a redaction.
func RegisterNodeURLs(rawURLs ...string) {
	nodeURLsMu.Lock()
	defer nodeURLsMu.Unlock()
	for _, raw := range rawURLs {
		raw = strings.TrimSpace(raw)
		if raw == "" {
			continue
		}
		addNodePart(raw)
		// Errors sometimes carry a percent-escaped copy of the complete URL.
		addNodePart(url.PathEscape(raw))
		addNodePart(url.QueryEscape(raw))
		parsed, err := url.Parse(raw)
		if err != nil {
			continue
		}
		for _, scheme := range []string{"http", "ws", "https", "wss"} {
			if parsed.Scheme == scheme {
				continue
			}
			if (parsed.Scheme == "http" || parsed.Scheme == "ws") && (scheme == "http" || scheme == "ws") ||
				(parsed.Scheme == "https" || parsed.Scheme == "wss") && (scheme == "https" || scheme == "wss") {
				copyURL := *parsed
				copyURL.Scheme = scheme
				addNodePart(copyURL.String())
			}
		}
		user := ""
		if parsed.User != nil {
			user = parsed.User.String()
		}
		for _, part := range []string{parsed.Host, parsed.Hostname(), user} {
			if part != "" {
				addNodePart(part)
			}
		}
		for _, path := range []string{parsed.Path, parsed.EscapedPath(), parsed.RawPath} {
			if len(path) < 8 {
				continue
			}
			addNodePart(path)
			for _, segment := range strings.Split(strings.Trim(path, "/"), "/") {
				if len(segment) >= 8 {
					addNodePart(segment)
				}
			}
		}
		if parsed.RawQuery != "" {
			addNodePart(parsed.RawQuery)
			addNodePart("?" + parsed.RawQuery)
		}
	}
	sort.SliceStable(nodeParts, func(i, j int) bool { return len(nodeParts[i]) > len(nodeParts[j]) })
}

func addNodePart(part string) {
	for _, existing := range nodeParts {
		if strings.EqualFold(existing, part) {
			return
		}
	}
	nodeParts = append(nodeParts, part)
}

func replaceFold(text, part, replacement string) string {
	if part == "" {
		return text
	}
	var out strings.Builder
	start := 0
	for start < len(text) {
		found := -1
		for i := start; i+len(part) <= len(text); i++ {
			match := true
			for j := range part {
				if asciiFold(text[i+j]) != asciiFold(part[j]) {
					match = false
					break
				}
			}
			if match {
				found = i
				break
			}
		}
		if found < 0 {
			break
		}
		i := found
		out.WriteString(text[start:i])
		out.WriteString(replacement)
		start = i + len(part)
	}
	if start == 0 {
		return text
	}
	out.WriteString(text[start:])
	return out.String()
}

func asciiFold(b byte) byte {
	if b >= 'A' && b <= 'Z' {
		return b + ('a' - 'A')
	}
	return b
}

func redactForeignURL(raw string) string {
	parsed, err := url.Parse(raw)
	if err != nil {
		return raw
	}
	result := raw
	if parsed.User != nil {
		user := parsed.User.String()
		if user != "" {
			result = replaceFold(result, user+"@", nodeCensor+"@")
		}
	}
	if parsed.RawQuery != "" {
		if i := strings.IndexByte(result, '?'); i >= 0 {
			result = result[:i+1] + nodeCensor
		}
	}
	return result
}

func redactNodeText(text string) string {
	nodeURLsMu.RLock()
	defer nodeURLsMu.RUnlock()
	for _, part := range nodeParts {
		text = replaceFold(text, part, nodeCensor)
	}
	return urlPattern.ReplaceAllStringFunc(text, redactForeignURL)
}

func redactAny(value any) any {
	if isNilValue(value) {
		return value
	}
	switch value := value.(type) {
	case error:
		return redactNodeText(value.Error())
	case fmt.Stringer:
		return redactNodeText(value.String())
	case slog.LogValuer:
		return redactSlogAny(value.LogValue().Resolve())
	case slog.Value:
		return redactSlogValue(value)
	case []any:
		out := make([]any, len(value))
		for i, item := range value {
			out[i] = redactAny(item)
		}
		return out
	default:
		return value
	}
}

func redactSlogAny(value slog.Value) any {
	switch value.Kind() {
	case slog.KindString:
		return redactNodeText(value.String())
	case slog.KindAny:
		return redactAny(value.Any())
	case slog.KindGroup:
		attrs := append([]slog.Attr(nil), value.Group()...)
		for i := range attrs {
			attrs[i].Value = redactSlogValue(attrs[i].Value)
		}
		return slog.GroupValue(attrs...)
	default:
		return value.Any()
	}
}

func redactSlogValue(value slog.Value) slog.Value {
	switch value.Kind() {
	case slog.KindString:
		return slog.StringValue(redactNodeText(value.String()))
	case slog.KindAny:
		return slog.AnyValue(redactAny(value.Any()))
	case slog.KindGroup:
		attrs := append([]slog.Attr(nil), value.Group()...)
		for i := range attrs {
			attrs[i].Value = redactSlogValue(attrs[i].Value)
		}
		return slog.GroupValue(attrs...)
	default:
		return value
	}
}

func isNilValue(value any) bool {
	if value == nil {
		return true
	}
	v := reflect.ValueOf(value)
	switch v.Kind() {
	case reflect.Chan, reflect.Func, reflect.Interface, reflect.Map, reflect.Pointer, reflect.Slice:
		return v.IsNil()
	default:
		return false
	}
}

// NewRedactingWriter keeps standard-library fatal lines safe after startup.
func NewRedactingWriter(w io.Writer) io.Writer {
	return redactingWriter{w: w}
}

type redactingWriter struct{ w io.Writer }

func (w redactingWriter) Write(p []byte) (int, error) {
	redacted := redactNodeText(string(p))
	_, err := io.WriteString(w.w, redacted)
	if err != nil {
		return 0, err
	}
	return len(p), nil
}

// ParseLevel maps a level string (debug|info|warn|error) to a slog.Level,
// defaulting to info for unknown values (parity with the TS default).
func ParseLevel(level string) slog.Level {
	switch strings.ToLower(strings.TrimSpace(level)) {
	case "debug":
		return slog.LevelDebug
	case "warn":
		return slog.LevelWarn
	case "error":
		return slog.LevelError
	default:
		return slog.LevelInfo
	}
}

// New returns a JSON logger tagged with the service name at the given level.
// Output goes to stdout.
func New(service, level string) *slog.Logger {
	return NewTo(os.Stdout, service, level)
}

// NewTo is New with an explicit writer, used by tests to capture output.
func NewTo(w io.Writer, service, level string) *slog.Logger {
	h := slog.NewJSONHandler(w, &slog.HandlerOptions{
		Level:       ParseLevel(level),
		ReplaceAttr: replaceAttr,
	})
	return slog.New(h).With(slog.String("service", service))
}

func replaceAttr(_ []string, a slog.Attr) slog.Attr {
	// Lowercase the level label to match pino ({level: "info"}).
	if a.Key == slog.LevelKey {
		if lvl, ok := a.Value.Any().(slog.Level); ok {
			a.Value = slog.StringValue(strings.ToLower(lvl.String()))
		}
		return a
	}
	if _, ok := redactKeys[a.Key]; ok {
		a.Value = slog.StringValue(censor)
		return a
	}
	a.Value = redactSlogValue(a.Value)
	return a
}

package account

import (
	"encoding/hex"
	"encoding/json"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	sharedauth "github.com/Sidiora-Technologies/KindleLaunch/shared/auth"
)

func sessionAction(action string) bool {
	switch action {
	case "watchlist.update", "watchlist.remove", "preferences.update", "profile.update":
		return true
	}
	return false
}

// Identity checks the session CSRF hash and allowed Origin on cookie mutations.
// Present only the supplied bearer through that introspection path. Never accept
// a browser cookie in place of the bearer or trust an unrelated access cookie.
func csrfIdentityRequest(r *http.Request) (*http.Request, bool) {
	token, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
	csrf := r.Header.Get("X-CSRF-Token")
	if !ok || token == "" || len(r.Header.Values("Authorization")) != 1 || len(r.Header.Values("Origin")) != 1 || r.Header.Get("Origin") == "" || len(r.Header.Values("X-CSRF-Token")) != 1 || len(csrf) != 64 || r.URL.RawPath != "" || r.URL.RawQuery != "" {
		return nil, false
	}
	if _, err := hex.DecodeString(csrf); err != nil {
		return nil, false
	}
	cookie := &http.Cookie{Name: "__Host-kindle_access", Value: token}
	if cookie.Valid() != nil {
		return nil, false
	}
	probe := r.Clone(r.Context())
	probe.Header.Del("Authorization")
	probe.Header.Del("Cookie")
	probe.AddCookie(cookie)
	return probe, true
}

const sessionWritesPerMinute = 60

type sessionWriteLimit struct {
	sync.Mutex
	minute int64
	counts map[string]int
}

func (l *sessionWriteLimit) allow(w http.ResponseWriter, r *http.Request, id string) bool {
	now := time.Now()
	minute := now.Unix() / 60
	l.Lock()
	if minute != l.minute {
		l.minute = minute
		l.counts = make(map[string]int)
	}
	allowed := l.counts[id] < sessionWritesPerMinute
	if allowed {
		l.counts[id]++
	}
	l.Unlock()
	if allowed {
		return true
	}
	retry := int(60 - now.Unix()%60)
	ms := retry * 1000
	w.Header().Set("Retry-After", strconv.Itoa(retry))
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "private, no-store")
	w.WriteHeader(http.StatusTooManyRequests)
	_ = json.NewEncoder(w).Encode(WireError{Code: "RATE_LIMITED", Message: "RATE_LIMITED", RequestID: requestID(r).String(), Retryable: true, RetryAfterMS: &ms, FieldErrors: []FieldError{}})
	return false
}

func hasOperation(r *http.Request, transport sharedauth.OperationTransport) bool {
	// Even an empty or partial envelope must pass signature verification.
	return len(r.Header.Values(transport.EnvelopeHeader)) != 0 || len(r.Header.Values(transport.SignatureHeader)) != 0
}

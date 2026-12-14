package http

import (
	"context"
	"crypto/sha256"
	"fmt"
	"net"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/go-chi/chi/v5/middleware"
	"github.com/redis/go-redis/v9"

	v2 "github.com/Sidiora-Technologies/KindleLaunch/shared/interfaces/v2"
)

// RateLimitOptions configures the rate-limit middleware (parity with TS
// rate-limit.ts). Redis is used when set; otherwise a per-process in-memory
// store is local development compatibility only, not a distributed quota.
// A configured Redis outage fails closed; weighted production budgets use policy.Take.
type RateLimitOptions struct {
	Max         int
	Window      time.Duration
	Redis       *redis.Client
	KeyFunc     func(*http.Request) string
	RoutePrefix string
	// Namespace separates service quotas on a shared Redis database.
	Namespace string
}

// RateLimit returns a chi-compatible middleware enforcing the limit, setting
// X-RateLimit-* headers and returning 429 when exceeded (i12 load-shedding).
func RateLimit(opts RateLimitOptions) func(http.Handler) http.Handler {
	maxN := opts.Max
	if maxN <= 0 {
		maxN = 100
	}
	window := opts.Window
	if window <= 0 {
		window = 60 * time.Second
	}
	keyFunc := opts.KeyFunc
	if keyFunc == nil {
		keyFunc = clientIP
	}
	store := newMemStore()

	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if opts.RoutePrefix != "" && r.URL.Path != strings.TrimSuffix(opts.RoutePrefix, "/") && !strings.HasPrefix(r.URL.Path, strings.TrimSuffix(opts.RoutePrefix, "/")+"/") {
				next.ServeHTTP(w, r)
				return
			}
			principal := keyFunc(r)
			if principal == "" || len(principal) > 512 {
				WriteErrorEnvelope(w, http.StatusBadRequest, CodeFieldInvalid, "invalid request principal", false, 0, []v2.FieldError{{Pointer: "", Rule: RulePrincipal}}, nil)
				return
			}
			key := opts.RoutePrefix + ":" + principal

			read := r.Method == http.MethodGet || r.Method == http.MethodHead
			if opts.Namespace != "" {
				key = opts.Namespace + ":" + key
			}
			var ticket reservation
			if opts.Redis != nil {
				var err error
				ticket, err = checkRedis(r.Context(), opts.Redis, key, maxN, window)
				if err != nil {
					WriteErrorEnvelope(w, http.StatusServiceUnavailable, CodeDependencyUnavailable, "request budget unavailable", true, 0, nil, &v2.ErrorDetails{Dependency: v2.Optional[string]{Present: true, Value: "request_budget"}})
					return
				}
			} else {
				ticket = store.reserve(key, maxN, window)
			}

			w.Header().Set("X-RateLimit-Limit", strconv.Itoa(maxN))
			w.Header().Set("X-RateLimit-Remaining", strconv.Itoa(ticket.remaining))
			if !ticket.allowed {
				seconds := max(1, int((ticket.wait+time.Second-1)/time.Second))
				WriteRateLimited(w, seconds, "rate limit exceeded, try again in "+strconv.Itoa(seconds)+"s")
				return
			}
			if !read {
				next.ServeHTTP(w, r)
				return
			}
			// Reserve before dispatch to bound concurrent work. Preserve streaming
			// and upgrade support and only refund a final unavailable response.
			response := middleware.NewWrapResponseWriter(w, r.ProtoMajor)
			next.ServeHTTP(response, r)
			if response.Status() == http.StatusServiceUnavailable {
				if opts.Redis == nil {
					store.refund(key, ticket.resetAt)
				} else {
					ctx, cancel := context.WithTimeout(context.WithoutCancel(r.Context()), 250*time.Millisecond)
					defer cancel()
					// A failed refund conservatively keeps the charge.
					refundRedis.Run(ctx, opts.Redis, []string{redisLimitKey(key)}, ticket.resetAt.UnixMilli())
				}
			}
		})
	}
}

type reservation struct {
	allowed   bool
	remaining int
	wait      time.Duration
	resetAt   time.Time
}

func redisLimitKey(key string) string {
	return fmt.Sprintf("ratelimit:%x", sha256.Sum256([]byte(key)))
}

// Return the decision and remaining TTL atomically. Denials never extend the
// window or consume space freed by an in-flight 503. Redis 7's absolute
// expiry identifies this window even when a slow request outlives it.
var reserveRedis = redis.NewScript(`local n = tonumber(redis.call('GET', KEYS[1]) or '0')
local allowed = n < tonumber(ARGV[1])
if allowed then n = redis.call('INCR', KEYS[1]) end
local ttl = redis.call('PTTL', KEYS[1])
if ttl < 0 then
  redis.call('PEXPIRE', KEYS[1], ARGV[2])
  ttl = tonumber(ARGV[2])
end
return {allowed and 1 or 0, n, ttl, redis.call('PEXPIRETIME', KEYS[1])}`)

var refundRedis = redis.NewScript(`if redis.call('PEXPIRETIME', KEYS[1]) == tonumber(ARGV[1])
  and tonumber(redis.call('GET', KEYS[1])) > 0 then
  return redis.call('DECR', KEYS[1])
end
return 0`)

func checkRedis(ctx context.Context, rdb *redis.Client, key string, maxN int, window time.Duration) (reservation, error) {
	values, err := reserveRedis.Run(ctx, rdb, []string{redisLimitKey(key)}, maxN, max(1, window.Milliseconds())).Int64Slice()
	if err != nil {
		return reservation{}, err
	}
	return reservation{allowed: values[0] == 1, remaining: max(0, maxN-int(values[1])), wait: time.Duration(values[2]) * time.Millisecond, resetAt: time.UnixMilli(values[3])}, nil
}

type memEntry struct {
	count   int
	resetAt time.Time
}

type memStore struct {
	mu        sync.Mutex
	entries   map[string]memEntry
	lastSweep time.Time
}

func newMemStore() *memStore {
	return &memStore{entries: make(map[string]memEntry), lastSweep: time.Now()}
}

func (s *memStore) reserve(key string, maxN int, window time.Duration) reservation {
	now := time.Now()
	s.mu.Lock()
	defer s.mu.Unlock()

	// Opportunistic sweep (no background goroutine -> no leak).
	if now.Sub(s.lastSweep) > time.Minute {
		for k, e := range s.entries {
			if !e.resetAt.After(now) {
				delete(s.entries, k)
			}
		}
		s.lastSweep = now
	}

	e, ok := s.entries[key]
	if len(key) > 512 || !ok && len(s.entries) >= 10000 {
		return reservation{wait: window}
	}
	if !e.resetAt.After(now) {
		e = memEntry{resetAt: now.Add(window)}
	}
	allowed := e.count < maxN
	if allowed {
		e.count++
		s.entries[key] = e
	}
	return reservation{allowed: allowed, remaining: max(0, maxN-e.count), wait: e.resetAt.Sub(now), resetAt: e.resetAt}
}

func (s *memStore) refund(key string, resetAt time.Time) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if e := s.entries[key]; e.count > 0 && e.resetAt.Equal(resetAt) {
		e.count--
		s.entries[key] = e
	}
}

func clientIP(r *http.Request) string {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}

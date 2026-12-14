package http

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/redis/go-redis/v9"
)

func TestReadQuota(t *testing.T) {
	opt, err := redis.ParseURL(sharedTestRedisURL(t))
	if err != nil {
		t.Fatal(err)
	}
	client := redis.NewClient(opt)
	defer client.Close()
	for _, db := range []*redis.Client{nil, client} {
		limiter := func(service string) http.Handler {
			return RateLimit(RateLimitOptions{Max: 1, Window: time.Minute, Redis: db, Namespace: service})(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.URL.Path == "/pending" {
					w.WriteHeader(503)
					return
				}
				w.WriteHeader(200)
			}))
		}
		api := limiter("api")
		request := func(h http.Handler, method, path string, status int) *httptest.ResponseRecorder {
			t.Helper()
			w := httptest.NewRecorder()
			h.ServeHTTP(w, httptest.NewRequest(method, path, nil))
			if w.Code != status {
				t.Fatalf("%s %s: got %d want %d", method, path, w.Code, status)
			}
			return w
		}
		for i := 0; i < 4; i++ {
			request(api, "GET", "/pending", 503)
		}
		request(api, "GET", "/known", 200)
		request(api, "GET", "/retry", 429)
		request(limiter("portfolio"), "GET", "/history", 200)
		writes := limiter("writes")
		request(writes, "POST", "/pending", 503)
		request(writes, "POST", "/pending", 429)
		if db != nil {
			ctx := context.Background()
			key := redisLimitKey("api::192.0.2.1")
			expires, err := db.PExpireTime(ctx, key).Result()
			if err != nil || expires <= 0 {
				t.Fatal(expires, err)
			}
			if !db.PExpire(ctx, key, 4500*time.Millisecond).Val() {
				t.Fatal("missing bucket")
			}
			// An old reservation cannot refund the next window.
			if err := refundRedis.Run(ctx, db, []string{key}, expires.Milliseconds()).Err(); err != nil {
				t.Fatal(err)
			}
			denied := request(api, "GET", "/retry", 429)
			if got := denied.Header().Get("Retry-After"); got != "5" {
				t.Fatal(got)
			}
			if got := db.Get(ctx, key).Val(); got != "1" {
				t.Fatal(got)
			}
		}
	}
}

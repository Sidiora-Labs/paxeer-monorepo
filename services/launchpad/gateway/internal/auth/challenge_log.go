package auth

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"net/netip"
	"strconv"
	"strings"
	"sync/atomic"
	"time"

	"github.com/go-chi/chi/v5/middleware"
)

type challengeLogKey struct{}
type challengeLog struct {
	class, state string
	start        time.Time
}

// ObserveChallenges wraps the public listener outside the real-IP rewrite.
// Pin the same count key for login, reauthentication and wallet linking.
func ObserveChallenges(next http.Handler, web, edges []netip.Prefix) http.Handler {
	var nextSample atomic.Int64
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost || (r.URL.Path != "/v2/auth/challenges" && r.URL.Path != "/v2/auth/reauth/challenges" && r.URL.Path != "/v2/me/wallet-links/challenges") {
			next.ServeHTTP(w, r)
			return
		}
		start := time.Now()
		ingress := resolveChallengeIngress(r, web, edges)
		r = r.WithContext(context.WithValue(r.Context(), challengeIPKey{}, limitAddress(ingress.client)))
		if r.URL.Path != "/v2/auth/challenges" {
			next.ServeHTTP(w, r)
			return
		}
		entry := &challengeLog{start: start, class: "other"}
		due := nextSample.Load()
		if entry.start.UnixNano() >= due && nextSample.CompareAndSwap(due, entry.start.Add(time.Minute).UnixNano()) {
			logChallengeIngress(r, ingress, web, edges)
		}
		writer := middleware.NewWrapResponseWriter(w, r.ProtoMajor)
		next.ServeHTTP(writer, r.WithContext(context.WithValue(r.Context(), challengeLogKey{}, entry)))
		// Include early 503s from draining or setting the ingress read deadline.
		if writer.Status() == http.StatusServiceUnavailable {
			entry.write()
		}
	})
}

func (entry *challengeLog) write() {
	slog.Error("identity challenge unavailable", "class", entry.class, "sqlstate", entry.state)
}

func recordChallengeError(ctx context.Context, err error) {
	var public *PublicError
	if errors.As(err, &public) && public.Status != http.StatusServiceUnavailable {
		return
	}
	entry, _ := ctx.Value(challengeLogKey{}).(*challengeLog)
	if entry == nil {
		// The identity routes can also be mounted without the public listener.
		entry = &challengeLog{class: "other"}
		defer entry.write()
	}
	var failure *challengeFailure
	if errors.As(err, &failure) {
		entry.class, entry.state = failure.class, failure.state
	}
}

// Emit only classes and positions, even for invalid fields.
func logChallengeIngress(r *http.Request, ingress challengeIngress, web, edges []netip.Prefix) {
	realFields := r.Header.Values("X-Real-IP")
	var real netip.Addr
	if len(realFields) == 1 {
		real = ingressLiteral(realFields[0])
	}
	match := "none"
	classes := []string{}

	for _, field := range r.Header.Values("X-Forwarded-For") {
		for raw := range strings.SplitSeq(field, ",") {
			hop := ingressLiteral(raw)
			if hop.IsValid() && hop == real {
				match = strconv.Itoa(len(classes))
			}
			switch {
			case !hop.IsValid():
				classes = append(classes, "bad")
			case inProxyRange(hop, web) || inProxyRange(hop, edges):
				classes = append(classes, "trusted")
			default:
				if ingressAddressClass(hop) != "public" {
					classes = append(classes, "private")
				} else {
					classes = append(classes, "public")
				}
			}
		}
	}
	source := "connection"
	if ingress.client != ingress.peer {
		source = "forwarded"
	}
	slog.Info("identity challenge ingress", "xff_hops", len(classes), "xff_classes", classes, "real_ip_present", len(realFields) > 0, "real_ip_hop", match, "peer_class", ingressAddressClass(ingress.peer), "peer_trusted", ingress.trusted, "counted_source", source)
}

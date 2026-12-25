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
// Only the sampled request parses headers here. The router alone selects the IP.
func ObserveChallenges(next http.Handler, trusted []netip.Prefix) http.Handler {
	var nextSample atomic.Int64
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost || r.URL.Path != "/v2/auth/challenges" {
			next.ServeHTTP(w, r)
			return
		}
		entry := &challengeLog{start: time.Now(), class: "other"}
		due := nextSample.Load()
		if entry.start.UnixNano() >= due && nextSample.CompareAndSwap(due, entry.start.Add(time.Minute).UnixNano()) {
			logChallengeIngress(r, trusted)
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

// Match shared/http's literal and mapped-address rules. Never log the parsed
// address, even for malformed fields or when a trusted proxy is also private.
func logChallengeIngress(r *http.Request, trusted []netip.Prefix) {
	parse := func(raw string) netip.Addr {
		addr, err := netip.ParseAddr(strings.TrimSpace(raw))
		if err != nil || addr.Zone() != "" {
			return netip.Addr{}
		}
		return addr.Unmap()
	}
	isTrusted := func(addr netip.Addr) bool {
		for _, prefix := range trusted {
			if prefix.Addr().Is4In6() && prefix.Bits() >= 96 {
				prefix = netip.PrefixFrom(prefix.Addr().Unmap(), prefix.Bits()-96)
			}
			if prefix.Contains(addr) {
				return true
			}
		}
		return false
	}
	peerTrusted := isTrusted(parse(identityClientIP(r)))
	realFields := r.Header.Values("X-Real-IP")
	var real netip.Addr
	if len(realFields) == 1 {
		real = parse(realFields[0])
	}
	match := "none"
	classes := []string{}
	bad, untrusted := false, false
	for _, field := range r.Header.Values("X-Forwarded-For") {
		for raw := range strings.SplitSeq(field, ",") {
			hop := parse(raw)
			if hop.IsValid() && hop == real {
				match = strconv.Itoa(len(classes))
			}
			switch {
			case !hop.IsValid():
				classes = append(classes, "bad")
				bad = true
			case isTrusted(hop):
				classes = append(classes, "trusted")
			default:
				untrusted = true
				if hop.IsPrivate() || hop.IsLoopback() || hop.IsLinkLocalUnicast() {
					classes = append(classes, "private")
				} else {
					classes = append(classes, "public")
				}
			}
		}
	}
	source := "connection"
	if peerTrusted && !bad && untrusted {
		source = "forwarded"
	}
	if peerTrusted && len(classes) == 0 && real.IsValid() {
		source = "real-ip"
	}
	slog.Info("identity challenge ingress", "xff_hops", len(classes), "xff_classes", classes, "real_ip_present", len(realFields) > 0, "real_ip_hop", match, "peer_trusted", peerTrusted, "counted_source", source)
}

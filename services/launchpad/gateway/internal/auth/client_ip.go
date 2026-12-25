package auth

import (
	"net/http"
	"net/netip"
	"strings"
)

var carrierNAT = netip.MustParsePrefix("100.64.0.0/10")

func ingressAddressClass(a netip.Addr) string {
	switch {
	case !a.IsValid():
		return "unknown"
	case a.IsLoopback():
		return "loopback"
	case carrierNAT.Contains(a):
		return "carrier-NAT"
	case a.Is6() && a.IsPrivate():
		return "unique-local IPv6"
	case a.IsPrivate() || a.IsLinkLocalUnicast():
		return "private"
	case !a.IsGlobalUnicast():
		return "unknown"
	default:
		return "public"
	}
}

func ingressLiteral(raw string) netip.Addr {
	a, err := netip.ParseAddr(strings.TrimSpace(raw))
	if err != nil || a.Zone() != "" {
		return netip.Addr{}
	}
	return a.Unmap()
}

func inProxyRange(a netip.Addr, trusted []netip.Prefix) bool {
	for _, prefix := range trusted {
		if prefix.Addr().Is4In6() && prefix.Bits() >= 96 {
			prefix = netip.PrefixFrom(prefix.Addr().Unmap(), prefix.Bits()-96)
		}
		if prefix.Contains(a) {
			return true
		}
	}
	return false
}

type challengeIngress struct {
	peer, client netip.Addr
	trusted      bool
}

// Only the site proxy can vouch for a two-hop chain. Its upstream edge
// must replace both headers, and the site appends the second hop. An edge
// reaching the gateway directly must report a single hop. Never use an
// arbitrary leftmost value from a chain a caller could have extended.
func resolveChallengeIngress(r *http.Request, web, edges []netip.Prefix) challengeIngress {
	peer := connectionIP(r)
	d := challengeIngress{peer: peer, client: peer}
	if !(peer.IsPrivate() || peer.IsLoopback() || carrierNAT.Contains(peer)) {
		return d
	}
	site := inProxyRange(peer, web)
	d.trusted = site || inProxyRange(peer, edges)
	real, xff := r.Header.Values("X-Real-IP"), r.Header.Values("X-Forwarded-For")
	if !d.trusted || len(real) != 1 || len(xff) != 1 {
		return d
	}
	first, second, two := strings.Cut(xff[0], ",")
	if two != site || (two && ingressAddressClass(ingressLiteral(second)) != "public") {
		return d
	}
	visitor := ingressLiteral(first)
	if ingressAddressClass(visitor) == "public" && visitor == ingressLiteral(real[0]) {
		d.client = visitor
	}
	return d
}

// Keep a bare address for issuer validation and HMAC input, with host
// bits cleared for IPv6. IPv4-mapped clients share the IPv4 bucket.
func limitAddress(addr netip.Addr) string {
	// Unknown peers share one valid limiter key. Never recover their
	// identity from headers or let arbitrary RemoteAddr text split it.
	if !addr.IsValid() {
		return netip.IPv4Unspecified().String()
	}
	addr = addr.Unmap()
	if addr.Is6() {
		addr = netip.PrefixFrom(addr, 64).Masked().Addr()
	}
	return addr.String()
}

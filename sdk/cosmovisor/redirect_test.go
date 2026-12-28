package cosmovisor_test

import (
	"crypto/tls"
	"crypto/x509"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/Sidiora-Labs/Paxeer-X-Network/sdk/cosmovisor"
	"github.com/stretchr/testify/require"
)

func TestRedirectHTTPS(t *testing.T) {
	// The downloader uses http.DefaultTransport. Keep these cases serial.
	roots := x509.NewCertPool()
	serve := func(handler http.HandlerFunc) string {
		s := httptest.NewTLSServer(handler)
		t.Cleanup(s.Close)
		roots.AddCert(s.Certificate())
		return s.URL
	}
	const query = "Signature=test%2Bvalue%3D&Expires=123"
	payload := []byte("verified binary")
	var hits atomic.Int32
	asset := serve(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		if r.URL.RawQuery != query || r.Header.Get("Accept-Encoding") != "identity" || r.Referer() != "" {
			t.Error("unexpected asset query or headers")
		}
		switch r.URL.Path {
		case "/private":
			_, _ = w.Write(payload)
		case "/broken":
			w.Header().Set("Location", "/private%zz?"+query)
			w.WriteHeader(http.StatusFound)
		default:
			t.Error("unexpected asset path")
		}
	})
	plain, httpHits := checksumServer(t, func(http.ResponseWriter, *http.Request) {})
	final := asset + "/private?" + query
	targets := map[string]string{
		"/5":         final,
		"/downgrade": plain + "/private?" + query,
		"/userinfo":  strings.Replace(final, "://", "://user@", 1),
		"/fragment":  final + "#part",
		"/scheme":    strings.Replace(final, "https:", "ftp:", 1),
		"/malformed": asset + "/broken?" + query,
	}
	for i := 0; i < 5; i++ {
		targets[fmt.Sprintf("/%d", i)] = fmt.Sprintf("/%d?%s", i+1, query)
	}
	doc := []byte(binaryMap(pinnedURL(asset+"/private", payload)))
	origin := serve(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Accept-Encoding") != "identity" || r.Referer() != "" {
			t.Error("unexpected request headers")
		}
		switch r.URL.Path {
		case "/reference":
			http.Redirect(w, r, "/map?"+query, http.StatusTemporaryRedirect)
		case "/map":
			_, _ = w.Write(doc)
		default:
			w.Header().Set("Location", targets[r.URL.Path])
			w.WriteHeader(http.StatusFound)
		}
	})
	old := http.DefaultTransport
	tr := &http.Transport{TLSClientConfig: &tls.Config{RootCAs: roots}}
	http.DefaultTransport = tr
	t.Cleanup(func() {
		http.DefaultTransport = old
		tr.CloseIdleConnections()
	})

	for _, tc := range []struct {
		name, path string
		wantHits   int32
	}{
		{"allowed", "/1", 1},
		{"six", "/0", 0},
		{"downgrade", "/downgrade", 0},
		{"userinfo", "/userinfo", 0},
		{"fragment", "/fragment", 0},
		{"scheme", "/scheme", 0},
		{"malformed", "/malformed", 1},
		{"wrong-pin", "/5", 1},
		{"signed-query", "/5", 1},
		{"reference", "/reference", 0},
		{"wrong-reference", "/reference", 0},
	} {
		t.Run(tc.name, func(t *testing.T) {
			cfg := checksumConfig(t)
			address := origin + tc.path
			info := &cosmovisor.UpgradeInfo{Name: "v2", Info: binaryMap(pinnedURL(address, payload))}
			switch tc.name {
			case "wrong-pin":
				info.Info = binaryMap(pinnedURL(address, nil))
			case "reference":
				info.Info = pinnedURL(address, doc)
			case "wrong-reference":
				info.Info = pinnedURL(address, nil)
			}
			before := hits.Load()
			if tc.name == "reference" {
				got, err := cosmovisor.GetDownloadURL(info)
				require.NoError(t, err)
				require.Equal(t, pinnedURL(asset+"/private", payload), got)
			} else {
				err := cosmovisor.DownloadBinary(cfg, info)
				switch tc.name {
				case "allowed", "signed-query":
					require.NoError(t, err)
					got, err := os.ReadFile(cfg.UpgradeBin(info.Name))
					require.NoError(t, err)
					require.Equal(t, payload, got)
				default:
					require.Error(t, err)
					if tc.name == "wrong-pin" || tc.name == "wrong-reference" {
						require.ErrorContains(t, err, "checksum mismatch")
					}
					for _, part := range []string{asset, "/private", "/broken", "Signature", "test%2Bvalue"} {
						require.NotContains(t, err.Error(), part)
					}
					_, err = os.Lstat(cfg.UpgradeDir(info.Name))
					require.ErrorIs(t, err, os.ErrNotExist)
				}
			}
			require.Equal(t, tc.wantHits, hits.Load()-before)
			require.Zero(t, httpHits.Load())
		})
	}
}

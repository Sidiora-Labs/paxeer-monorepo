package cosmovisor_test

import (
	"archive/tar"
	"archive/zip"
	"bytes"
	"compress/gzip"
	"crypto/sha256"
	"crypto/sha512"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/Sidiora-Labs/Paxeer-X-Network/sdk/cosmovisor"
	"github.com/stretchr/testify/require"
)

func pinnedURL(address string, body []byte) string {
	return fmt.Sprintf("%s?checksum=sha256:%x", address, sha256.Sum256(body))
}

func binaryMap(address string) string {
	return fmt.Sprintf(`{"binaries":{"any":%q}}`, address)
}

func checksumConfig(t *testing.T) *cosmovisor.Config {
	return &cosmovisor.Config{Home: t.TempDir(), Name: "autod", AllowDownloadBinaries: true}
}

func checksumZip(t *testing.T, files ...string) []byte {
	t.Helper()
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	for i := 0; i < len(files); i += 2 {
		w, err := zw.Create(files[i])
		require.NoError(t, err)
		_, err = w.Write([]byte(files[i+1]))
		require.NoError(t, err)
	}
	require.NoError(t, zw.Close())
	return buf.Bytes()
}

func checksumServer(t *testing.T, handler http.HandlerFunc) (string, *atomic.Int32) {
	var calls atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		handler(w, r)
	}))
	t.Cleanup(server.Close)
	return server.URL, &calls
}

func TestChecksumPolicy(t *testing.T) {
	base, calls := checksumServer(t, func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte("payload"))
	})
	valid := pinnedURL(base+"/daemon", []byte("payload"))
	for name, address := range map[string]string{
		"missing":        base + "/daemon",
		"empty":          base + "?checksum=",
		"duplicate":      valid + "&checksum=sha256:" + strings.Repeat("0", 64),
		"md5":            base + "?checksum=md5:" + strings.Repeat("0", 32),
		"sha1":           base + "?checksum=sha1:" + strings.Repeat("0", 40),
		"short256":       base + "?checksum=sha256:abc",
		"long512":        base + "?checksum=sha512:" + strings.Repeat("a", 130),
		"nonhex":         base + "?checksum=sha256:" + strings.Repeat("z", 64),
		"file":           base + "?checksum=file:" + base + "/sums",
		"other-address":  valid + "&url=" + base + "/other",
		"archive-option": valid + "&archive=false",
		"fragment":       valid + "#fragment",
		"credentials":    strings.Replace(valid, "://", "://user@", 1),
	} {
		for kind, doc := range map[string]string{"reference": address, "binary": binaryMap(address)} {
			t.Run(kind+"/"+name, func(t *testing.T) {
				cfg := checksumConfig(t)
				before := calls.Load()
				err := cosmovisor.DownloadBinary(cfg, &cosmovisor.UpgradeInfo{Name: "v2", Info: doc})
				if err == nil {
					t.Error("accepted invalid download")
				}
				if got := calls.Load() - before; got != 0 {
					t.Errorf("made %d requests before refusal", got)
				}
				_, err = os.Lstat(cfg.UpgradeDir("v2"))
				require.ErrorIs(t, err, os.ErrNotExist)
			})
		}
	}
	// Only inspect inline maps here. The original downloader could dispatch
	// these forms to external programs or read the local filesystem.
	for name, address := range map[string]string{
		"forced":          "git::" + valid,
		"relative":        pinnedURL("./daemon", nil),
		"absolute":        pinnedURL("/daemon", nil),
		"file-url":        pinnedURL("file:///daemon", nil),
		"scheme-relative": strings.TrimPrefix(valid, "http:"),
	} {
		t.Run("inline/"+name, func(t *testing.T) {
			_, err := cosmovisor.GetDownloadURL(&cosmovisor.UpgradeInfo{Info: binaryMap(address)})
			require.Error(t, err)
		})
	}
}

func TestChecksumVerifiedDownloads(t *testing.T) {
	const daemon = "verified executable"
	var compressed bytes.Buffer
	gz := gzip.NewWriter(&compressed)
	tw := tar.NewWriter(gz)
	require.NoError(t, tw.WriteHeader(&tar.Header{Name: "bin/autod", Mode: 0644, Size: int64(len(daemon))}))
	_, err := tw.Write([]byte(daemon))
	require.NoError(t, err)
	require.NoError(t, tw.Close())
	require.NoError(t, gz.Close())

	for name, body := range map[string][]byte{
		"bundle.tar.gz": compressed.Bytes(),
		"raw":           []byte(daemon),
		"single.zip":    checksumZip(t, "renamed", daemon),
		"root.zip":      checksumZip(t, "notes", "longer than the executable", "autod", daemon),
		"bin.zip":       checksumZip(t, "bin/autod", daemon, "notes", "ignored"),
	} {
		t.Run(name, func(t *testing.T) {
			cfg := checksumConfig(t)
			base, calls := checksumServer(t, func(w http.ResponseWriter, r *http.Request) {
				if r.URL.RawQuery != "" {
					t.Error("checksum sent to origin")
				}
				_, _ = w.Write(body)
			})
			address := fmt.Sprintf("%s/%s?checksum=sha512:%X", base, name, sha512.Sum512(body))
			ref := []byte(binaryMap(address))
			refBase, refs := checksumServer(t, func(w http.ResponseWriter, r *http.Request) { _, _ = w.Write(ref) })
			info := &cosmovisor.UpgradeInfo{Name: "v2", Info: pinnedURL(refBase+"/ref", ref)}
			require.NoError(t, cosmovisor.DoUpgrade(cfg, info))
			require.EqualValues(t, 1, refs.Load())
			require.EqualValues(t, 1, calls.Load())
			bin := cfg.UpgradeBin(info.Name)
			require.NoError(t, cosmovisor.EnsureBinary(bin))
			got, err := os.ReadFile(bin)
			require.NoError(t, err)
			require.Equal(t, daemon, string(got))
		})
	}
}

func TestChecksumFailureAndManualRetry(t *testing.T) {
	for _, name := range []string{"reference", "raw", "archive.zip", "invalid.zip", "missing.zip", "link.zip", "redirect", "status"} {
		t.Run(name, func(t *testing.T) {
			cfg := checksumConfig(t)
			body := []byte("daemon")
			switch name {
			case "archive.zip":
				body = checksumZip(t, "bin/autod", "daemon", "notes", "text")
			case "missing.zip":
				body = checksumZip(t, "one", "1", "two", "2")
			case "link.zip":
				var buf bytes.Buffer
				zw := zip.NewWriter(&buf)
				h := &zip.FileHeader{Name: "autod"}
				h.SetMode(os.ModeSymlink | 0777)
				link, err := zw.CreateHeader(h)
				require.NoError(t, err)
				_, err = link.Write([]byte("unused"))
				require.NoError(t, err)
				require.NoError(t, zw.Close())
				body = buf.Bytes()
			case "reference":
				unused, requests := checksumServer(t, func(w http.ResponseWriter, r *http.Request) { t.Error("followed unverified reference") })
				t.Cleanup(func() { require.Zero(t, requests.Load()) })
				body = []byte(binaryMap(pinnedURL(unused, nil)))
			}
			base, calls := checksumServer(t, func(w http.ResponseWriter, r *http.Request) {
				if name == "redirect" && r.URL.Path == "/redirect" {
					http.Redirect(w, r, "/other", http.StatusFound)
					return
				}
				if name == "status" {
					w.WriteHeader(http.StatusNotFound)
				}
				_, _ = w.Write(body)
			})
			expected := body
			if name == "reference" || name == "raw" || name == "archive.zip" {
				expected = []byte("wrong")
			}
			address := pinnedURL(base+"/"+name, expected)
			info := &cosmovisor.UpgradeInfo{Name: "v2", Info: binaryMap(address)}
			if name == "reference" {
				info.Info = address
			}
			err := cosmovisor.DoUpgrade(cfg, info)
			require.Error(t, err)
			if !bytes.Equal(expected, body) {
				require.ErrorContains(t, err, "checksum")
			}
			require.EqualValues(t, 1, calls.Load())
			_, err = os.Lstat(cfg.UpgradeDir(info.Name))
			require.ErrorIs(t, err, os.ErrNotExist)
			bin := cfg.UpgradeBin(info.Name)
			require.NoError(t, os.MkdirAll(filepath.Dir(bin), 0755))
			require.NoError(t, os.WriteFile(bin, []byte("manual"), 0755))
			require.NoError(t, cosmovisor.DoUpgrade(cfg, info))
			require.EqualValues(t, 1, calls.Load())
			current, err := cfg.CurrentBin()
			require.NoError(t, err)
			require.Equal(t, bin, current)
		})
	}
}

func TestChecksumDefaultOff(t *testing.T) {
	cfg := checksumConfig(t)
	require.NoError(t, os.MkdirAll(cfg.Root(), 0755))
	t.Setenv("DAEMON_HOME", cfg.Home)
	t.Setenv("DAEMON_NAME", cfg.Name)
	t.Setenv("DAEMON_LOG_BUFFER_SIZE", "")
	t.Setenv("DAEMON_ALLOW_DOWNLOAD_BINARIES", "")
	cfg, err := cosmovisor.GetConfigFromEnv()
	require.NoError(t, err)
	require.False(t, cfg.AllowDownloadBinaries)
	base, calls := checksumServer(t, func(w http.ResponseWriter, r *http.Request) { _, _ = w.Write([]byte("daemon")) })
	info := &cosmovisor.UpgradeInfo{Name: "v2", Info: binaryMap(pinnedURL(base, []byte("daemon")))}
	require.ErrorContains(t, cosmovisor.DoUpgrade(cfg, info), "disabled")
	require.Zero(t, calls.Load())
}

func TestChecksumReferenceRejectsUncheckedBinary(t *testing.T) {
	binary, calls := checksumServer(t, func(w http.ResponseWriter, r *http.Request) { _, _ = w.Write([]byte("unchecked")) })
	doc := []byte(binaryMap(binary))
	ref, refs := checksumServer(t, func(w http.ResponseWriter, r *http.Request) { _, _ = w.Write(doc) })
	cfg := checksumConfig(t)
	err := cosmovisor.DownloadBinary(cfg, &cosmovisor.UpgradeInfo{Name: "v2", Info: pinnedURL(ref, doc)})
	require.ErrorContains(t, err, "checksum")
	require.EqualValues(t, 1, refs.Load())
	require.Zero(t, calls.Load())
	_, err = os.Lstat(cfg.UpgradeDir("v2"))
	require.ErrorIs(t, err, os.ErrNotExist)
}

func TestChecksumPreservesManualInstallation(t *testing.T) {
	cfg := checksumConfig(t)
	bin := cfg.UpgradeBin("v2")
	body := []byte("download")
	base, _ := checksumServer(t, func(w http.ResponseWriter, r *http.Request) {
		// Simulate an operator placing a binary during the download.
		if err := os.MkdirAll(filepath.Dir(bin), 0755); err != nil {
			t.Error(err)
		}
		if err := os.WriteFile(bin, []byte("manual"), 0755); err != nil {
			t.Error(err)
		}
		_, _ = w.Write(body)
	})
	err := cosmovisor.DownloadBinary(cfg, &cosmovisor.UpgradeInfo{Name: "v2", Info: binaryMap(pinnedURL(base, body))})
	require.Error(t, err)
	got, err := os.ReadFile(bin)
	require.NoError(t, err)
	require.Equal(t, "manual", string(got))
}

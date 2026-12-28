package cosmovisor

import (
	"bytes"
	"crypto/sha256"
	"crypto/sha512"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"hash"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"time"
)

// DoUpgrade will be called after the log message has been parsed and the process has terminated.
// We can now make any changes to the underlying directory without interference and leave it
// in a state, so we can make a proper restart
func DoUpgrade(cfg *Config, info *UpgradeInfo) error {
	// Simplest case is to switch the link
	err := EnsureBinary(cfg.UpgradeBin(info.Name))
	if err == nil {
		// we have the binary - do it
		return cfg.SetCurrentUpgrade(info.Name)
	}
	// if auto-download is disabled, we fail
	if !cfg.AllowDownloadBinaries {
		return fmt.Errorf("binary not present, downloading disabled: %w", err)
	}

	// if the dir is there already, don't download either
	if _, err := os.Stat(cfg.UpgradeDir(info.Name)); !os.IsNotExist(err) {
		return errors.New("upgrade dir already exists, won't overwrite")
	}

	// If not there, then we try to download it... maybe
	if err := DownloadBinary(cfg, info); err != nil {
		return fmt.Errorf("cannot download binary: %w", err)
	}

	// and then set the binary again
	if err := EnsureBinary(cfg.UpgradeBin(info.Name)); err != nil {
		return fmt.Errorf("downloaded binary doesn't check out: %w", err)
	}

	return cfg.SetCurrentUpgrade(info.Name)
}

// DownloadBinary installs only a verified executable, never archive-supplied paths.
func DownloadBinary(cfg *Config, info *UpgradeInfo) error {
	if !filepath.IsLocal(cfg.Name) || filepath.Base(cfg.Name) != cfg.Name || cfg.Name == "." ||
		info.Name == "" || info.Name == "." || info.Name == ".." {
		return errors.New("invalid daemon or upgrade name")
	}
	dest := cfg.UpgradeDir(info.Name)
	if _, err := os.Lstat(dest); !os.IsNotExist(err) {
		return errors.New("upgrade destination unavailable, won't overwrite")
	}
	source, err := resolveDownload(info)
	if err != nil {
		return err
	}
	parent := filepath.Dir(dest)
	if err := os.MkdirAll(parent, 0755); err != nil {
		return err
	}
	stage, err := os.MkdirTemp(parent, ".download-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(stage)

	payload, err := os.Create(filepath.Join(stage, "payload"))
	if err != nil {
		return err
	}
	defer payload.Close()
	if err := source.fetch(payload, 0); err != nil {
		return fmt.Errorf("binary download: %w", err)
	}
	if _, err := payload.Seek(0, io.SeekStart); err != nil {
		return err
	}

	upgrade := filepath.Join(stage, "upgrade")
	bin := filepath.Join(upgrade, "bin", cfg.Name)
	if err := os.MkdirAll(filepath.Dir(bin), 0755); err != nil {
		return err
	}
	if err := installPayload(payload, source.url.Path, bin); err != nil {
		return fmt.Errorf("preparing binary: %w", err)
	}
	if err := EnsureBinary(bin); err != nil {
		return err
	}
	return publishUpgrade(upgrade, dest)
}

// MarkExecutable will try to set the executable bits if not already set
// Fails if file doesn't exist or we cannot set those bits
func MarkExecutable(path string) error {
	info, err := os.Stat(path)
	if err != nil {
		return fmt.Errorf("stating binary: %w", err)
	}
	// end early if world exec already set
	if info.Mode()&0001 == 1 {
		return nil
	}
	// now try to set all exec bits
	newMode := info.Mode().Perm() | 0111
	return os.Chmod(path, newMode)
}

// UpgradeConfig is expected format for the info field to allow auto-download
type UpgradeConfig struct {
	Binaries map[string]string `json:"binaries"`
}

type download struct {
	address  string
	url      *url.URL
	digest   hash.Hash
	expected []byte
}

func parseDownload(address string) (*download, error) {
	u, err := url.Parse(address)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Hostname() == "" || u.User != nil || strings.ContainsAny(address, "# \\") {
		return nil, errors.New("download requires an absolute HTTP(S) URL without credentials or fragments")
	}
	// Match the entire raw query so alternate keys, duplicates and trailing
	// parameters cannot be silently dropped by a query decoder.
	var digest hash.Hash
	switch {
	case strings.HasPrefix(u.RawQuery, "checksum=sha256:"):
		digest = sha256.New()
	case strings.HasPrefix(u.RawQuery, "checksum=sha512:"):
		digest = sha512.New()
	}
	_, value, _ := strings.Cut(u.RawQuery, ":")
	if digest == nil || len(value) != 2*digest.Size() {
		return nil, errors.New("URL requires exactly one checksum=sha256:<64 hex> or checksum=sha512:<128 hex> query and no other parameters")
	}
	expected, err := hex.DecodeString(value)
	if err != nil {
		return nil, errors.New("checksum must be hexadecimal")
	}
	u.RawQuery = ""
	return &download{address, u, digest, expected}, nil
}

// fetch writes into private storage. Callers may consume it only on success.
func (d *download) fetch(dst io.Writer, limit int64) error {
	client := http.Client{
		Timeout:       15 * time.Minute,
		CheckRedirect: checkDownloadRedirect,
	}
	req, err := http.NewRequest(http.MethodGet, d.url.String(), nil)
	if err != nil {
		return err
	}
	req.Header.Set("Accept-Encoding", "identity")
	resp, err := client.Do(req)
	if err != nil {
		// Transport and Location parsing errors can include signed URLs.
		return errors.New("HTTP request failed")
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("expected HTTP 200, got %d", resp.StatusCode)
	}
	var body io.Reader = resp.Body
	if limit > 0 {
		body = io.LimitReader(body, limit+1)
	}
	n, err := io.Copy(io.MultiWriter(dst, d.digest), body)
	if err != nil {
		return errors.New("failed to save response body")
	}
	if limit > 0 && n > limit {
		return errors.New("download exceeds size limit")
	}
	if !bytes.Equal(d.digest.Sum(nil), d.expected) {
		return errors.New("checksum mismatch")
	}
	if n == 0 {
		return errors.New("empty download")
	}
	return nil
}

func checkDownloadRedirect(req *http.Request, via []*http.Request) error {
	// via includes the initial request. Check the raw header too, since
	// parsing drops an empty fragment delimiter.
	u := req.URL
	if len(via) > 5 || via[0].URL.Scheme != "https" || u.Scheme != "https" ||
		u.Hostname() == "" || u.User != nil || strings.Contains(req.Response.Header.Get("Location"), "#") {
		return http.ErrUseLastResponse
	}
	// Keep signed queries out of subsequent requests' Referer headers.
	req.Header.Del("Referer")
	req.Header.Set("Accept-Encoding", "identity")
	return nil
}

// GetDownloadURL returns the validated binary URL for the current platform.
func GetDownloadURL(info *UpgradeInfo) (string, error) {
	d, err := resolveDownload(info)
	if err != nil {
		return "", err
	}
	return d.address, nil
}

func resolveDownload(info *UpgradeInfo) (*download, error) {
	doc := strings.TrimSpace(info.Info)
	if !strings.HasPrefix(doc, "{") {
		ref, err := parseDownload(doc)
		if err != nil {
			return nil, fmt.Errorf("reference URL: %w", err)
		}
		var buf strings.Builder
		if err := ref.fetch(&buf, 4<<20); err != nil {
			return nil, fmt.Errorf("reference download: %w", err)
		}
		doc = buf.String()
	}
	var config UpgradeConfig
	if err := json.Unmarshal([]byte(doc), &config); err != nil {
		return nil, errors.New("upgrade info doesn't contain binary map")
	}
	address, ok := config.Binaries[OSArch()]
	if !ok {
		address, ok = config.Binaries["any"]
	}
	if !ok {
		return nil, fmt.Errorf("cannot find binary for os/arch: neither %s, nor any", OSArch())
	}
	binary, err := parseDownload(address)
	if err != nil {
		return nil, fmt.Errorf("binary URL: %w", err)
	}
	return binary, nil
}

func OSArch() string {
	return fmt.Sprintf("%s/%s", runtime.GOOS, runtime.GOARCH)
}

// SetCurrentUpgrade sets the named upgrade to be the current link, returns error if this binary doesn't exist
func (cfg *Config) SetCurrentUpgrade(upgradeName string) error {
	staged, err := cfg.stageCurrentUpgrade(upgradeName)
	if err != nil {
		return err
	}
	defer os.RemoveAll(filepath.Dir(staged))

	// Both paths are on the same filesystem. Readers see either the old link
	// or the replacement, including when publication is interrupted.
	link := filepath.Join(cfg.Root(), currentLink)
	if err := os.Rename(staged, link); err != nil {
		return fmt.Errorf("publishing current symlink: %w", err)
	}
	return syncDirectory(cfg.Root())
}

func (cfg *Config) stageCurrentUpgrade(upgradeName string) (string, error) {
	// ensure named upgrade exists
	bin := cfg.UpgradeBin(upgradeName)

	if err := EnsureBinary(bin); err != nil {
		return "", err
	}
	if err := cfg.markInitialized(); err != nil {
		return "", err
	}

	dir, err := os.MkdirTemp(cfg.Root(), ".current-")
	if err != nil {
		return "", fmt.Errorf("staging current symlink: %w", err)
	}
	link := filepath.Join(dir, currentLink)
	if err := os.Symlink(cfg.UpgradeDir(upgradeName), link); err != nil {
		os.RemoveAll(dir)
		return "", fmt.Errorf("creating current symlink: %w", err)
	}
	return link, nil
}

func (cfg *Config) markInitialized() error {
	marker, err := os.OpenFile(filepath.Join(cfg.Root(), initializedFile), os.O_CREATE|os.O_WRONLY, 0600)
	if err != nil {
		return fmt.Errorf("recording initialization: %w", err)
	}
	err = marker.Sync()
	closeErr := marker.Close()
	if err != nil {
		return fmt.Errorf("syncing initialization marker: %w", err)
	}
	if closeErr != nil {
		return fmt.Errorf("closing initialization marker: %w", closeErr)
	}
	return syncDirectory(cfg.Root())
}

func syncDirectory(path string) error {
	dir, err := os.Open(path)
	if err != nil {
		return fmt.Errorf("opening directory for sync: %w", err)
	}
	err = dir.Sync()
	closeErr := dir.Close()
	if err != nil {
		return fmt.Errorf("syncing directory: %w", err)
	}
	if closeErr != nil {
		return fmt.Errorf("closing directory after sync: %w", closeErr)
	}
	return nil
}

// EnsureBinary ensures the file exists and is executable, or returns an error
func EnsureBinary(path string) error {
	info, err := os.Stat(path)
	if err != nil {
		return fmt.Errorf("cannot stat dir %s: %w", path, err)
	}

	if !info.Mode().IsRegular() {
		return fmt.Errorf("%s is not a regular file", info.Name())
	}

	// this checks if the world-executable bit is set (we cannot check owner easily)
	exec := info.Mode().Perm() & 0001
	if exec == 0 {
		return fmt.Errorf("%s is not world executable", info.Name())
	}

	return nil
}

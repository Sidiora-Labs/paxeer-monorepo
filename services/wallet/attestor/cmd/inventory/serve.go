package main

import (
	"bytes"
	"context"
	"crypto/ecdsa"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math/big"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"reflect"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/Sidiora-Labs/Paxeer-X-Network/human/wallet/attestor/internal/auth/agent"
	"github.com/Sidiora-Labs/Paxeer-X-Network/human/wallet/attestor/internal/server"
)

const (
	EnvGatewayURL             = "WALLET_INVENTORY_GATEWAY_URL"
	EnvAdminTokenFile         = "WALLET_INVENTORY_ADMIN_TOKEN_FILE"
	EnvPrivateKeyFile         = "WALLET_INVENTORY_PRIVATE_KEY_FILE"
	EnvIssuer                 = "WALLET_INVENTORY_ISSUER"
	EnvTenant                 = "WALLET_INVENTORY_TENANT"
	EnvStateDir               = "WALLET_INVENTORY_STATE_DIR"
	EnvInterval               = "WALLET_INVENTORY_INTERVAL"
	EnvRenewalMargin          = "WALLET_INVENTORY_RENEWAL_MARGIN"
	EnvMaxGenerationsPerHour  = "WALLET_INVENTORY_MAX_GENERATIONS_PER_HOUR"
	EnvMaxKeysPerOwner        = "WALLET_INVENTORY_MAX_KEYS_PER_OWNER"
	EnvListenAddr             = "WALLET_INVENTORY_LISTEN_ADDR"
	EnvPort                   = "PORT"
	renewalIssueTimeBound     = 5 * time.Second
	defaultServeInterval      = time.Minute
	defaultRenewalMargin      = 10 * 24 * time.Hour
	defaultMaxGenerationsHour = 100
	defaultMaxKeysOwner       = 1000
)

const (
	stateInventoryName = "inventory.jwt"
	statePendingName   = "pending.jwt"
	stateJournalName   = "journal.ndjson"
	requestsPath       = "/v1/admin/custody-inventory/requests"
	admitPath          = "/v1/admin/custody-inventory"
)

var (
	walletKeyIDPattern  = regexp.MustCompile(`^wallet:[^:]+:[^:]+:secp256k1:[0-9]+$`)
	accountKeyIDPattern = regexp.MustCompile(`^account:[^:]+:[^:]+:ed25519:[0-9]+$`)
	signedTextPattern   = regexp.MustCompile(`[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+`)
)

type serveSettings struct {
	gatewayURL         string
	adminToken         string
	privateKeyFile     string
	issuer             string
	tenant             string
	stateDir           string
	interval           time.Duration
	renewalMargin      time.Duration
	maxGenerationsHour int
	maxKeysOwner       int
	listenAddr         string
}

type inventoryService struct {
	settings serveSettings
	private  privateKey
	verifier *agent.SignedVerifier
	client   *http.Client
	now      func() time.Time

	mu        sync.RWMutex
	lastRound time.Time
	journal   journalIndex
}

// privateKey keeps the signing key's concrete type out of the service state.
// The command's existing loader enforces the ownership and mode requirements.
type privateKey = ecdsa.PrivateKey

type requestEnvelope struct {
	InventoryRequests []server.InventoryKey `json:"inventory_requests"`
}

type inventoryDocument struct {
	Sequence string `json:"sequence"`
	Token    string `json:"token"`
}

type postMember struct {
	NodeID   string `json:"node_id"`
	Sequence string `json:"sequence"`
	Error    string `json:"error"`
}

type postResponse struct {
	Sequence string       `json:"sequence"`
	Members  []postMember `json:"members"`
	Retained *bool        `json:"retained"`
}

type journalLine struct {
	Kind       string   `json:"kind"`
	Time       string   `json:"time"`
	Sequence   string   `json:"sequence"`
	KeyID      string   `json:"key_id,omitempty"`
	Owner      string   `json:"owner,omitempty"`
	Curve      string   `json:"curve,omitempty"`
	Operations []string `json:"operations,omitempty"`
	Unapproved int      `json:"unapproved,omitempty"`
}

func runServe(ctx context.Context, getenv func(string) string) error {
	return runServeWithReady(ctx, getenv, nil)
}

func runServeWithReady(ctx context.Context, getenv func(string) string, ready func(string)) error {
	if getenv == nil {
		getenv = os.Getenv
	}
	settings, err := loadServeSettings(getenv)
	if err != nil {
		return err
	}
	key, err := loadPrivateKey(settings.privateKeyFile)
	if err != nil {
		return err
	}
	verifier := &agent.SignedVerifier{Key: &key.PublicKey, Issuer: settings.issuer, Tenant: settings.tenant}
	service := &inventoryService{
		settings: settings,
		private:  *key,
		verifier: verifier,
		client:   &http.Client{Timeout: 15 * time.Second},
	}
	return service.serve(ctx, ready)
}

func loadServeSettings(getenv func(string) string) (serveSettings, error) {
	setting := func(name string, aliases ...string) string {
		if value := strings.TrimSpace(getenv(name)); value != "" {
			return value
		}
		for _, alias := range aliases {
			if value := strings.TrimSpace(getenv(alias)); value != "" {
				return value
			}
		}
		return ""
	}
	settings := serveSettings{
		gatewayURL:         strings.TrimRight(setting(EnvGatewayURL, "WALLET_INVENTORY_GATEWAY"), "/"),
		adminToken:         setting(EnvAdminTokenFile, "WALLET_INVENTORY_BEARER_FILE"),
		privateKeyFile:     setting(EnvPrivateKeyFile, "WALLET_INVENTORY_KEY_FILE"),
		issuer:             setting(EnvIssuer),
		tenant:             setting(EnvTenant),
		stateDir:           setting(EnvStateDir),
		interval:           defaultServeInterval,
		renewalMargin:      defaultRenewalMargin,
		maxGenerationsHour: defaultMaxGenerationsHour,
		maxKeysOwner:       defaultMaxKeysOwner,
	}
	for name, value := range map[string]string{
		EnvGatewayURL:     settings.gatewayURL,
		EnvAdminTokenFile: settings.adminToken,
		EnvPrivateKeyFile: settings.privateKeyFile,
		EnvIssuer:         settings.issuer,
		EnvTenant:         settings.tenant,
		EnvStateDir:       settings.stateDir,
	} {
		if value == "" {
			return serveSettings{}, fmt.Errorf("%s is required", name)
		}
	}
	adminTokenRaw, err := readBounded(settings.adminToken, 1<<20)
	if err != nil || strings.TrimSpace(string(adminTokenRaw)) == "" {
		return serveSettings{}, fmt.Errorf("%s: bearer file is unavailable", EnvAdminTokenFile)
	}
	settings.adminToken = strings.TrimSpace(string(adminTokenRaw))
	u, err := url.Parse(settings.gatewayURL)
	if err != nil || u.Host == "" || (u.Scheme != "http" && u.Scheme != "https") || u.User != nil {
		return serveSettings{}, fmt.Errorf("%s must be an absolute HTTP(S) URL", EnvGatewayURL)
	}
	if settings.interval, err = parseServeDuration(getenv(EnvInterval), defaultServeInterval); err != nil {
		return serveSettings{}, fmt.Errorf("%s: %w", EnvInterval, err)
	}
	if settings.renewalMargin, err = parseServeDuration(getenv(EnvRenewalMargin), defaultRenewalMargin); err != nil {
		return serveSettings{}, fmt.Errorf("%s: %w", EnvRenewalMargin, err)
	}
	if settings.maxGenerationsHour, err = parseServeLimit(getenv(EnvMaxGenerationsPerHour), defaultMaxGenerationsHour); err != nil {
		return serveSettings{}, fmt.Errorf("%s: %w", EnvMaxGenerationsPerHour, err)
	}
	if settings.maxKeysOwner, err = parseServeLimit(getenv(EnvMaxKeysPerOwner), defaultMaxKeysOwner); err != nil {
		return serveSettings{}, fmt.Errorf("%s: %w", EnvMaxKeysPerOwner, err)
	}
	listen := strings.TrimSpace(getenv(EnvListenAddr))
	if listen == "" {
		port := strings.TrimSpace(getenv(EnvPort))
		if port == "" {
			port = "8080"
		}
		if n, parseErr := strconv.Atoi(port); parseErr != nil || n < 1 || n > 65535 {
			return serveSettings{}, fmt.Errorf("%s must be a valid TCP port", EnvPort)
		}
		listen = ":" + port
	}
	settings.listenAddr = listen
	return settings, nil
}

func parseServeDuration(raw string, fallback time.Duration) (time.Duration, error) {
	if strings.TrimSpace(raw) == "" {
		return fallback, nil
	}
	d, err := time.ParseDuration(strings.TrimSpace(raw))
	if err != nil || d <= 0 {
		return 0, errors.New("must be a positive duration")
	}
	return d, nil
}

func parseServeLimit(raw string, fallback int) (int, error) {
	if strings.TrimSpace(raw) == "" {
		return fallback, nil
	}
	n, err := strconv.Atoi(strings.TrimSpace(raw))
	if err != nil || n < 1 || n > 65536 {
		return 0, errors.New("must be an integer from 1 through 65536")
	}
	return n, nil
}

func (s *inventoryService) serve(ctx context.Context, ready func(string)) error {
	if err := os.MkdirAll(s.settings.stateDir, 0o700); err != nil {
		return fmt.Errorf("state directory: %w", err)
	}
	listener, err := net.Listen("tcp", s.settings.listenAddr)
	if err != nil {
		return fmt.Errorf("inventory listener: %w", err)
	}
	serverHTTP := &http.Server{Handler: s.healthHandler(), ReadHeaderTimeout: 5 * time.Second}
	serveErr := make(chan error, 1)
	go func() { serveErr <- serverHTTP.Serve(listener) }()
	if ready != nil {
		ready(listener.Addr().String())
	}

	roundCtx, stop := context.WithCancel(ctx)
	done := make(chan struct{})
	go func() {
		defer close(done)
		s.poll(roundCtx)
	}()
	defer func() {
		stop()
		<-done
	}()

	select {
	case <-ctx.Done():
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = serverHTTP.Shutdown(shutdownCtx)
		return nil
	case err := <-serveErr:
		if errors.Is(err, http.ErrServerClosed) {
			return nil
		}
		return err
	}
}

func (s *inventoryService) healthHandler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("/healthz", func(w http.ResponseWriter, _ *http.Request) {
		s.mu.RLock()
		last := s.lastRound
		s.mu.RUnlock()
		if last.IsZero() || time.Since(last) > 3*s.settings.interval {
			w.WriteHeader(http.StatusServiceUnavailable)
			return
		}
		w.WriteHeader(http.StatusOK)
		_, _ = io.WriteString(w, "ok\n")
	})
	return mux
}

type pollResult struct {
	waitSupported bool
	received      time.Time
	approved      bool
	unapproved    bool
}

func (s *inventoryService) poll(ctx context.Context) {
	for ctx.Err() == nil {
		start := time.Now()
		var result pollResult
		err := s.runRound(ctx, &result)
		// Preserve the fallback cadence for old gateways and errors.
		period := max(time.Second, s.settings.interval)
		if err == nil && result.waitSupported {
			switch {
			case result.approved:
				continue
			case result.unapproved:
				// Count the work already spent on a refused list.
				period = s.settings.interval
			default:
				period = time.Second
				if !result.received.IsZero() {
					start = result.received
				}
			}
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(period - time.Since(start)):
		}
	}
}

func (s *inventoryService) round(ctx context.Context) error {
	return s.runRound(ctx, &pollResult{})
}

func (s *inventoryService) runRound(ctx context.Context, result *pollResult) (roundErr error) {
	step := "read of the state"
	defer func() {
		if roundErr != nil && ctx.Err() == nil {
			message := roundErr.Error()
			if s.settings.adminToken != "" {
				message = strings.ReplaceAll(message, s.settings.adminToken, "[redacted]")
			}
			message = signedTextPattern.ReplaceAllString(message, "[redacted]")
			fmt.Fprintf(os.Stderr, "%s inventory round failed step=%q error=%q\n", time.Now().UTC().Format(time.RFC3339Nano), step, message)
		}
	}()
	path := filepath.Join(s.settings.stateDir, stateInventoryName)
	var current server.WalletInventory
	_, err := os.Lstat(path)
	if errors.Is(err, os.ErrNotExist) {
		step = "first document"
		var token string
		current, token, err = s.fetchFirstInventory(ctx)
		if err != nil {
			return err
		}
		step = "write"
		if err := writeInventory(path, []byte(token+"\n")); err != nil {
			return err
		}
	} else {
		current, err = readInventory(path, s.verifier)
	}
	if err != nil {
		return err
	}
	now := time.Now()
	if s.now != nil {
		now = s.now()
	}
	pendingPath := filepath.Join(s.settings.stateDir, statePendingName)
	step = "read of the kept document"
	var candidate server.WalletInventory
	var token string
	var approvals []server.InventoryKey
	unapproved := 0
	sequenceBase := current.Sequence
	_, err = os.Lstat(pendingPath)
	if err == nil {
		raw, err := readBounded(pendingPath, maxTokenBytes)
		if err != nil {
			return err
		}
		token = strings.TrimSuffix(string(raw), "\n")
		candidate, err = s.checkKeptInventory(token)
		if err != nil {
			return err
		}
		keptSequence, _ := strconv.ParseUint(candidate.Sequence, 10, 64)
		stateSequence, _ := strconv.ParseUint(current.Sequence, 10, 64)
		if keptSequence <= stateSequence {
			step = "write of the kept document"
			if err := os.Remove(pendingPath); err != nil {
				return err
			}
			token = ""
		} else if candidate.ExpiresAt <= now.Unix() {
			sequenceBase = candidate.Sequence
			token = ""
		} else {
			prior := make(map[string]server.InventoryKey, len(current.Keys))
			for _, key := range current.Keys {
				prior[key.KeyID] = key
			}
			for _, key := range candidate.Keys {
				if old, ok := prior[key.KeyID]; !ok || !reflect.DeepEqual(old, key) {
					approvals = append(approvals, key)
				}
			}
		}
	} else if !errors.Is(err, os.ErrNotExist) {
		return err
	}
	if token == "" {
		step = "read of the requests"
		wait := inventoryWait(s.settings.interval)
		if current.ExpiresAt-now.Unix() <= int64(s.settings.renewalMargin/time.Second) {
			wait = 0
		}
		requests, err := s.fetchRequests(ctx, wait, result)
		if err != nil {
			return err
		}
		// Count the hour and decide renewal at response time, after the hold.
		now = time.Now()
		if s.now != nil {
			now = s.now()
		}
		step = "approval"
		var changed bool
		candidate, approvals, unapproved, changed, err = s.approve(current, requests, now)
		if err != nil {
			return err
		}
		// The gateway may still list the document we just posted. An
		// exact replay needs no approval and must not delay a following
		// sign request. A different owner or operation is still a refusal.
		if !changed && unapproved > 0 {
			listed := make(map[string]server.InventoryKey, len(requests))
			for _, key := range requests {
				listed[key.KeyID] = key
			}
			for _, key := range current.Keys {
				if request, ok := listed[key.KeyID]; ok && reflect.DeepEqual(request, key) {
					unapproved--
				}
			}
		}
		result.unapproved = unapproved > 0
		renew := current.ExpiresAt-now.Unix() <= int64(s.settings.renewalMargin/time.Second)
		if !changed && !renew {
			if sequenceBase != current.Sequence {
				step = "write of the kept document"
				if err := os.Remove(pendingPath); err != nil {
					return err
				}
			}
			step = "write"
			if s.journal.unapproved != unapproved {
				if err := s.appendJournal(journalLine{Kind: "round", Time: now.UTC().Format(time.RFC3339Nano), Sequence: current.Sequence, Unapproved: unapproved}); err != nil {
					return err
				}
			}
			s.journal.unapproved = unapproved
			s.markRound(time.Now())
			return nil
		}
		sequence, err := nextInventorySequence(sequenceBase)
		if err != nil {
			return err
		}
		candidate.Sequence = sequence
		if renew {
			candidate.IssuedAt = now.Add(-renewalIssueTimeBound).Unix()
			candidate.ExpiresAt = candidate.IssuedAt + int64(maxLifetime/time.Second)
		}
		token, err = encodeInventory(&s.private, candidate)
		if err != nil {
			return err
		}
		step = "write of the kept document"
		if err := writeInventory(pendingPath, []byte(token+"\n")); err != nil {
			return err
		}
	}
	step = "post"
	if err := s.postConfirmed(ctx, token, candidate); err != nil {
		var refused *inventoryPostError
		if errors.As(err, &refused) && refused.status == http.StatusConflict && refused.code == "custody_inventory_sequence_conflict" {
			inForce, inForceToken, fetchErr := s.fetchFirstInventory(ctx)
			if fetchErr == nil {
				inForceSequence, _ := strconv.ParseUint(inForce.Sequence, 10, 64)
				keptSequence, _ := strconv.ParseUint(candidate.Sequence, 10, 64)
				if inForceSequence >= keptSequence {
					if writeErr := writeInventory(path, []byte(inForceToken+"\n")); writeErr != nil {
						return fmt.Errorf("%w; cannot save document in force", err)
					}
					if removeErr := os.Remove(pendingPath); removeErr != nil {
						return fmt.Errorf("%w; cannot remove kept document", err)
					}
				}
			}
		}
		return err
	}
	step = "write"
	if err := writeInventory(path, []byte(token+"\n")); err != nil {
		return err
	}
	for _, key := range approvals {
		if err := s.appendJournal(journalLine{Kind: "approval", Time: now.UTC().Format(time.RFC3339Nano), Sequence: candidate.Sequence, KeyID: key.KeyID, Owner: key.Owner, Curve: key.Curve, Operations: append([]string(nil), key.Operations...)}); err != nil {
			return err
		}
	}
	if err := s.appendJournal(journalLine{Kind: "round", Time: now.UTC().Format(time.RFC3339Nano), Sequence: candidate.Sequence, Unapproved: unapproved}); err != nil {
		return err
	}
	step = "write of the kept document"
	if err := os.Remove(pendingPath); err != nil {
		return err
	}
	result.approved = len(approvals) > 0
	s.journal.unapproved = unapproved
	s.markRound(time.Now())
	return nil
}

// checkKeptInventory authenticates a kept document without comparing its times.
func (s *inventoryService) checkKeptInventory(token string) (server.WalletInventory, error) {
	var inventory server.WalletInventory
	invalid := errors.New("kept inventory has invalid signature, scope or form")
	if s.verifier == nil || s.verifier.Key == nil || len(token) > maxTokenBytes {
		return inventory, invalid
	}
	parts := strings.Split(token, ".")
	if len(parts) != 3 {
		return inventory, invalid
	}
	header, err := base64.RawURLEncoding.Strict().DecodeString(parts[0])
	var h struct {
		Alg  string `json:"alg"`
		Type string `json:"typ"`
	}
	if err != nil || decodeJSON(header, &h, true) != nil || h.Alg != "ES256" || h.Type != agent.InventoryAudience+"+jwt" {
		return inventory, invalid
	}
	signature, err := base64.RawURLEncoding.Strict().DecodeString(parts[2])
	if err != nil || len(signature) != 64 {
		return inventory, invalid
	}
	digest := sha256.Sum256([]byte(parts[0] + "." + parts[1]))
	if !ecdsa.Verify(s.verifier.Key, digest[:], new(big.Int).SetBytes(signature[:32]), new(big.Int).SetBytes(signature[32:])) {
		return inventory, invalid
	}
	payload, err := base64.RawURLEncoding.Strict().DecodeString(parts[1])
	if err != nil || decodeJSON(payload, &inventory, true) != nil {
		return inventory, invalid
	}
	if inventory.Version != 1 || inventory.Issuer != s.verifier.Issuer || inventory.Tenant != s.verifier.Tenant || inventory.Audience != agent.InventoryAudience {
		return inventory, invalid
	}
	n, err := strconv.ParseUint(inventory.Sequence, 10, 64)
	if err != nil || n == 0 || strconv.FormatUint(n, 10) != inventory.Sequence || validateInventory(inventory) != nil {
		return inventory, invalid
	}
	return inventory, nil
}

func (s *inventoryService) fetchFirstInventory(ctx context.Context) (server.WalletInventory, string, error) {
	var inventory server.WalletInventory
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, s.settings.gatewayURL+admitPath, nil)
	if err != nil {
		return inventory, "", err
	}
	req.Header.Set("Authorization", "Bearer "+s.settings.adminToken)
	response, err := s.client.Do(req)
	if err != nil {
		return inventory, "", err
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		return inventory, "", fmt.Errorf("gateway first inventory returned status %d", response.StatusCode)
	}
	raw, err := io.ReadAll(io.LimitReader(response.Body, maxTokenBytes+1025))
	if err != nil || len(raw) > maxTokenBytes+1024 {
		return inventory, "", errors.New("gateway first inventory is unreadable or exceeds size bound")
	}
	var document inventoryDocument
	if json.Unmarshal(raw, &document) != nil {
		return inventory, "", errors.New("gateway first inventory is invalid")
	}
	if s.verifier.Decode(document.Token, agent.InventoryAudience, maxLifetime, &inventory) != nil || validateInventory(inventory) != nil || document.Sequence != inventory.Sequence {
		return inventory, "", errors.New("gateway first inventory has invalid signature, scope, lifetime or sequence")
	}
	return inventory, document.Token, nil
}

func nextInventorySequence(sequence string) (string, error) {
	n, err := strconv.ParseUint(sequence, 10, 64)
	if err != nil || n == ^uint64(0) {
		return "", errors.New("inventory sequence exhausted")
	}
	return strconv.FormatUint(n+1, 10), nil
}

func inventoryWait(interval time.Duration) time.Duration {
	// The wire format has millisecond precision. Keep five seconds for
	// the response and expire strictly before the 15s HTTP client timeout.
	const maxWait = 10*time.Second - time.Millisecond
	return min(maxWait, max(0, interval-time.Second).Truncate(time.Millisecond))
}

func (s *inventoryService) fetchRequests(ctx context.Context, wait time.Duration, result *pollResult) ([]server.InventoryKey, error) {
	target, err := url.Parse(s.settings.gatewayURL + requestsPath)
	if err != nil {
		return nil, err
	}
	// Bound even an immediate read when the gateway never responds.
	ctx, cancel := context.WithTimeout(ctx, wait+5*time.Second)
	defer cancel()
	if wait > 0 {
		query := target.Query()
		query.Set("wait", strconv.FormatFloat(wait.Seconds(), 'f', 3, 64))
		target.RawQuery = query.Encode()
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, target.String(), nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+s.settings.adminToken)
	sent := time.Now()
	response, err := s.client.Do(req)
	if err != nil {
		return nil, err
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("gateway request list returned status %d", response.StatusCode)
	}
	if time.Since(sent) < time.Second {
		result.received = time.Now()
	}
	result.waitSupported = response.Header.Get("Inventory-Wait") == "1"
	var envelope requestEnvelope
	decoder := json.NewDecoder(io.LimitReader(response.Body, maxTokenBytes+1))
	if err := decoder.Decode(&envelope); err != nil {
		return nil, errors.New("gateway request list is invalid")
	}
	if len(envelope.InventoryRequests) > 65536 {
		return nil, errors.New("gateway request list exceeds key limit")
	}
	return envelope.InventoryRequests, nil
}

func (s *inventoryService) postConfirmed(ctx context.Context, token string, candidate server.WalletInventory) error {
	body, err := json.Marshal(struct {
		Token string `json:"token"`
	}{Token: token})
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, s.settings.gatewayURL+admitPath, strings.NewReader(string(body)))
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+s.settings.adminToken)
	req.Header.Set("Content-Type", "application/json")
	response, err := s.client.Do(req)
	if err != nil {
		return err
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		return refusedInventoryPost(response, candidate)
	}
	var result postResponse
	decoder := json.NewDecoder(io.LimitReader(response.Body, 1<<20))
	if err := decoder.Decode(&result); err != nil || result.Sequence != candidate.Sequence {
		return errors.New("gateway did not confirm the inventory sequence")
	}
	if result.Retained != nil && !*result.Retained {
		return errors.New("gateway did not retain the inventory")
	}
	ids := make(map[string]bool, len(candidate.Members))
	for _, member := range candidate.Members {
		ids[member.ID] = false
	}
	if len(result.Members) != len(candidate.Members) {
		return errors.New("gateway did not confirm every inventory member")
	}
	for _, member := range result.Members {
		if member.Error != "" || member.Sequence != candidate.Sequence {
			return errors.New("gateway did not confirm every inventory member")
		}
		if _, ok := ids[member.NodeID]; !ok || ids[member.NodeID] {
			return errors.New("gateway returned an unexpected inventory member")
		}
		ids[member.NodeID] = true
	}
	for _, held := range ids {
		if !held {
			return errors.New("gateway did not confirm every inventory member")
		}
	}
	return nil
}

type inventoryPostError struct {
	status  int
	code    string
	message string
}

func (e *inventoryPostError) Error() string { return e.message }

func inventoryErrorWord(raw json.RawMessage) string {
	var word string
	if json.Unmarshal(raw, &word) != nil || len(word) == 0 || len(word) > 64 {
		return "unreadable"
	}
	for _, c := range word {
		if (c < 'a' || c > 'z') && (c < '0' || c > '9') && c != '_' {
			return "unreadable"
		}
	}
	return word
}

func refusedInventoryPost(response *http.Response, candidate server.WalletInventory) error {
	refused := &inventoryPostError{status: response.StatusCode, message: fmt.Sprintf("gateway inventory post returned status %d", response.StatusCode)}
	raw, err := io.ReadAll(io.LimitReader(response.Body, 1<<20))
	if err != nil {
		return refused
	}
	var result struct {
		Error   json.RawMessage `json:"error"`
		Members []struct {
			NodeID json.RawMessage `json:"node_id"`
			Error  json.RawMessage `json:"error"`
		} `json:"members"`
	}
	if decodeJSON(raw, &result, false) != nil {
		return refused
	}
	if len(result.Error) != 0 {
		refused.code = inventoryErrorWord(result.Error)
		refused.message += " code=" + refused.code
	}
	ids := make(map[string]bool, len(candidate.Members))
	for _, member := range candidate.Members {
		ids[member.ID] = true
	}
	for _, member := range result.Members {
		if len(member.Error) == 0 || string(member.Error) == `""` {
			continue
		}
		var id string
		if json.Unmarshal(member.NodeID, &id) != nil || !ids[id] {
			id = "unknown"
		}
		refused.message += " member=" + id + " error=" + inventoryErrorWord(member.Error)
	}
	return refused
}

func (s *inventoryService) approve(current server.WalletInventory, requests []server.InventoryKey, now time.Time) (server.WalletInventory, []server.InventoryKey, int, bool, error) {
	candidate := current
	candidate.Keys = append([]server.InventoryKey(nil), current.Keys...)
	index := make(map[string]int, len(candidate.Keys))
	ownerCounts := make(map[string]int)
	for i, key := range candidate.Keys {
		index[key.KeyID] = i
		ownerCounts[key.Owner]++
	}
	generationCount, err := s.recentGenerations(now)
	if err != nil {
		return current, nil, 0, false, err
	}
	approved := make([]server.InventoryKey, 0, len(requests))
	seen := make(map[string]bool, len(requests))
	unapproved := 0
	for _, request := range requests {
		if request.KeyID == "" || seen[request.KeyID] || !validKey(request) {
			unapproved++
			continue
		}
		seen[request.KeyID] = true
		priorIndex, exists := index[request.KeyID]
		if isGenerationRequest(request) {
			if exists || generationCount >= s.settings.maxGenerationsHour || !generationKeyID(request.KeyID, request.Curve) || ownerCounts[request.Owner] >= s.settings.maxKeysOwner {
				unapproved++
				continue
			}
			index[request.KeyID] = len(candidate.Keys)
			candidate.Keys = append(candidate.Keys, request)
			ownerCounts[request.Owner]++
			generationCount++
			approved = append(approved, request)
			continue
		}
		if !isSigningRequest(request) || !exists || !hasOperation(candidate.Keys[priorIndex], "generate") || candidate.Keys[priorIndex].Owner != request.Owner || candidate.Keys[priorIndex].Curve != request.Curve {
			unapproved++
			continue
		}
		candidate.Keys[priorIndex] = request
		approved = append(approved, request)
	}
	if len(approved) == 0 {
		return current, approved, unapproved, false, nil
	}
	if err := validateInventory(candidate); err != nil {
		return current, nil, unapproved, false, err
	}
	return candidate, approved, unapproved, true, nil
}

func generationKeyID(keyID, curve string) bool {
	return (curve == "secp256k1" && walletKeyIDPattern.MatchString(keyID)) || (curve == "ed25519" && accountKeyIDPattern.MatchString(keyID))
}

func isGenerationRequest(key server.InventoryKey) bool {
	return key.PublicKey == "" && key.Epoch == 0 && len(key.Operations) == 1 && key.Operations[0] == "generate"
}

func isSigningRequest(key server.InventoryKey) bool {
	return key.PublicKey != "" && hasOperation(key, "sign")
}

func hasOperation(key server.InventoryKey, wanted string) bool {
	for _, operation := range key.Operations {
		if operation == wanted {
			return true
		}
	}
	return false
}

// Only the polling goroutine accesses this index. Journal timestamps can go
// backwards across a restart. Even an entire block of old timestamps cannot
// prove that the preceding block is old. Validate an unknown prefix once,
// then only read appends. Keep future approvals in case the clock catches up.
type journalIndex struct {
	file        os.FileInfo
	cutoff      time.Time
	generations []time.Time
	unapproved  int
}

func (s *inventoryService) recentGenerations(now time.Time) (int, error) {
	file, err := os.Open(filepath.Join(s.settings.stateDir, stateJournalName))
	if errors.Is(err, os.ErrNotExist) {
		s.journal = journalIndex{}
		return 0, nil
	}
	if err != nil {
		return 0, err
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil {
		return 0, err
	}
	return s.journal.update(file, info, now)
}

const journalBlock = 64 << 10

func (j *journalIndex) update(reader io.ReaderAt, info os.FileInfo, now time.Time) (int, error) {
	cutoff := now.Add(-time.Hour)
	// A replacement, truncation, rewrite, or clock rollback invalidates
	// the prefix. Never discard approvals merely because they are out of order.
	var start int64
	if j.file != nil && os.SameFile(j.file, info) && !cutoff.Before(j.cutoff) &&
		(info.Size() > j.file.Size() || (info.Size() == j.file.Size() && info.ModTime().Equal(j.file.ModTime()))) {
		start = j.file.Size()
	} else {
		*j = journalIndex{}
	}

	if start < info.Size() {
		if err := j.readTail(reader, start, info.Size(), cutoff); err != nil {
			// Do not advance past a partial append or retain a partial count.
			*j = journalIndex{}
			return 0, err
		}
	}
	j.file, j.cutoff = info, cutoff
	count := 0
	keep := j.generations[:0]
	for _, at := range j.generations {
		if at.After(cutoff) {
			keep = append(keep, at)
			if !at.After(now) {
				count++
			}
		}
	}
	j.generations = keep
	return count, nil
}

func (j *journalIndex) readTail(reader io.ReaderAt, start, end int64, cutoff time.Time) error {
	block := make([]byte, journalBlock)
	var fragment []byte
	foundRound := false
	for end > start {
		n := min(int64(len(block)), end-start)
		end -= n
		if _, err := reader.ReadAt(block[:n], end); err != nil {
			return err
		}
		// A block may begin in the middle of a record. Carry that piece
		// back to the preceding block and decode complete records in order.
		data := block[:n]
		if len(fragment) > 0 {
			data = append(data, fragment...)
		}
		first := 0
		if end > start {
			first = bytes.IndexByte(data, '\n') + 1
			if first == 0 {
				first = len(data)
			}
		}
		fragment = append(fragment[:0], data[:first]...)
		dec := json.NewDecoder(bytes.NewReader(data[first:]))
		var lastCount int
		hasRound := false
		for {
			var line journalLine
			err := dec.Decode(&line)
			if errors.Is(err, io.EOF) {
				break
			}
			if err != nil {
				return errors.New("inventory journal is invalid")
			}
			at, err := time.Parse(time.RFC3339Nano, line.Time)
			if err != nil {
				return errors.New("inventory journal time is invalid")
			}
			if line.Kind == "round" {
				lastCount, hasRound = line.Unapproved, true
			}
			if line.Kind == "approval" && at.After(cutoff) && hasString(line.Operations, "generate") {
				j.generations = append(j.generations, at)
			}
		}
		if !foundRound && hasRound {
			j.unapproved = lastCount
			foundRound = true
		}
	}
	return nil
}

func hasString(values []string, wanted string) bool {
	for _, value := range values {
		if value == wanted {
			return true
		}
	}
	return false
}

func (s *inventoryService) appendJournal(line journalLine) error {
	path := filepath.Join(s.settings.stateDir, stateJournalName)
	file, err := os.OpenFile(path, os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o600)
	if err != nil {
		return err
	}
	defer file.Close()
	raw, err := json.Marshal(line)
	if err != nil {
		return err
	}
	if _, err := file.Write(append(raw, '\n')); err != nil {
		return err
	}
	return file.Sync()
}

func (s *inventoryService) markRound(at time.Time) {
	s.mu.Lock()
	s.lastRound = at
	s.mu.Unlock()
}

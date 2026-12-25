package app

import (
	"bytes"
	"context"
	"crypto/ed25519"
	"crypto/tls"
	"crypto/x509"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"math"
	"math/big"
	"net/http"
	"net/http/httptest"
	"net/url"
	"regexp"
	"strings"
	"sync"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/core/api/internal/config"
	"github.com/Sidiora-Technologies/KindleLaunch/core/api/internal/rest"
	"github.com/Sidiora-Technologies/KindleLaunch/core/api/internal/store"
	sharedauth "github.com/Sidiora-Technologies/KindleLaunch/shared/auth"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/canonicalsource"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/chain/nodechoice"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/config/capabilities"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/config/deployment"
	sharedhttp "github.com/Sidiora-Technologies/KindleLaunch/shared/http"
	interfaces "github.com/Sidiora-Technologies/KindleLaunch/shared/interfaces/v2"
	"github.com/ethereum/go-ethereum"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/core/types"
	"github.com/ethereum/go-ethereum/rpc"
	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type requestIdentity interface {
	AuthenticateRequest(context.Context, *http.Request) (sharedauth.IdentityPrincipal, error)
}

func runtimeIdentity(c *config.Config) (sharedauth.MTLSIdentityAuthority, error) {
	caPEM, certPEM, keyPEM, err := c.IdentityTLSMaterial()
	if err != nil {
		return sharedauth.MTLSIdentityAuthority{}, err
	}
	roots := x509.NewCertPool()
	if !roots.AppendCertsFromPEM(caPEM) {
		return sharedauth.MTLSIdentityAuthority{}, errors.New("identity trust roots unavailable")
	}
	cert, err := tls.X509KeyPair(certPEM, keyPEM)
	if err != nil {
		return sharedauth.MTLSIdentityAuthority{}, err
	}
	key, err := base64.RawStdEncoding.Strict().DecodeString(c.IdentitySigningKey)
	if err != nil || len(key) != ed25519.PrivateKeySize {
		return sharedauth.MTLSIdentityAuthority{}, errors.New("identity assertion signing key unavailable")
	}
	transport := &http.Transport{TLSClientConfig: &tls.Config{MinVersion: tls.VersionTLS13, RootCAs: roots, Certificates: []tls.Certificate{cert}}, MaxIdleConns: 20, MaxIdleConnsPerHost: 20, ResponseHeaderTimeout: time.Second}
	issuer := sharedauth.ServiceRequestIssuer{Issuer: c.IdentityIssuer, Audience: c.IdentityAudience, Key: ed25519.PrivateKey(key), Transport: sharedauth.AssertionTransport{AssertionHeader: sharedauth.IdentityAssertionHeader, SignatureHeader: sharedauth.IdentitySignatureHeader}}
	return sharedauth.NewMTLSIdentityAuthority(c.IdentityURL, c.IdentityPeerCertSHA256, &http.Client{Transport: transport, Timeout: 2 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}, issuer)
}

func privateNotificationTLS(c config.Config) (*tls.Config, error) {
	caPEM, certPEM, keyPEM, err := c.IdentityTLSMaterial()
	if err != nil {
		return nil, err
	}
	roots := x509.NewCertPool()
	if !roots.AppendCertsFromPEM(caPEM) {
		return nil, errors.New("private notification trust roots unavailable")
	}
	pair, err := tls.X509KeyPair(certPEM, keyPEM)
	if err != nil {
		return nil, err
	}
	return &tls.Config{
		MinVersion:   tls.VersionTLS13,
		Certificates: []tls.Certificate{pair},
		ClientCAs:    roots,
		ClientAuth:   tls.RequireAndVerifyClientCert,
	}, nil
}

// NetworkAuthorityConfig is the digest-bound network authority document.
type NetworkAuthorityConfig struct {
	SchemaVersion          int                        `json:"schemaVersion"`
	Manifest               deployment.Manifest        `json:"manifest"`
	ReviewedPoolRuntime    string                     `json:"reviewedPoolRuntime"`
	SerialInterfaceSHA256  string                     `json:"serialInterfaceSha256"`
	ExpectedRevisionSHA256 string                     `json:"expectedRevisionSha256"`
	SourceSchema           string                     `json:"sourceSchema"`
	Endpoints              deployment.PublicEndpoints `json:"endpoints"`
	GoAddresses            map[string]string          `json:"goAddresses"`
	FrontendAddresses      map[string]string          `json:"frontendAddresses"`
}

type networkAuthorityConfig = NetworkAuthorityConfig

const (
	authorityRefreshInterval    = 10 * time.Second
	authorityMaxAge             = time.Minute
	authorityAttestationReads   = 8
	authorityAttestationTimeout = 10 * time.Second
	authorityEnvelopeMaxAge     = authorityRefreshInterval + authorityAttestationTimeout
	authorityRecentHeadMaxAge   = authorityMaxAge
	authorityPoolPolicyMaxAge   = 15 * time.Minute // Display only, never authority or preflight.
	authorityHeadHeaderTimeout  = 2 * time.Second
	authorityHeadRecordTimeout  = 300 * time.Millisecond
	// authorityHeadReadTimeout bounds the newest committed-head read. That read
	// resolves the DISTINCT ON view indexer_committed_heads_v2, so it gets the
	// runtime pool's statement timeout rather than a keyed-lookup budget; the
	// envelope refresh deadline still bounds it.
	authorityHeadReadTimeout = 10 * time.Second
)

type networkAuthority struct {
	pool          *pgxpool.Pool
	config        networkAuthorityConfig
	reader        deployment.Reader
	rpc           *rpc.Client
	engine        *capabilities.PreflightEngine
	unavailable   error
	origins       map[string]bool
	proxies       []string
	readHead      func(context.Context) (committedHead, error)
	refreshing    *authorityRefresh
	mu            sync.RWMutex
	lastEnvelope  authorityEnvelope
	builtAt       time.Time
	now           func() time.Time
	refreshCancel context.CancelFunc
	refreshDone   chan struct{}
	choice        *nodechoice.Choice
	choiceCancel  context.CancelFunc
	closeOnce     sync.Once
}
type authorityRefresh struct {
	done chan struct{}
	body authorityEnvelope
	err  error
}

type committedHead struct {
	Number string `json:"number"`
	Hash   string `json:"hash"`
}
type authorityEnvelope struct {
	SchemaVersion int                     `json:"schemaVersion"`
	SerialExport  deployment.SerialExport `json:"serialExport"`
	Attestation   contractAttestation     `json:"attestation"`
	CommittedHead committedHead           `json:"committedHead"`
	poolFeePolicy store.PoolFeePolicy
}

// contractAttestation is deployment.ActivationAttestation projected onto the
// frozen v2 contract ConnectedDeploymentActivationAttestation
// (additionalProperties: false). The builder's attestation also carries
// policyValues (the ProtocolConfig fee-curve getters), which it only fills when
// ProtocolConfig and USDL verify, i.e. on the eligible path; the contract does
// not declare it, so the projection drops exactly that field. Every other
// field, including all the web reads (runtime-authority.ts), is kept with the
// builder's own JSON encoding.
type contractAttestation struct {
	ManifestHash      string                         `json:"manifestHash"`
	DeploymentVersion string                         `json:"deploymentVersion"`
	BlockHash         string                         `json:"blockHash"`
	BlockNumber       uint64                         `json:"blockNumber"`
	ObservedAt        time.Time                      `json:"observedAt"`
	BlockTime         time.Time                      `json:"blockTime"`
	Identities        map[string]deployment.Identity `json:"identities"`
	ActualOwner       string                         `json:"actualOwner,omitempty"`
	PendingOwner      string                         `json:"pendingOwner,omitempty"`
	CreationFeeRaw    string                         `json:"creationFeeRaw,omitempty"`
	SettlementAddress string                         `json:"settlementAddress,omitempty"`
	USDLDecimals      int                            `json:"usdlDecimals"`
	Eligible          bool                           `json:"eligible"`
	Issues            []deployment.Issue             `json:"issues,omitempty"`
}

func projectAttestation(a deployment.ActivationAttestation) contractAttestation {
	return contractAttestation{
		ManifestHash: a.ManifestHash, DeploymentVersion: a.DeploymentVersion, BlockHash: a.BlockHash, BlockNumber: a.BlockNumber,
		ObservedAt: a.ObservedAt, BlockTime: a.BlockTime, Identities: a.Identities, ActualOwner: a.ActualOwner, PendingOwner: a.PendingOwner,
		CreationFeeRaw: a.CreationFeeRaw, SettlementAddress: a.SettlementAddress, USDLDecimals: a.USDLDecimals, Eligible: a.Eligible, Issues: a.Issues,
	}
}

var authoritySchema = regexp.MustCompile(`^[a-z][a-z0-9_]{0,62}$`)
var authorityHash = regexp.MustCompile(`^0x[0-9a-fA-F]{64}$`)
var authorityDecimal = regexp.MustCompile(`^(0|[1-9][0-9]{0,19})$`)

// ValidateNetworkAuthorityConfig checks the authority document without network
// or database access.
func ValidateNetworkAuthorityConfig(d NetworkAuthorityConfig) error {
	if d.SchemaVersion != 2 {
		return errors.New("network authority schemaVersion invalid")
	}
	if !authoritySchema.MatchString(d.SourceSchema) {
		return errors.New("network authority sourceSchema invalid")
	}
	if err := d.Manifest.Validate(); err != nil {
		return fmt.Errorf("network authority manifest: %w", err)
	}
	revision, err := capabilities.NewPreflightRevision(d.Manifest, d.ReviewedPoolRuntime, d.SerialInterfaceSHA256)
	if err != nil {
		return fmt.Errorf("network authority reviewedPoolRuntime or serialInterfaceSha256: %w", err)
	}
	if revision.RevisionSHA256 != d.ExpectedRevisionSHA256 {
		return errors.New("reviewed network revision mismatch: expectedRevisionSha256")
	}
	if err := d.Manifest.CompareAddresses(d.GoAddresses); err != nil {
		return fmt.Errorf("network authority goAddresses: %w", err)
	}
	if err := d.Manifest.CompareAddresses(d.FrontendAddresses); err != nil {
		return fmt.Errorf("network authority frontendAddresses: %w", err)
	}
	return nil
}

func newNetworkAuthority(ctx context.Context, pool *pgxpool.Pool, c *config.Config, serviceLogger ...*slog.Logger) (*networkAuthority, error) {
	a := &networkAuthority{pool: pool, origins: map[string]bool{}}
	for _, origin := range strings.Split(c.CORSAllowedOrigins, ",") {
		if origin = strings.TrimSpace(origin); origin != "" && origin != "*" {
			a.origins[origin] = true
		}
	}
	for _, proxy := range strings.Split(c.TrustedProxyCIDRs, ",") {
		if proxy = strings.TrimSpace(proxy); proxy != "" {
			a.proxies = append(a.proxies, proxy)
		}
	}
	if (c.NetworkAuthorityFile == "" && c.NetworkAuthorityDocument == "") || c.NetworkAuthoritySHA256 == "" || c.NetworkRPCURL == "" {
		a.unavailable = errors.New("reviewed network authority document and RPC unavailable")
		return a, nil
	}
	if err := config.ReadBoundDocument(c.NetworkAuthorityFile, c.NetworkAuthoritySHA256, &a.config); err != nil {
		return nil, err
	}
	d := a.config
	if err := ValidateNetworkAuthorityConfig(d); err != nil {
		return nil, err
	}
	u, err := url.Parse(c.NetworkRPCURL)
	if err != nil || u.Scheme != literalHttps || u.Host == "" || u.User != nil || u.Fragment != "" {
		return nil, errors.New("network authority RPC must be HTTPS")
	}
	if c.NetworkRPCURLFallback != "" {
		fallback, parseErr := url.Parse(c.NetworkRPCURLFallback)
		if parseErr != nil || fallback.Scheme != literalHttps || fallback.Host == "" || fallback.User != nil || fallback.Fragment != "" {
			return nil, errors.New("network authority fallback RPC must be HTTPS")
		}
	}
	base := &http.Transport{TLSClientConfig: &tls.Config{MinVersion: tls.VersionTLS13}, ResponseHeaderTimeout: 3 * time.Second, MaxIdleConnsPerHost: 20}
	logger := slog.Default()
	if len(serviceLogger) > 0 && serviceLogger[0] != nil {
		logger = serviceLogger[0]
	}
	choice := nodechoice.New(c.NetworkRPCURL, c.NetworkRPCURLFallback, nodechoice.Options{Logger: logger})
	choiceCtx, choiceCancel := context.WithCancel(ctx)
	go choice.Run(choiceCtx)
	client := &http.Client{Transport: boundedRPCTransport{base: choice.Transport(base)}, Timeout: 10 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	a.rpc, err = rpc.DialOptions(ctx, c.NetworkRPCURL, rpc.WithHTTPClient(client))
	if err != nil {
		choiceCancel()
		return nil, err
	}
	a.choice = choice
	a.choiceCancel = choiceCancel
	a.reader, err = capabilities.NewPinnedRPCReader(a.rpc)
	if err != nil {
		a.Close()
		return nil, err
	}
	a.engine, err = capabilities.NewPreflightEngine(a.reader, d.Manifest, d.ReviewedPoolRuntime, d.SerialInterfaceSHA256, time.Minute, 10*time.Second)
	if err != nil {
		a.Close()
		return nil, err
	}
	if err := a.engine.SetAttestationReads(authorityAttestationReads); err != nil {
		a.Close()
		return nil, err
	}
	a.startRefresh(ctx)
	return a, nil
}
func (a *networkAuthority) Close() {
	if a == nil {
		return
	}
	a.closeOnce.Do(func() {
		if a.choiceCancel != nil {
			a.choiceCancel()
		}
		if a.refreshCancel != nil {
			a.refreshCancel()
			<-a.refreshDone
		}
		if a.rpc != nil {
			a.rpc.Close()
		}
	})
}
func (a *networkAuthority) head(ctx context.Context) (committedHead, error) {
	if a == nil || a.unavailable != nil || a.engine == nil {
		return committedHead{}, errors.New("network authority unavailable")
	}
	if a.readHead != nil {
		return a.readHead(ctx)
	}
	if a.pool == nil {
		return committedHead{}, errors.New("healthy committed network head unavailable")
	}
	var h committedHead
	var integrity string
	bounded, cancel := context.WithTimeout(ctx, authorityHeadReadTimeout)
	defer cancel()
	err := a.pool.QueryRow(bounded, "SELECT height::text,block_hash,integrity FROM "+pgx.Identifier{a.config.SourceSchema, "indexer_committed_heads_v2"}.Sanitize()+" AS heads WHERE chain_id=125 ORDER BY heads.height DESC LIMIT 1").Scan(&h.Number, &h.Hash, &integrity)
	if err != nil {
		return committedHead{}, fmt.Errorf("read committed network head: %w", err)
	}
	n, ok := new(big.Int).SetString(h.Number, 10)
	if integrity != "healthy" || !authorityDecimal.MatchString(h.Number) || !authorityHash.MatchString(h.Hash) || common.HexToHash(h.Hash) == (common.Hash{}) || !ok || !n.IsUint64() || n.Uint64() > 9007199254740991 {
		return committedHead{}, errors.New("healthy committed network head unavailable")
	}
	h.Hash = common.HexToHash(h.Hash).Hex()
	return h, nil
}

func recentAuthorityHeader(ctx context.Context, reader deployment.Reader, hash common.Hash) (*types.Header, error) {
	if hash == (common.Hash{}) {
		return nil, nil
	}
	var header *types.Header
	var err error
	if reported, ok := reader.(deployment.ReportedHeaderReader); ok {
		header, err = reported.HeaderByReportedHash(ctx, hash)
	} else {
		header, err = reader.HeaderByHash(ctx, hash)
	}
	if errors.Is(err, ethereum.NotFound) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	if header == nil || header.Number == nil || !header.Number.IsUint64() || header.Number.Uint64() > 9007199254740991 {
		return nil, nil
	}
	if header.Time > math.MaxInt64 {
		return nil, nil
	}
	blockTime := time.Unix(int64(header.Time), 0)
	if blockTime.After(time.Now()) || time.Since(blockTime) > authorityRecentHeadMaxAge {
		return nil, nil
	}
	return header, nil
}

func (a *networkAuthority) acceptsHead(ctx context.Context, hash common.Hash) (bool, error) {
	if a == nil || a.unavailable != nil || a.engine == nil || a.reader == nil || a.pool == nil {
		return false, errors.New("network authority unavailable")
	}
	headerContext, cancelHeader := context.WithTimeout(ctx, authorityHeadHeaderTimeout)
	header, err := recentAuthorityHeader(headerContext, a.reader, hash)
	cancelHeader()
	if err != nil || header == nil {
		return false, err
	}
	recordContext, cancelRecord := context.WithTimeout(ctx, authorityHeadRecordTimeout)
	defer cancelRecord()
	var committed bool
	err = a.pool.QueryRow(recordContext, "SELECT EXISTS(SELECT 1 FROM "+pgx.Identifier{a.config.SourceSchema, "indexer_committed_heads_v2"}.Sanitize()+" AS heads WHERE heads.chain_id=125 AND heads.height=$1 AND lower(heads.block_hash)=lower($2) AND heads.integrity='healthy')", header.Number.String(), hash.Hex()).Scan(&committed)
	if err != nil {
		return false, fmt.Errorf("read committed network head: %w", err)
	}
	return committed, nil
}

func (a *networkAuthority) envelope(ctx context.Context) (authorityEnvelope, error) {
	head, err := a.head(ctx)
	if err != nil {
		return authorityEnvelope{}, err
	}
	policy := deployment.Policy{Now: time.Now().UTC(), MaxAge: authorityMaxAge, Timeout: authorityAttestationTimeout}
	attestation, err := a.engine.Attestation(ctx, common.HexToHash(head.Hash), policy.Now)
	if err != nil {
		return authorityEnvelope{}, err
	}
	if new(big.Int).SetUint64(attestation.BlockNumber).String() != head.Number || attestation.BlockHash != head.Hash {
		return authorityEnvelope{}, errors.New("attestation differs from committed head")
	}
	export, err := deployment.ExportRevision(a.config.Manifest, attestation, policy, a.config.Endpoints, a.engine.Revision(), a.config.GoAddresses, a.config.FrontendAddresses)
	if err != nil {
		return authorityEnvelope{}, err
	}
	return authorityEnvelope{SchemaVersion: 2, SerialExport: export, Attestation: projectAttestation(attestation), CommittedHead: head, poolFeePolicy: store.NewPoolFeePolicy(attestation.PolicyValues, attestation.BlockTime)}, nil
}

func (a *networkAuthority) currentTime() time.Time {
	if a.now != nil {
		return a.now()
	}
	return time.Now()
}

func (a *networkAuthority) poolFeePolicy() store.PoolFeePolicy {
	if a == nil {
		return store.PoolFeePolicy{}
	}
	a.mu.RLock()
	defer a.mu.RUnlock()
	age := a.currentTime().Sub(a.builtAt)
	if a.builtAt.IsZero() || age > authorityPoolPolicyMaxAge {
		return store.PoolFeePolicy{}
	}
	// Keep the quality and the values from the same refresh, even if the
	// authority recovers while the handler is assembling a page.
	policy := a.lastEnvelope.poolFeePolicy
	policy.Stale = age > authorityEnvelopeMaxAge
	return policy
}

func (a *networkAuthority) refresh(ctx context.Context) error {
	_, err := a.refreshEnvelope(ctx, false)
	return err
}

func (a *networkAuthority) refreshEnvelope(ctx context.Context, reuse bool) (authorityEnvelope, error) {
	a.mu.Lock()
	if reuse && !a.builtAt.IsZero() && a.currentTime().Sub(a.builtAt) <= authorityEnvelopeMaxAge {
		body := a.lastEnvelope
		a.mu.Unlock()
		return body, nil
	}
	if flight := a.refreshing; flight != nil {
		a.mu.Unlock()
		select {
		case <-flight.done:
			return flight.body, flight.err
		case <-ctx.Done():
			return authorityEnvelope{}, ctx.Err()
		}
	}
	flight := &authorityRefresh{done: make(chan struct{})}
	a.refreshing = flight
	a.mu.Unlock()
	bounded, cancel := context.WithTimeout(ctx, authorityAttestationTimeout)
	defer cancel()
	body, err := a.envelope(bounded)
	if err == nil {
		err = bounded.Err()
	}
	a.mu.Lock()
	if err == nil {
		a.lastEnvelope, a.builtAt = body, a.currentTime()
	}
	flight.body, flight.err = body, err
	a.refreshing = nil
	close(flight.done)
	a.mu.Unlock()
	return body, err
}

func (a *networkAuthority) startRefresh(parent context.Context) {
	ctx, cancel := context.WithCancel(parent)
	a.refreshCancel, a.refreshDone = cancel, make(chan struct{})
	go func() {
		defer close(a.refreshDone)
		ticker := time.NewTicker(authorityRefreshInterval)
		defer ticker.Stop()
		for {
			if ctx.Err() != nil {
				return
			}
			if err := a.refresh(ctx); err != nil && ctx.Err() == nil {
				slog.Default().Warn("network authority refresh unavailable", "reason", err.Error())
			}
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
			}
		}
	}()
}

func (a *networkAuthority) Ready(context.Context) error {
	if a == nil {
		return errors.New("network authority unavailable")
	}
	a.mu.RLock()
	builtAt := a.builtAt
	a.mu.RUnlock()
	// Require one successful attestation before admitting traffic. A later
	// outage must not restart the process and discard the last good policy.
	if builtAt.IsZero() {
		return errors.New("fresh network authority envelope unavailable")
	}
	return nil
}

func (a *networkAuthority) freshnessAdvisory(context.Context) error {
	a.mu.RLock()
	defer a.mu.RUnlock()
	if !a.builtAt.IsZero() && a.currentTime().Sub(a.builtAt) > authorityMaxAge {
		return errors.New("fresh network authority envelope unavailable")
	}
	return nil
}

// indexerLagCheck is the readiness advisory that reports whether the canonical
// source the API reads is current. It never fails readiness: while the source
// is behind the reads serve the last good data marked stale. It is separate
// from network_authority: the attestation and the creation and trading
// pre-flight stand on the newest healthy committed chain head and do not wait
// for the indexer's typed height.
const indexerLagCheck = "indexer_lag"

const (
	// sourceFreshnessMaxAge bounds how long one reading of the canonical
	// source answers the readiness check and the envelope quality.
	sourceFreshnessMaxAge = 2 * time.Second
	// sourceFreshnessReadTimeout bounds one reading.
	sourceFreshnessReadTimeout = time.Second
)

// sourceFreshness reads the canonical source of the API's projections in SQL
// with the shared definition of a current source (canonicalsource.Read) and
// shares one reading between the readiness check and the envelopes. While a
// reading is in flight other callers use the previous one; before the first
// reading completes the source counts as unavailable.
type sourceFreshness struct {
	query  canonicalsource.Querier
	stream string
	config canonicalsource.Config
	maxAge time.Duration

	mu         sync.Mutex
	reading    canonicalsource.Freshness
	readErr    error
	readAt     time.Time
	refreshing bool
}

func newSourceFreshness(query canonicalsource.Querier, stream string, config canonicalsource.Config) (*sourceFreshness, error) {
	if query == nil || stream == "" || len(stream) > 128 {
		return nil, errors.New("canonical source reading requires a database and a source stream")
	}
	if err := config.Validate(); err != nil {
		return nil, err
	}
	return &sourceFreshness{query: query, stream: stream, config: config, maxAge: sourceFreshnessMaxAge, reading: canonicalsource.Freshness{State: canonicalsource.StateUnavailable}, readErr: errors.New("canonical source not yet read")}, nil
}

func (s *sourceFreshness) read(ctx context.Context) (canonicalsource.Freshness, error) {
	s.mu.Lock()
	if s.refreshing || (!s.readAt.IsZero() && time.Since(s.readAt) < s.maxAge) {
		reading, err := s.reading, s.readErr
		s.mu.Unlock()
		return reading, err
	}
	s.refreshing = true
	s.mu.Unlock()
	bounded, cancel := context.WithTimeout(ctx, sourceFreshnessReadTimeout)
	reading, err := canonicalsource.Read(bounded, s.query, s.stream, s.config)
	cancel()
	s.mu.Lock()
	s.reading, s.readErr, s.readAt, s.refreshing = reading, err, time.Now(), false
	s.mu.Unlock()
	return reading, err
}

// Ready is the indexer_lag readiness check: it fails unless the canonical
// source is current, naming the state and the lag.
func (s *sourceFreshness) Ready(ctx context.Context) error {
	if s == nil {
		return errors.New("canonical source reading unavailable")
	}
	reading, err := s.read(ctx)
	if err != nil {
		return fmt.Errorf("canonical source %s unavailable: %w", s.stream, err)
	}
	if reading.State != canonicalsource.StateCurrent {
		err = fmt.Errorf("canonical source %s %s: lag_blocks=%d typed_height=%d head_height=%d lease_alive=%t", s.stream, reading.State, reading.LagBlocks, reading.TypedHeight, reading.HeadHeight, reading.LeaseAlive)
		if reading.State == canonicalsource.StateBehind {
			return sharedhttp.AdvisoryBehind(reading.LagBlocks, err)
		}
		return err
	}
	return nil
}

// registerIndexerLagAdvisory registers the indexer_lag readiness advisory.
func registerIndexerLagAdvisory(advisories map[string]sharedhttp.Check, source *sourceFreshness) {
	advisories[indexerLagCheck] = source.Ready
}

// Behind reports a source that is not current (behind, unavailable or not
// readable), for the envelopes' quality.
func (s *sourceFreshness) Behind(ctx context.Context) bool {
	return s.Ready(ctx) != nil
}

func authorityMetadata(w http.ResponseWriter) {
	w.Header().Set("X-Request-ID", uuid.NewString())
	w.Header().Set("X-Schema-Version", "2")
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "private, no-store")
}
func (a *networkAuthority) Register(r chi.Router, admission *rest.Admission) {
	r.Method("GET", "/v2/network/authority", admission.Middleware(rest.AdmissionAggregate)(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		authorityMetadata(w)
		if r.URL.RawQuery != "" {
			rest.WriteV2APIError(w, r, 400, "QUERY_INVALID")
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
		defer cancel()
		body, err := a.refreshEnvelope(ctx, true)
		if err != nil {
			slog.Default().Warn("network authority unavailable", "reason", err.Error(), "request_id", w.Header().Get("X-Request-ID"))
			rest.WriteV2APIError(w, r, 503, "DEPENDENCY_UNAVAILABLE")
			return
		}
		_ = json.NewEncoder(w).Encode(body)
	})))
	for path, family := range map[string]capabilities.Family{"create": capabilities.Creation, "quote": capabilities.PlainQuote, "trade": capabilities.Trading, "claim": capabilities.NFTFees} {
		family := family
		r.Method("POST", "/v2/preflight/"+path, admission.Middleware(rest.AdmissionAggregate)(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			authorityMetadata(w)
			if r.URL.RawQuery != "" {
				rest.WriteV2APIError(w, r, 400, "QUERY_INVALID")
				return
			}
			if !preflightOrigin(r, a.origins, a.proxies) {
				rest.WriteV2APIError(w, r, 403, "SCOPE_DENIED")
				return
			}
			raw, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 16<<10))
			if err != nil {
				rest.WriteV2APIError(w, r, 422, "FIELD_INVALID")
				return
			}
			var input capabilities.PreflightRequest
			decoder := json.NewDecoder(bytes.NewReader(raw))
			decoder.DisallowUnknownFields()
			if decoder.Decode(&input) != nil || decoder.Decode(new(any)) != io.EOF || input.Family != family {
				rest.WriteV2APIError(w, r, 422, "FIELD_INVALID")
				return
			}
			accepted, err := a.acceptsHead(r.Context(), input.BlockHash)
			if err != nil {
				slog.Default().Warn("network authority preflight head unavailable", "reason", err.Error(), "request_id", w.Header().Get("X-Request-ID"))
				rest.WriteV2APIError(w, r, 503, "DEPENDENCY_UNAVAILABLE")
				return
			}
			if !accepted {
				rest.WriteV2APIError(w, r, 409, "REVISION_CONFLICT")
				return
			}
			servePreflight(w, r, a.engine, family, raw, func(err error) {
				slog.Default().Warn("network authority preflight unavailable", "reason", err.Error())
			})
		})))
	}
}

// servePreflight is the one v2 answer for /v2/preflight/*, shared by the
// production and development routes so both produce identical bodies for the
// same engine outcome. The engine handler performs the duplicate-key check and
// the hash-pinned reads (deterministic refusals already arrive as blocked 200
// results with a stable reasonCode); its output is then held to the contract:
//   - 200: the result projected onto ConnectedCapabilitiesPreflight and
//     validated (500 INTERNAL_ERROR if the projection does not validate);
//   - revision mismatch: 409 REVISION_CONFLICT;
//   - 400 (request the engine rejects): 422 FIELD_INVALID, not retryable;
//   - anything else (a failed or malformed chain read): the retryable
//     503 DEPENDENCY_UNAVAILABLE.
func servePreflight(w http.ResponseWriter, r *http.Request, engine *capabilities.PreflightEngine, family capabilities.Family, raw []byte, report func(error)) {
	engineRequest := r.Clone(r.Context())
	engineRequest.Body = io.NopCloser(bytes.NewReader(raw))
	recorder := httptest.NewRecorder()
	engine.Handler(family).ServeHTTP(recorder, engineRequest)
	switch recorder.Code {
	case http.StatusOK:
	case http.StatusBadRequest:
		rest.WriteV2APIError(w, r, 422, "FIELD_INVALID")
		return
	default:
		report(errors.New(strings.TrimSpace(recorder.Body.String())))
		rest.WriteV2APIError(w, r, 503, "DEPENDENCY_UNAVAILABLE")
		return
	}
	var outcome struct {
		ReasonCode capabilities.ReasonCode `json:"reasonCode"`
	}
	if err := json.Unmarshal(recorder.Body.Bytes(), &outcome); err != nil {
		report(err)
		rest.WriteV2APIError(w, r, 500, "INTERNAL_ERROR")
		return
	}
	if outcome.ReasonCode == capabilities.RevisionMismatch {
		rest.WriteV2APIError(w, r, 409, "REVISION_CONFLICT")
		return
	}
	body, err := contractPreflight(recorder.Body.Bytes())
	if err != nil {
		report(err)
		rest.WriteV2APIError(w, r, 500, "INTERNAL_ERROR")
		return
	}
	_, _ = w.Write(append(body, '\n'))
}

// contractPreflight projects the engine's preflight onto the declared v2
// contract (ConnectedCapabilitiesPreflight). The engine also emits
// observedRevisionSha256 and capability.issues, which the contract does not
// declare (additionalProperties: false); the projection drops only those.
func contractPreflight(raw []byte) ([]byte, error) {
	var declared interfaces.ConnectedCapabilitiesPreflight
	if err := json.Unmarshal(raw, &declared); err != nil {
		return nil, err
	}
	body, err := json.Marshal(declared)
	if err != nil {
		return nil, err
	}
	if err = interfaces.ValidateJSON("ConnectedCapabilitiesPreflight", body); err != nil {
		return nil, err
	}
	return body, nil
}

type boundedRPCTransport struct{ base http.RoundTripper }

func (t boundedRPCTransport) RoundTrip(r *http.Request) (*http.Response, error) {
	response, err := t.base.RoundTrip(r)
	if err != nil {
		return nil, err
	}
	if response.ContentLength > 2<<20 {
		closeErr := response.Body.Close()
		return nil, errors.Join(errors.New("RPC response exceeds bound"), closeErr)
	}
	response.Body = &boundedRPCBody{ReadCloser: response.Body, remaining: 2 << 20}
	return response, nil
}

type boundedRPCBody struct {
	io.ReadCloser
	remaining int64
}

func (b *boundedRPCBody) Read(p []byte) (int, error) {
	if b.remaining == 0 {
		var extra [1]byte
		n, err := b.ReadCloser.Read(extra[:])
		if n > 0 {
			return 0, errors.New("RPC response exceeds bound")
		}
		return 0, err
	}
	if int64(len(p)) > b.remaining {
		p = p[:b.remaining]
	}
	n, err := b.ReadCloser.Read(p)
	b.remaining -= int64(n)
	return n, err
}

// RegisterNetworkReads mounts IF_DEPLOYMENT (GET /v2/network/deployment) and
// IF_TX_STATUS (GET /v2/transactions/{transactionHash}) over the bound
// document's reviewed manifest, the manifest GET /v2/network/authority
// attests, and the authority's HTTPS chain RPC client. Without the reviewed
// document and RPC both answer the frozen non-retryable 503 instead of a
// plain-text 404.
func (a *networkAuthority) RegisterNetworkReads(r chi.Router, admission *rest.Admission) {
	if a == nil || a.unavailable != nil || a.rpc == nil {
		for path, class := range map[string]rest.AdmissionClass{"/v2/network/deployment": rest.AdmissionCached, "/v2/transactions/{transactionHash}": rest.AdmissionAggregate} {
			r.Method(http.MethodGet, path, rest.ResponseMetadata(admission.Middleware(class)(http.HandlerFunc(rest.WriteV2NotConfiguredError))))
		}
		return
	}
	(&networkReads{manifest: a.config.Manifest, rpc: a.rpc, timeout: 3 * time.Second, logger: slog.Default()}).mount(r, admission)
}

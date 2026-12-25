package receipt

import (
	"bytes"
	"context"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"math/big"
	"net/http"
	"net/url"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/core/indexer/internal/checked"

	"github.com/Sidiora-Technologies/KindleLaunch/core/indexer/internal/decode"
	"github.com/Sidiora-Technologies/KindleLaunch/core/indexer/internal/store"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/accounting"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/config/deployment"
	"github.com/ethereum/go-ethereum"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/core/types"
	"github.com/ethereum/go-ethereum/crypto"
	"github.com/ethereum/go-ethereum/ethclient"
	"github.com/ethereum/go-ethereum/rpc"
	"github.com/ethereum/go-ethereum/trie"
)

type RPCCodeEpoch struct {
	Deployment             decode.Deployment `json:"deployment"`
	Identity               deployment.Role   `json:"identity"`
	SourceActivationHeight uint64            `json:"sourceActivationHeight,omitempty"`
}

// ReadTiming receives per-request measurements without coupling the receipt
// reader to the processor's timing representation.
type ReadTiming interface {
	RecordReadPart(name string, duration time.Duration)
	RecordNodeRequest(method string, duration time.Duration)
	RecordRetry()
	RecordClientSlotWait(duration time.Duration)
}

type readTimingKey struct{}

func WithReadTiming(ctx context.Context, timing ReadTiming) context.Context {
	return context.WithValue(ctx, readTimingKey{}, timing)
}

func readTiming(ctx context.Context) ReadTiming {
	timing, _ := ctx.Value(readTimingKey{}).(ReadTiming)
	return timing
}

func RecordReadPart(ctx context.Context, name string, duration time.Duration) {
	if timing := readTiming(ctx); timing != nil {
		timing.RecordReadPart(name, duration)
	}
}

type RPCDiscovery struct {
	Role        string
	Kind        string `json:",omitempty"`
	ABIRevision string
	RuntimeHash string
	// Immutables lists the immutable-variable spans zeroed before hashing a
	// discovered SidioraERC20 runtime (per-instance immutables).
	Immutables []CodeRange `json:",omitempty"`

	StagedRuntimeHash string `json:",omitempty"`
	StagedUpgrade     string `json:",omitempty"`
}
type RPCOptions struct {
	Manifest    deployment.Manifest
	CatalogJSON []byte
	Epochs      []RPCCodeEpoch
	Discovery   []RPCDiscovery
	History     []RPCGeneration `json:",omitempty"`
	GenesisHash common.Hash     `json:",omitempty"`
	// Anchor replaces GenesisHash on pruned chains; exactly one is configured.
	Anchor *BlockAnchor `json:",omitempty"`
	// BlockIdentity is "keccak" (default) or "reported" (CometBFT-backed EVM).
	BlockIdentity string `json:",omitempty"`
	Timeout       time.Duration
}
type RPCQualification struct {
	client           *ethclient.Client
	options          RPCOptions
	registry         *decode.Registry
	manifestHash     string
	privateFixture   bool
	identityVerified bool
	reads            *rpcReadState
	sourceMu         sync.Mutex
	discovered       *RPCQualification
}

const (
	// A warm swap needs about 60 pinned reads across current and parent
	// state. Admit the independent inputs together so tokenAddress and
	// the header can unlock dependent reads in wave two. The node may
	// still throttle this ceiling down.
	primaryReadConcurrency = 56
	rpcScalarResponseBytes = 4096
	rpcCodeResponseBytes   = 2*(128<<10) + 4096
	rpcHeaderResponseBytes = 2*decode.MaxFieldBytes + 16384
	rpcBundleResponseBytes = 2*maxBundleBytes + (4 << 20)
	rpcReadGas             = 150000
	// scalarReadWindow bounds one pinned scalar read including an archive
	// retry (the primary itself is held to one second by the transport).
	scalarReadWindow = 3 * time.Second
)

type rpcReadState struct {
	masked      map[maskedRuntime]common.Hash
	tip, parent slotEvidence
	calls       chan struct{}
	mu          sync.Mutex
	decimals    map[string]*rpcDecimalRead
	// Block-pinned results are immutable for a given block identity (chain 125
	// has single-slot finality), so one qualification pass reuses them instead
	// of re-reading the same code epochs and blocks per log and per emitter.
	codeEpochs map[string]string
	blocks     map[common.Hash]cachedBlock
	// heights lets a recovery walk hand its full block and receipt reads to
	// the qualification pass without reading the same height again.
	heights map[uint64]cachedBlock
	// Archive-rate reads: range concurrency, readahead depth and the
	// read-ahead pins by height (see archive.go).
	concurrency, readahead                int
	ahead                                 map[uint64]*pinnedAhead
	aheadHits, bloomSkipped, receiptReads atomic.Uint64
}

type cachedBlock struct {
	block    pinnedBlock
	receipts types.Receipts
}

const pinnedCacheEntries = 4096

func (r *rpcReadState) code(key string) (string, bool) {
	if r == nil {
		return "", false
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	v, ok := r.codeEpochs[key]
	return v, ok
}

func (r *rpcReadState) storeCode(key, value string) {
	if r == nil {
		return
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.codeEpochs == nil || len(r.codeEpochs) >= pinnedCacheEntries {
		r.codeEpochs = map[string]string{}
	}
	r.codeEpochs[key] = value
}

func (r *rpcReadState) block(hash common.Hash) (cachedBlock, bool) {
	if r == nil {
		return cachedBlock{}, false
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	v, ok := r.blocks[hash]
	return v, ok
}

func (r *rpcReadState) storeBlock(hash common.Hash, value cachedBlock) {
	if r == nil {
		return
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.blocks == nil || len(r.blocks) >= 256 {
		r.blocks = map[common.Hash]cachedBlock{}
	}
	r.blocks[hash] = value
}

func (r *rpcReadState) height(height uint64) (cachedBlock, bool) {
	if r == nil {
		return cachedBlock{}, false
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	v, ok := r.heights[height]
	return v, ok
}

func (r *rpcReadState) storeHeight(height uint64, value cachedBlock) {
	if r == nil {
		return
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.heights == nil || len(r.heights) >= pinnedCacheEntries {
		r.heights = map[uint64]cachedBlock{}
	}
	r.heights[height] = value
}

type rpcDecimalRead struct {
	done  chan struct{}
	value [32]byte
	err   error
}

type boundedRPCTransport struct {
	upstream *http.Transport
	primary  http.RoundTripper
	calls    chan struct{}
	lifetime context.Context
	// historical, when set, is an archive endpoint asked for the same call when
	// the primary node answers that the requested height has been pruned.
	historical *url.URL
	archive    *http.Transport
	// archiveCalls bounds archive requests in flight; archiveAttempt bounds
	// one archive attempt inside the method's archive window.
	archiveCalls   chan struct{}
	archiveAttempt time.Duration
	// archivedMu guards the routing memory: the primary's reported pruning
	// floor and the identities of blocks the archive served below it. Calls
	// provably below the floor go straight to the archive instead of paying a
	// primary round trip first; every answer is verified identically.
	archivedMu sync.Mutex
	floor      uint64
	hashes     map[string]bool
	// primaryLimit and archiveLimit lower the requests in flight to a node
	// while it refuses for rate (see throttle.go); nil leaves only the fixed
	// bounds above. throttleBudget bounds the time one request waits on
	// refusals (0: DefaultThrottleBudget).
	primaryLimit, archiveLimit *adaptiveLimit
	throttleBudget             time.Duration
}

var earliestAvailable = regexp.MustCompile(`earliest available is ([0-9]+)`)

func (t *boundedRPCTransport) archived(method string, params []json.RawMessage) bool {
	t.archivedMu.Lock()
	defer t.archivedMu.Unlock()
	if len(params) == 0 {
		return false
	}
	switch method {
	case valueEthGetBlockByNumber:
		var tag string
		if json.Unmarshal(params[0], &tag) != nil || !strings.HasPrefix(tag, "0x") {
			return false
		}
		height, err := strconv.ParseUint(tag[2:], 16, 64)
		return err == nil && t.floor > 0 && height < t.floor
	case valueEthGetBlockByHash, valueEthGetBlockReceipts:
		var hash string
		return json.Unmarshal(params[0], &hash) == nil && t.hashes[strings.ToLower(hash)]
	case valueEthGetCode, valueEthGetStorageAt, valueEthCall:
		var pinned struct {
			BlockHash string `json:"blockHash"`
		}
		return json.Unmarshal(params[len(params)-1], &pinned) == nil && t.hashes[strings.ToLower(pinned.BlockHash)]
	}
	return false
}

// learn records blocks the archive served so later reads pinned to them route
// directly to the archive.
func (t *boundedRPCTransport) learn(method string, encoded []byte) {
	if method != valueEthGetBlockByNumber && method != valueEthGetBlockByHash {
		return
	}
	var envelope struct {
		Result *struct {
			Hash string `json:"hash"`
		} `json:"result"`
	}
	if json.Unmarshal(encoded, &envelope) != nil || envelope.Result == nil || envelope.Result.Hash == "" {
		return
	}
	t.archivedMu.Lock()
	defer t.archivedMu.Unlock()
	if t.hashes == nil || len(t.hashes) >= 4096 {
		t.hashes = map[string]bool{}
	}
	t.hashes[strings.ToLower(envelope.Result.Hash)] = true
}

func (t *boundedRPCTransport) learnFloor(encoded []byte) {
	var envelope struct {
		Error *struct {
			Message string `json:"message"`
		} `json:"error"`
	}
	if json.Unmarshal(encoded, &envelope) != nil || envelope.Error == nil {
		return
	}
	match := earliestAvailable.FindStringSubmatch(envelope.Error.Message)
	if match == nil {
		return
	}
	floor, err := strconv.ParseUint(match[1], 10, 64)
	if err != nil {
		return
	}
	t.archivedMu.Lock()
	defer t.archivedMu.Unlock()
	if floor > t.floor {
		t.floor = floor
	}
}

func (t *boundedRPCTransport) RoundTrip(request *http.Request) (*http.Response, error) {
	if request.Method != http.MethodPost || request.GetBody == nil {
		return nil, ErrQualification
	}
	body, err := request.GetBody()
	if err != nil {
		return nil, err
	}
	raw, err := io.ReadAll(io.LimitReader(body, 4097))
	closeErr := body.Close()
	if err != nil || closeErr != nil || len(raw) > 4096 {
		return nil, ErrQualification
	}
	var call struct {
		Method string            `json:"method"`
		Params []json.RawMessage `json:"params"`
	}
	if err = json.Unmarshal(raw, &call); err != nil {
		return nil, ErrQualification
	}
	limit, timeout := rpcScalarResponseBytes, time.Second
	switch call.Method {
	case valueEthCall, valueEthGetStorageAt, "eth_blockNumber":
	case "eth_chainId":
		// Chain identity shares the burst of numbered block reads.
		timeout = 2 * time.Second
	case valueEthGetCode:
		limit = rpcCodeResponseBytes
	case valueEthGetBlockByHash, valueEthGetBlockByNumber:
		if len(call.Params) != 2 {
			return nil, ErrQualification
		}
		var full bool
		if err = json.Unmarshal(call.Params[1], &full); err != nil {
			return nil, ErrQualification
		}
		limit, timeout = rpcBundleResponseBytes, 15*time.Second
	case valueEthGetBlockReceipts, "eth_getTransactionReceipt":
		limit, timeout = rpcBundleResponseBytes, 15*time.Second
	case "anvil_nodeInfo":
		limit = rpcHeaderResponseBytes
	default:
		return nil, ErrQualification
	}
	budget := t.throttleBudget
	if budget <= 0 {
		budget = DefaultThrottleBudget
	}
	giveUp := time.Now().Add(budget)
	rereads := 0
	for attempt := 0; ; attempt++ {
		response, encoded, err := t.pass(request, call.Method, call.Params, limit, timeout)
		if err != nil {
			return nil, err
		}
		if throttledAnswer(response, encoded) {
			// A refusal for rate says nothing about the chain: ask again
			// for this request alone while the budget lasts.
			transportThrottled.Add(1)
			wait := throttleDelay(response, attempt)
			if time.Now().Add(wait).Before(giveUp) && t.lifetime.Err() == nil && waitFor(request.Context(), wait) {
				transportRetries.Add(1)
				if timing := readTiming(request.Context()); timing != nil {
					timing.RecordRetry()
				}
				continue
			}
		} else if rereads < inconsistentRereads && inconsistentAnswer(response, call.Method, call.Params, encoded) {
			// Not data for this request: ask again (bounded); a persisting
			// answer is passed on and verified like any other.
			transportInconsistent.Add(1)
			rereads++
			if t.lifetime.Err() == nil && waitFor(request.Context(), inconsistentDelay<<(rereads-1)) {
				transportRetries.Add(1)
				continue
			}
		}
		response.Body = io.NopCloser(bytes.NewReader(encoded))
		lenEncodedInt64, conversionErr := checked.Convert[int64](len(encoded))
		if conversionErr != nil {
			return nil, conversionErr
		}
		response.ContentLength = lenEncodedInt64
		return response, nil
	}
}

// pass sends the call once to the primary (or straight to the archive for
// reads provably below the primary's floor) and to the archive when the
// primary answers that the data has been pruned.
func (t *boundedRPCTransport) pass(request *http.Request, method string, params []json.RawMessage, limit int, timeout time.Duration) (*http.Response, []byte, error) {
	read, cancel := context.WithTimeout(request.Context(), timeout)
	defer cancel()
	stop := context.AfterFunc(t.lifetime, cancel)
	defer stop()
	if err := t.lifetime.Err(); err != nil {
		return nil, nil, err
	}
	if err := read.Err(); err != nil {
		return nil, nil, err
	}
	direct := t.historical != nil && t.archived(method, params)
	var response *http.Response
	var encoded []byte
	var err error
	if !direct {
		slotStart := time.Now()
		if err = t.primaryLimit.acquire(read); err != nil {
			return nil, nil, err
		}
		select {
		case t.calls <- struct{}{}:
			if timing := readTiming(request.Context()); timing != nil {
				timing.RecordClientSlotWait(time.Since(slotStart))
			}
		case <-read.Done():
			t.primaryLimit.release(false)
			return nil, nil, read.Err()
		}
		if err = read.Err(); err == nil {
			primary := request.Clone(read)
			if primary.Body, err = request.GetBody(); err == nil {
				response, encoded, err = t.exchange(read, primary, limit, method)
			}
		}
		<-t.calls
		t.primaryLimit.release(err == nil && throttledAnswer(response, encoded))
		if err != nil {
			return nil, nil, err
		}
	}
	if !direct && t.historical != nil {
		t.learnFloor(encoded)
	}
	if direct || t.historical != nil && historicalRetry(method, encoded) {
		// The archive is slower than the primary; it gets its own bounded
		// window (three times the method's primary window) and its own
		// concurrency bound.
		archiveRead, archiveCancel := context.WithTimeout(request.Context(), 3*timeout)
		defer archiveCancel()
		stopArchive := context.AfterFunc(t.lifetime, archiveCancel)
		defer stopArchive()
		if response, encoded, err = t.archiveExchange(archiveRead, request, limit, method); err != nil {
			return nil, nil, err
		}
		t.learn(method, encoded)
	}
	return response, encoded, nil
}

// archiveExchange sends the call to the archive under its concurrency bound.
// An attempt unanswered within archiveAttempt, a transport failure or a
// gateway overload (502/503/504) is retried with backoff while the window
// lasts; the answer is verified by the caller exactly like a primary answer.
func (t *boundedRPCTransport) archiveExchange(window context.Context, request *http.Request, limit int, methods ...string) (*http.Response, []byte, error) {
	method := ""
	if len(methods) > 0 {
		method = methods[0]
	}
	calls := t.archiveCalls
	if calls == nil {
		calls = t.calls
	}
	slotStart := time.Now()
	if err := t.archiveLimit.acquire(window); err != nil {
		return nil, nil, err
	}
	select {
	case calls <- struct{}{}:
		if timing := readTiming(request.Context()); timing != nil {
			timing.RecordClientSlotWait(time.Since(slotStart))
		}
	case <-window.Done():
		t.archiveLimit.release(false)
		return nil, nil, window.Err()
	}
	var response *http.Response
	var encoded []byte
	var err error
	defer func() {
		<-calls
		t.archiveLimit.release(err == nil && throttledAnswer(response, encoded))
	}()
	for attempt := 0; ; attempt++ {
		read, cancel := window, context.CancelFunc(func() {})
		if t.archiveAttempt > 0 {
			read, cancel = context.WithTimeout(window, t.archiveAttempt)
		}
		retry := request.Clone(read)
		retry.URL = t.historical
		retry.Host = t.historical.Host
		if retry.Body, err = request.GetBody(); err != nil {
			cancel()
			return nil, nil, err
		}
		// A nil *http.Transport in the interface would not read as nil in exchangeVia.
		var archive http.RoundTripper
		if t.archive != nil {
			archive = t.archive
		}
		response, encoded, err = t.exchangeVia(read, archive, retry, limit, method)
		cancel()
		overloaded := err == nil && (response.StatusCode == http.StatusBadGateway || response.StatusCode == http.StatusServiceUnavailable || response.StatusCode == http.StatusGatewayTimeout)
		if overloaded {
			archiveOverloads.Add(1)
		}
		if err == nil && !overloaded || errors.Is(err, ErrQualification) || window.Err() != nil || attempt == 3 {
			if err != nil {
				return nil, nil, err
			}
			return response, encoded, nil
		}
		archiveRetries.Add(1)
		if timing := readTiming(request.Context()); timing != nil {
			timing.RecordRetry()
		}
		if overloaded {
			timer := time.NewTimer((250 * time.Millisecond) << attempt)
			select {
			case <-timer.C:
			case <-window.Done():
				timer.Stop()
				return response, encoded, nil
			}
		}
	}
}

func (t *boundedRPCTransport) exchange(read context.Context, request *http.Request, limit int, methods ...string) (*http.Response, []byte, error) {
	upstream := http.RoundTripper(t.upstream)
	if t.primary != nil {
		upstream = t.primary
	}
	return t.exchangeVia(read, upstream, request, limit, methods...)
}

func (t *boundedRPCTransport) exchangeVia(read context.Context, upstream http.RoundTripper, request *http.Request, limit int, methods ...string) (*http.Response, []byte, error) {
	if upstream == nil {
		upstream = t.upstream
	}
	transportRequests.Add(1)
	method := ""
	if len(methods) > 0 {
		method = methods[0]
	}
	started := time.Now()
	response, err := upstream.RoundTrip(request)
	if timing := readTiming(request.Context()); timing != nil {
		timing.RecordNodeRequest(method, time.Since(started))
	}
	if err != nil {
		return nil, nil, err
	}
	defer checked.Close(response.Body)
	limitInt64, conversionErr := checked.Convert[int64](limit)
	if conversionErr != nil {
		return nil, nil, conversionErr
	}
	if response.ContentLength > limitInt64 {
		return nil, nil, fmt.Errorf("receipt RPC response exceeds byte cap: %w", ErrQualification)
	}
	encoded, err := io.ReadAll(io.LimitReader(response.Body, limitInt64+1))
	if err != nil {
		return nil, nil, err
	}
	if len(encoded) > limit {
		return nil, nil, fmt.Errorf("receipt RPC response exceeds byte cap: %w", ErrQualification)
	}
	if err = read.Err(); err != nil {
		return nil, nil, err
	}
	return response, encoded, nil
}

// historicalRetry reports whether the primary's answer is a retention miss the
// archive may answer: an explicit "pruned" refusal (height lookups), or, for
// reads addressed by block or transaction hash, a null result or "not found"
// (a pruned node does not know hashes below its floor). The archive's answer
// is verified exactly like the primary's would have been.
func historicalRetry(method string, encoded []byte) bool {
	var envelope struct {
		Result json.RawMessage `json:"result"`
		Error  *struct {
			Message string `json:"message"`
		} `json:"error"`
	}
	if json.Unmarshal(encoded, &envelope) != nil {
		return false
	}
	if envelope.Error != nil && IsPruned(errors.New(envelope.Error.Message)) {
		return true
	}
	switch method {
	case valueEthGetBlockByHash, valueEthGetBlockReceipts, "eth_getTransactionReceipt", valueEthGetCode, valueEthGetStorageAt, valueEthCall:
		if envelope.Error != nil {
			return strings.Contains(strings.ToLower(envelope.Error.Message), "not found")
		}
		return len(envelope.Result) == 0 || string(envelope.Result) == "null"
	}
	return false
}

// NewBoundedRPCClient dials the qualification RPC. historical is optional: an
// archive endpoint consulted only for calls the primary answers as pruned.
func NewBoundedRPCClient(ctx context.Context, endpoint string, historical string) (*ethclient.Client, func(), error) {
	return NewBoundedRPCClientWithArchive(ctx, endpoint, historical, ArchiveOptions{})
}

// NewBoundedRPCClientWithArchive is NewBoundedRPCClient with explicit archive
// concurrency and per-attempt timeout.
func NewBoundedRPCClientWithArchive(ctx context.Context, endpoint string, historical string, archiveOptions ArchiveOptions) (*ethclient.Client, func(), error) {
	archiveOptions, err := archiveOptions.normalized()
	if err != nil {
		return nil, nil, err
	}
	parsed, err := url.Parse(endpoint)
	if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Host == "" || parsed.Fragment != "" {
		return nil, nil, ErrQualification
	}
	var archive *url.URL
	if historical != "" {
		archive, err = url.Parse(historical)
		if err != nil || (archive.Scheme != "http" && archive.Scheme != "https") || archive.Host == "" || archive.Fragment != "" {
			return nil, nil, ErrQualification
		}
	}
	base, ok := http.DefaultTransport.(*http.Transport)
	if !ok {
		return nil, nil, ErrQualification
	}
	transport := base.Clone()
	transport.MaxConnsPerHost = primaryReadConcurrency
	transport.MaxIdleConnsPerHost = primaryReadConcurrency
	// Allow a range's block replies the live read window. The per-method
	// deadline in pass still bounds each scalar read to one second.
	transport.ResponseHeaderTimeout = 2 * time.Second
	transport.MaxResponseHeaderBytes = 8192
	archiveTransport := transport.Clone()
	archiveTransport.ResponseHeaderTimeout = archiveOptions.AttemptTimeout
	archiveTransport.MaxConnsPerHost = archiveOptions.Concurrency
	archiveTransport.MaxIdleConnsPerHost = archiveOptions.Concurrency
	primaryTransport := http.RoundTripper(transport)
	if archiveOptions.Transport != nil {
		primaryTransport = archiveOptions.Transport(transport)
	}
	lifetime, cancel := context.WithCancel(ctx)
	httpClient := &http.Client{
		// The archive window of a bundle read is three times its 15 s
		// primary window.
		Timeout:       45 * time.Second,
		Transport:     &boundedRPCTransport{upstream: transport, primary: primaryTransport, calls: make(chan struct{}, primaryReadConcurrency), lifetime: lifetime, historical: archive, archive: archiveTransport, archiveCalls: make(chan struct{}, archiveOptions.Concurrency), archiveAttempt: archiveOptions.AttemptTimeout, primaryLimit: newNodeLimit("primary "+endpoint, primaryReadConcurrency), archiveLimit: newNodeLimit("archive "+historical, archiveOptions.Concurrency), throttleBudget: archiveOptions.ThrottleBudget},
		CheckRedirect: func(*http.Request, []*http.Request) error { return ErrQualification },
	}
	connection, err := rpc.DialOptions(ctx, endpoint, rpc.WithHTTPClient(httpClient))
	if err != nil {
		cancel()
		transport.CloseIdleConnections()
		return nil, nil, err
	}
	client := ethclient.NewClient(connection)
	var once sync.Once
	closeClient := func() {
		once.Do(func() {
			cancel()
			client.Close()
			transport.CloseIdleConnections()
			archiveTransport.CloseIdleConnections()
		})
	}
	return client, closeClient, nil
}

func NewRPCQualification(ctx context.Context, client *ethclient.Client, o RPCOptions) (*RPCQualification, error) {
	return NewRPCQualificationWithAttestation(ctx, client, o, nil)
}

// NewRPCQualificationWithAttestation is NewRPCQualification with a durable
// anchor attestation used only when every configured source has pruned the
// anchor block.
func NewRPCQualificationWithAttestation(ctx context.Context, client *ethclient.Client, o RPCOptions, attest AnchorAttestation) (*RPCQualification, error) {
	if err := o.Manifest.Validate(); err != nil {
		return nil, qualificationRefusal("manifest", valueUnknown, common.Address{}, "identity")
	}
	if o.Manifest.Status != "active" && o.Manifest.Status != "eligible" {
		return nil, qualificationRefusal("manifest", valueUnknown, common.Address{}, "identity")
	}
	approved, ok := deployment.Approved(o.Manifest.ActivationHeight)
	if !ok || o.Manifest.SchemaVersion != approved.SchemaVersion || o.Manifest.DeploymentVersion != approved.DeploymentVersion || o.Manifest.SourceManifestSHA256 != approved.SourceManifestSHA256 || o.Manifest.ChainID != approved.ChainID || o.Manifest.ActivationHeight != approved.ActivationHeight || o.Manifest.Status != approved.Status || o.Manifest.Native != approved.Native || o.Manifest.Settlement != approved.Settlement || o.Manifest.CreationFeeRaw != approved.CreationFeeRaw || o.Manifest.Governance != approved.Governance || o.Manifest.MarketModel != approved.MarketModel || o.Manifest.Graduation != approved.Graduation || o.Manifest.CoreOracleRequired != approved.CoreOracleRequired || len(o.Manifest.Roles) != len(approved.Roles) {
		return nil, qualificationRefusal("manifest", valueUnknown, common.Address{}, "identity")
	}
	for role, id := range approved.Roles {
		if !o.Manifest.Roles[role].MatchesApproved(id) {
			actual := o.Manifest.Roles[role]
			return nil, qualificationRefusal(role, actual.Kind, common.HexToAddress(actual.Address), "identity")
		}
	}
	if o.Anchor != nil {
		if o.Anchor.Height < approved.ActivationHeight {
			return nil, qualificationRefusal("manifest", valueUnknown, common.Address{}, "identity")
		}
		if next, ok := deployment.NextActivationHeight(approved.ActivationHeight); ok && o.Anchor.Height >= next {
			return nil, qualificationRefusal("manifest", valueUnknown, common.Address{}, "identity")
		}
	}
	hash, err := o.Manifest.Hash()
	if err != nil {
		return nil, qualificationRefusal("manifest", valueUnknown, common.Address{}, "identity")
	}
	return newRPCQualification(ctx, client, o, hash, false, attest)
}

type PrivateFixtureRPCOptions struct {
	DeploymentVersion    string
	ActivationHeight     uint64
	Roles                map[string]deployment.Role
	CatalogJSON          []byte
	Epochs               []RPCCodeEpoch
	Discovery            []RPCDiscovery
	GenesisHash          common.Hash
	CreationTransactions map[common.Address]common.Hash
	Timeout              time.Duration
}

func NewPrivateFixtureRPCQualification(ctx context.Context, client *ethclient.Client, f PrivateFixtureRPCOptions) (*RPCQualification, error) {
	if client == nil || !strings.HasPrefix(f.DeploymentVersion, "private-fixture-") || f.ActivationHeight == 0 || len(f.Roles) < 12 || len(f.Roles) > 64 || len(f.CreationTransactions) == 0 || len(f.CreationTransactions) > 128 {
		return nil, qualificationRefusal("authority", valueUnknown, common.Address{}, "identity")
	}
	for _, role := range []string{valueEventEmitter, "ProtocolConfig", valueRouter, "Quoter", valueSidioraFactory, "PoolRegistry", "FeeAccumulator", "SidioraNFT", "FeesRouter", "OpticalRegistry", "PoolBeacon", valueUSDL} {
		if !validRPCIdentity(f.Roles[role]) {
			id := f.Roles[role]
			return nil, qualificationRefusal(role, id.Kind, common.HexToAddress(id.Address), "identity")
		}
	}
	seen := map[common.Address]bool{}
	for role, identity := range f.Roles {
		address := common.HexToAddress(identity.Address)
		if !validRPCIdentity(identity) || seen[address] {
			return nil, qualificationRefusal(role, identity.Kind, address, "identity")
		}
		seen[address] = true
	}
	if f.Roles[valueUSDL].Kind != valueDirect || f.Roles["PoolBeacon"].Kind != valueBeacon {
		return nil, qualificationRefusal("authority", valueUnknown, common.Address{}, "identity")
	}
	o := RPCOptions{Manifest: deployment.Manifest{DeploymentVersion: f.DeploymentVersion, ChainID: 125, ActivationHeight: f.ActivationHeight, Roles: f.Roles}, CatalogJSON: f.CatalogJSON, Epochs: f.Epochs, Discovery: f.Discovery, GenesisHash: f.GenesisHash, Timeout: f.Timeout}
	d, err := digest(f)
	if err != nil {
		return nil, err
	}
	a, err := newRPCQualification(ctx, client, o, hex.EncodeToString(d[:]), true, nil)
	if err != nil {
		return nil, err
	}
	read, cancel := context.WithTimeout(ctx, a.options.Timeout)
	defer cancel()
	var nodeInfo json.RawMessage
	if err = client.Client().CallContext(read, &nodeInfo, "anvil_nodeInfo"); err != nil || len(nodeInfo) == 0 {
		return nil, qualificationRefusal("authority", valueUnknown, common.Address{}, "identity")
	}
	latest, latestHash, err := a.headerByNumber(read, nil)
	if err != nil || latest == nil || latest.Number == nil || latest.Number.Uint64() < f.ActivationHeight {
		return nil, qualificationRefusal("authority", valueUnknown, common.Address{}, "identity")
	}
	for address, txHash := range f.CreationTransactions {
		r, err := client.TransactionReceipt(read, txHash)
		if err != nil || r == nil || r.Status != 1 || r.ContractAddress != address {
			return nil, qualificationRefusal("authority", valueUnknown, common.Address{}, "identity")
		}
		block, receipts, err := a.pinnedBlockAt(read, r.BlockHash, 0)
		lenReceiptsUint, conversionErr := checked.Convert[uint](len(receipts))
		if conversionErr != nil {
			return nil, conversionErr
		}
		if err != nil || r.TransactionIndex >= lenReceiptsUint || !receiptEqual(r, receipts[r.TransactionIndex]) {
			return nil, qualificationRefusal("authority", valueUnknown, common.Address{}, "identity")
		}
		tx := block.Transactions[r.TransactionIndex]
		if tx.To() != nil || tx.ChainId().Cmp(big.NewInt(125)) != 0 {
			return nil, qualificationRefusal("authority", valueUnknown, common.Address{}, "identity")
		}
		sender, err := types.Sender(types.LatestSignerForChainID(big.NewInt(125)), tx)
		if err != nil || crypto.CreateAddress(sender, tx.Nonce()) != address {
			return nil, qualificationRefusal("authority", valueUnknown, common.Address{}, "identity")
		}
	}
	for role, identity := range f.Roles {
		address := common.HexToAddress(identity.Address)
		proxied := identity.Kind != valueDirect && identity.Kind != valueSurface && identity.Kind != valuePrecompile
		if identity.Kind != valuePrecompile && f.CreationTransactions[address] == (common.Hash{}) || proxied && f.CreationTransactions[common.HexToAddress(identity.ImplementationAddress)] == (common.Hash{}) {
			return nil, qualificationRefusal(role, identity.Kind, address, "coverage")
		}
		kind := role
		if kind == valueUSDL {
			kind = valueSidioraERC20
		}
		e := RPCCodeEpoch{Deployment: decode.Deployment{Address: address, Role: kind}, Identity: identity}
		if _, err = a.validateCode(read, e, latestHash); err != nil {
			return nil, err
		}
	}
	decimals, err := a.word(read, common.HexToAddress(f.Roles[valueUSDL].Address), "decimals()", latestHash)
	if err != nil || new(big.Int).SetBytes(decimals).Cmp(big.NewInt(6)) != 0 {
		return nil, qualificationRefusal("authority", valueUnknown, common.Address{}, "identity")
	}
	return a, nil
}
func (a *RPCQualification) IsPrivateFixture() bool { return a.privateFixture }
func newRPCQualification(ctx context.Context, client *ethclient.Client, o RPCOptions, hash string, private bool, attest AnchorAttestation) (*RPCQualification, error) {
	pinned := o.GenesisHash != (common.Hash{})
	anchored := o.Anchor != nil && o.Anchor.Hash != (common.Hash{})
	if client == nil || pinned == anchored || o.Anchor != nil && !anchored || !validBlockIdentity(o.BlockIdentity) || len(o.Epochs) == 0 || len(o.Epochs) > 4096 || len(o.CatalogJSON) > 32<<20 {
		return nil, qualificationRefusal("authority", valueUnknown, common.Address{}, "identity")
	}
	if o.Timeout == 0 {
		o.Timeout = 15 * time.Second
	}
	if o.Timeout <= 0 || o.Timeout > 15*time.Second {
		return nil, qualificationRefusal("authority", valueUnknown, common.Address{}, "identity")
	}
	owned, err := clone(o)
	if err != nil {
		return nil, err
	}
	var supplemental []RPCCodeEpoch
	if !private {
		supplemental, err = historicalEmitterEpochs(owned.Manifest, owned.CatalogJSON)
		if err != nil {
			return nil, fmt.Errorf("historical emitter epochs: %w", err)
		}
	}
	for _, epoch := range supplemental {
		present := false
		for _, configured := range owned.Epochs {
			if configured.Deployment.Address == epoch.Deployment.Address {
				want, e1 := digest(epoch)
				actual, e2 := digest(configured)
				if e1 != nil || e2 != nil || want != actual {
					return nil, configured.refusal("identity")
				}
				present = true
			}
		}
		if !present {
			owned.Epochs = append(owned.Epochs, epoch)
		}
	}
	if len(owned.Epochs) > 4096 {
		return nil, qualificationRefusal("authority", valueUnknown, common.Address{}, "identity")
	}
	for _, template := range owned.Discovery {
		if (template.Role != valueSidioraPool && template.Role != valueSidioraERC20) || !rpcHash(template.RuntimeHash) || len(template.ABIRevision) != 64 || !validCodeRanges(template.Role, template.Immutables) {
			return nil, qualificationRefusal(template.Role, discoveryKind(template.Role, template.Kind), common.Address{}, "template")
		}
		switch template.Kind {
		case "", valueBeaconProxy, valueSurface:
		default:
			return nil, qualificationRefusal(template.Role, discoveryKind(template.Role, template.Kind), common.Address{}, "template")
		}
	}
	deployments := make([]decode.Deployment, len(owned.Epochs))
	coverage := map[common.Address]bool{}
	for i, e := range owned.Epochs {
		if !validRPCIdentity(e.Identity) || e.Deployment.Address != common.HexToAddress(e.Identity.Address) || e.Deployment.From.Block < owned.Manifest.ActivationHeight || e.SourceActivationHeight != 0 {
			return nil, e.refusal("identity")
		}
		matched := false
		for role, id := range owned.Manifest.Roles {
			if common.HexToAddress(id.Address) != e.Deployment.Address {
				continue
			}
			if id != e.Identity || (e.Deployment.Role != role && (role != valueUSDL || e.Deployment.Role != valueSidioraERC20)) {
				return nil, e.refusal("identity")
			}
			matched = true
			coverage[e.Deployment.Address] = true
		}
		if !matched {
			for _, approved := range supplemental {
				want, e1 := digest(approved)
				actual, e2 := digest(e)
				if e1 == nil && e2 == nil && want == actual {
					matched = true
				}
			}
		}
		if !matched {
			if e.Deployment.Role == valueSidioraPool {
				if e.Identity.Kind == valueSurface {
					matchedTemplate := false
					for _, template := range owned.Discovery {
						if template.Role == valueSidioraPool && template.Kind == valueSurface && common.HexToHash(e.Identity.RuntimeHash) == common.HexToHash(template.RuntimeHash) && strings.EqualFold(e.Identity.StagedRuntimeHash, template.StagedRuntimeHash) && e.Identity.StagedUpgrade == template.StagedUpgrade {
							matchedTemplate = true
						}
					}
					if !matchedTemplate {
						return nil, e.refusal("template")
					}
				} else {
					beacon := owned.Manifest.Roles["PoolBeacon"]
					if e.Identity.Kind != valueBeaconProxy || common.HexToAddress(e.Identity.BeaconAddress) != common.HexToAddress(beacon.Address) || common.HexToAddress(e.Identity.ImplementationAddress) != common.HexToAddress(beacon.ImplementationAddress) || common.HexToHash(e.Identity.ImplementationHash) != common.HexToHash(beacon.ImplementationHash) {
						return nil, e.refusal("beacon")
					}
				}
			} else if e.Deployment.Role != valueSidioraERC20 || e.Identity.Kind != valueDirect {
				return nil, e.refusal("identity")
			}
		}
		deployments[i] = e.Deployment
	}
	for _, role := range []string{valueEventEmitter, valueRouter, valueSidioraFactory, "PoolRegistry", "ProtocolConfig", valueUSDL} {
		if !coverage[common.HexToAddress(owned.Manifest.Roles[role].Address)] {
			id := owned.Manifest.Roles[role]
			return nil, qualificationRefusal(role, id.Kind, common.HexToAddress(id.Address), "coverage")
		}
	}
	if !private {
		for i, epoch := range owned.Epochs {
			owned.Epochs[i] = migratedRoleEpoch(owned.Manifest, epoch)
		}
	}
	registry, err := decode.NewRegistry(owned.CatalogJSON, deployments)
	if err != nil {
		return nil, qualificationRefusal("registry", valueUnknown, common.Address{}, "coverage")
	}
	var catalog decode.Catalog
	if err = json.Unmarshal(owned.CatalogJSON, &catalog); err != nil {
		return nil, qualificationRefusal("catalog", valueUnknown, common.Address{}, "template")
	}
	for _, template := range owned.Discovery {
		matched := false
		for _, contract := range catalog.Contracts {
			if contract.Name == template.Role && contract.ABIRevision == template.ABIRevision {
				matched = true
			}
		}
		if !matched {
			return nil, qualificationRefusal(template.Role, discoveryKind(template.Role, template.Kind), common.Address{}, "template")
		}
	}
	a := &RPCQualification{client: client, options: owned, registry: registry, manifestHash: hash, privateFixture: private, reads: &rpcReadState{calls: make(chan struct{}, primaryReadConcurrency), decimals: map[string]*rpcDecimalRead{}}}
	read, cancel := context.WithTimeout(ctx, owned.Timeout)
	defer cancel()
	chain, err := client.ChainID(read)
	if err != nil || chain == nil || chain.Cmp(big.NewInt(125)) != 0 {
		return nil, qualificationRefusal("authority", valueUnknown, common.Address{}, "identity")
	}
	if err = a.verifyChainIdentity(read, attest); err != nil {
		return nil, err
	}
	a.identityVerified = true
	if len(owned.History) > 16 {
		return nil, qualificationRefusal("authority", valueUnknown, common.Address{}, "identity")
	}
	seenGenerations := map[uint64]bool{}
	for _, generation := range owned.History {
		if seenGenerations[generation.ActivationHeight] {
			return nil, qualificationRefusal("authority", valueUnknown, common.Address{}, "identity")
		}
		seenGenerations[generation.ActivationHeight] = true
		if _, err = a.historicalAuthority(read, generation.ActivationHeight); err != nil {
			return nil, fmt.Errorf("historical authority at %d: %w", generation.ActivationHeight, err)
		}
	}
	return a, nil
}
func validRPCIdentity(i deployment.Role) bool {
	if !common.IsHexAddress(i.Address) || common.HexToAddress(i.Address) == (common.Address{}) {
		return false
	}
	if i.Kind == valuePrecompile {
		return i.Address == deployment.LaunchpadPrecompileAddress && i.RuntimeHash == "" && i.ImplementationAddress == "" && i.ImplementationHash == "" && i.BeaconAddress == ""
	}
	if !rpcHash(i.RuntimeHash) {
		return false
	}
	switch i.Kind {
	case valueDirect, valueSurface:
		return i.ImplementationAddress == "" && i.ImplementationHash == "" && i.BeaconAddress == ""
	case valueErc1967, valueBeacon, valueBeaconProxy:
		if !common.IsHexAddress(i.ImplementationAddress) || common.HexToAddress(i.ImplementationAddress) == (common.Address{}) || !rpcHash(i.ImplementationHash) {
			return false
		}
		if i.Kind == valueBeaconProxy {
			return common.IsHexAddress(i.BeaconAddress) && common.HexToAddress(i.BeaconAddress) != (common.Address{})
		}
		return true
	}
	return false
}
func rpcHash(s string) bool {
	if len(s) != 66 || !strings.HasPrefix(s, "0x") {
		return false
	}
	b, err := hex.DecodeString(s[2:])
	return err == nil && len(b) == 32 && common.BytesToHash(b) != (common.Hash{})
}
func (a *RPCQualification) Registry() *decode.Registry { return a.registry }
func (a *RPCQualification) epoch(address common.Address, order decode.Order) (RPCCodeEpoch, error) {
	less := func(x, y decode.Order) bool {
		if x.Block != y.Block {
			return x.Block < y.Block
		}
		if x.Transaction != y.Transaction {
			return x.Transaction < y.Transaction
		}
		return x.Log < y.Log
	}
	for _, e := range a.options.Epochs {
		if e.Deployment.Address == address && !less(order, e.Deployment.From) && (e.Deployment.Until == nil || less(order, *e.Deployment.Until)) {
			return e, nil
		}
	}
	role, kind := valueUnknown, valueUnknown
	for _, e := range a.options.Epochs {
		if e.Deployment.Address == address {
			role, kind = e.Deployment.Role, e.Identity.Kind
			break
		}
	}
	return RPCCodeEpoch{}, qualificationRefusal(role, kind, address, "coverage")
}
func rpcWordAddress(b []byte) (common.Address, error) {
	if len(b) != 32 || !bytes.Equal(b[:12], make([]byte, 12)) {
		return common.Address{}, ErrQualification
	}
	return common.BytesToAddress(b[12:]), nil
}
func (a *RPCQualification) word(ctx context.Context, address common.Address, signature string, block common.Hash, args ...common.Address) ([]byte, error) {
	if address == (common.Address{}) || block == (common.Hash{}) || len(signature) > 128 || len(args) > 1 {
		return nil, ErrQualification
	}
	data := getterData(signature, args...)
	if f := a.folded(ctx, block); f != nil {
		if i, ok := f.words[string(address[:])+string(data)]; ok {
			if out := f.result(); out != nil {
				return out[i : i+32], nil
			}
		}
	}
	read, release, err := a.scalarRead(ctx)
	if err != nil {
		return nil, err
	}
	defer release()
	out, err := a.client.CallContractAtHash(read, ethereum.CallMsg{To: &address, Data: data, Gas: rpcReadGas}, block)
	if err != nil {
		return nil, errors.Join(ErrQualification, err)
	}
	if len(out) != 32 {
		return nil, ErrQualification
	}
	return out, nil
}

func (a *RPCQualification) scalarRead(ctx context.Context) (context.Context, func(), error) {
	if a == nil || a.client == nil || a.reads == nil || a.reads.calls == nil {
		return nil, nil, ErrQualification
	}
	read, cancel := context.WithTimeout(ctx, scalarReadWindow)
	if err := read.Err(); err != nil {
		cancel()
		return nil, nil, err
	}
	started := time.Now()
	select {
	case a.reads.calls <- struct{}{}:
		if timing := readTiming(ctx); timing != nil {
			timing.RecordClientSlotWait(time.Since(started))
		}
	case <-read.Done():
		cancel()
		return nil, nil, read.Err()
	}
	if err := read.Err(); err != nil {
		<-a.reads.calls
		cancel()
		return nil, nil, err
	}
	return read, func() { <-a.reads.calls; cancel() }, nil
}

func (a *RPCQualification) codeAt(ctx context.Context, address common.Address, block common.Hash) ([]byte, error) {
	read, release, err := a.scalarRead(ctx)
	if err != nil {
		return nil, err
	}
	defer release()
	return a.client.CodeAtHash(read, address, block)
}

func (a *RPCQualification) storageAt(ctx context.Context, address common.Address, slot, block common.Hash) ([]byte, error) {
	read, release, err := a.scalarRead(ctx)
	if err != nil {
		return nil, err
	}
	defer release()
	return a.client.StorageAtHash(read, address, slot, block)
}

func (a *RPCQualification) decimals(ctx context.Context, address common.Address, epoch string, block common.Hash) ([]byte, error) {
	if a == nil || a.reads == nil || a.reads.decimals == nil || epoch == "" || len(epoch) > 256 || address == (common.Address{}) || block == (common.Hash{}) {
		return nil, ErrQualification
	}
	read, cancel := context.WithTimeout(ctx, scalarReadWindow)
	defer cancel()
	if err := read.Err(); err != nil {
		return nil, err
	}
	key := strings.ToLower(address.Hex()) + "/" + epoch
	if current, ok := ctx.Value(currentMetadataKey{}).(chan struct{}); ok {
		a.reads.mu.Lock()
		cold := a.reads.decimals[key] == nil
		a.reads.mu.Unlock()
		if cold {
			select {
			case <-current:
			case <-read.Done():
				return nil, read.Err()
			}
		}
	}
	a.reads.mu.Lock()
	entry, exists := a.reads.decimals[key]
	if !exists && len(a.reads.decimals) >= 4096 {
		a.reads.mu.Unlock()
		return nil, ErrQualification
	}
	if !exists {
		entry = &rpcDecimalRead{done: make(chan struct{})}
		a.reads.decimals[key] = entry
	}
	a.reads.mu.Unlock()
	if exists {
		select {
		case <-entry.done:
		case <-read.Done():
			return nil, read.Err()
		}
		if err := read.Err(); err != nil {
			return nil, err
		}
		if entry.err != nil {
			return nil, entry.err
		}
		return append([]byte(nil), entry.value[:]...), nil
	}
	out, err := a.word(read, address, "decimals()", block)
	if err == nil && new(big.Int).SetBytes(out).BitLen() > 8 {
		err = ErrQualification
	}
	a.reads.mu.Lock()
	entry.err = err
	if err == nil {
		copy(entry.value[:], out)
	} else {
		delete(a.reads.decimals, key)
	}
	close(entry.done)
	a.reads.mu.Unlock()
	if err != nil {
		return nil, err
	}
	return append([]byte(nil), entry.value[:]...), nil
}
func (a *RPCQualification) address(ctx context.Context, address common.Address, signature string, block common.Hash, args ...common.Address) (common.Address, error) {
	out, err := a.word(ctx, address, signature, block, args...)
	if err != nil {
		return common.Address{}, err
	}
	return rpcWordAddress(out)
}
func (a *RPCQualification) validateCode(ctx context.Context, e RPCCodeEpoch, block common.Hash) (string, error) {
	key, err := json.Marshal(struct {
		Epoch    RPCCodeEpoch
		Block    common.Hash
		Manifest string
		Masked   []CodeRange
	}{e, block, a.manifestHash, a.immutableRanges(e)})
	if err != nil {
		return "", e.refusal("identity")
	}
	if cached, ok := a.reads.code(string(key)); ok {
		return cached, nil
	}
	run := func() (string, error) { return a.validateCodeUncached(ctx, e, block) }
	if p := livePlan(ctx); p != nil && p.authority.reads == a.reads && (p.hint.Block == block || p.hint.Parent == block) {
		// Only coalesce simultaneous checks of the identical block, epoch,
		// manifest and immutable mask. Failed reads never survive the pass.
		v, _ := p.codes.LoadOrStore(string(key), sync.OnceValues(run))
		run = v.(func() (string, error))
	}
	epoch, err := run()
	if err == nil {
		a.reads.storeCode(string(key), epoch)
	}
	return epoch, err
}

func (a *RPCQualification) validateCodeUncached(ctx context.Context, e RPCCodeEpoch, block common.Hash) (string, error) {
	if e.Identity.Kind == valuePrecompile {
		// A precompile has no runtime code to hash: its identity is the
		// manifest-fixed address bound to the LaunchpadPrecompile role.
		if !validRPCIdentity(e.Identity) || e.Deployment.Role != deployment.LaunchpadPrecompileRole || e.Deployment.Address != common.HexToAddress(deployment.LaunchpadPrecompileAddress) || e.Deployment.Address != common.HexToAddress(e.Identity.Address) {
			return "", e.refusal("identity")
		}
		return a.codeEpochDigest(e)
	}
	// The manifest already names the expected implementation and beacon.
	// Fetch their code alongside the proxy slot, then require every binding.
	surfacePool := e.Deployment.Role == valueSidioraPool && e.Identity.Kind == valueSurface
	var runtimeHash common.Hash
	checks := []func() error{func() error {
		size, hash, err := a.codeIdentity(ctx, e.Deployment.Address, block, &e)
		if err != nil {
			return qualificationRead(err, e.refusal("code_absent"))
		}
		if size == 0 {
			return e.refusal("code_absent")
		}
		if size > 128<<10 {
			return e.refusal("code_size")
		}
		runtimeHash = hash
		if surfacePool {
			if !e.Identity.AcceptsRuntimeHash(runtimeHash.Hex()) {
				return e.refusal("runtime_hash")
			}
		} else if runtimeHash != common.HexToHash(e.Identity.RuntimeHash) {
			return e.refusal("runtime_hash")
		}
		return nil
	}}
	impl := common.HexToAddress(e.Identity.ImplementationAddress)
	checkSlot := func(slot common.Hash, want common.Address, cause string) func() error {
		return func() error {
			raw, err := a.liveSlot(ctx, e.Deployment.Address, slot, block, want)
			got, decodeErr := rpcWordAddress(raw)
			if err != nil {
				return qualificationRead(err, e.refusal(cause))
			}
			if decodeErr != nil || got != want {
				if decodeErr != nil {
					return qualificationRead(decodeErr, e.refusal(cause))
				}
				return e.refusal(cause)
			}
			return nil
		}
	}
	checkCode := func(address common.Address, hash, cause string) func() error {
		return func() error {
			size, actual, err := a.codeIdentity(ctx, address, block, nil)
			if err != nil {
				return qualificationRead(err, e.refusal(cause))
			}
			if size == 0 || size > 128<<10 || actual != common.HexToHash(hash) {
				return e.refusal(cause)
			}
			return nil
		}
	}
	checkBeacon := func(address common.Address) func() error {
		return func() error {
			got, err := a.address(ctx, address, "implementation()", block)
			if err != nil {
				return qualificationRead(err, e.refusal("implementation"))
			}
			if got != impl {
				return e.refusal("implementation")
			}
			return nil
		}
	}
	switch e.Identity.Kind {
	case valueErc1967:
		checks = append(checks, checkSlot(deployment.ImplementationSlot, impl, "implementation"))
	case valueBeaconProxy:
		manifest, err := a.epochManifest(e)
		if err != nil {
			return "", e.refusal("coverage")
		}
		beacon := manifest.Roles["PoolBeacon"]
		address := common.HexToAddress(beacon.Address)
		if address != common.HexToAddress(e.Identity.BeaconAddress) {
			return "", e.refusal("beacon")
		}
		checks = append(checks, checkSlot(deployment.BeaconSlot, address, "beacon"), checkCode(address, beacon.RuntimeHash, "beacon"), checkBeacon(address))
	case valueBeacon:
		checks = append(checks, checkBeacon(e.Deployment.Address))
	case valueDirect, valueSurface:
	default:
		return "", e.refusal("identity")
	}
	if e.Identity.Kind != valueDirect && e.Identity.Kind != valueSurface {
		checks = append(checks, checkCode(impl, e.Identity.ImplementationHash, "implementation"))
	}
	if err := parallelReads(checks...); err != nil {
		return "", err
	}
	epoch, err := a.codeEpochDigest(e)
	if err != nil || !surfacePool {
		return epoch, err
	}
	return accounting.HashTuple("rpc-surface-code-epoch-v1", epoch, strings.ToLower(runtimeHash.Hex())), nil
}
func (a *RPCQualification) codeEpochDigest(e RPCCodeEpoch) (string, error) {
	manifestHash := a.manifestHash
	if !a.privateFixture && e.Deployment.From.Block < a.options.Manifest.ActivationHeight {
		manifest, err := a.epochManifest(e)
		if err != nil {
			return "", e.refusal("coverage")
		}
		manifestHash, err = manifest.Hash()
		if err != nil {
			return "", e.refusal("identity")
		}
		// The restored registry's admission interval can end at a successor
		// epoch. Source provenance keeps the originally qualified interval.
		configured := false
		for _, generation := range a.options.History {
			if generation.ActivationHeight != manifest.ActivationHeight {
				continue
			}
			for _, original := range generation.Epochs {
				if original.Deployment.Address == e.Deployment.Address && original.Deployment.Role == e.Deployment.Role && original.Deployment.ABIRevision == e.Deployment.ABIRevision && original.Deployment.From == e.Deployment.From && original.Identity == e.Identity {
					e = original
					configured = true
				}
			}
		}
		if !configured && (e.Deployment.Role == valueSidioraPool || e.Deployment.Role == valueSidioraERC20) && e.Deployment.Until != nil && e.Deployment.Until.Block == a.options.Manifest.ActivationHeight && e.Deployment.Until.Transaction == 0 && e.Deployment.Until.Log == 0 {
			e.Deployment.Until = nil
		}
	}
	raw, err := json.Marshal(e)
	if err != nil {
		return "", e.refusal("identity")
	}
	return accounting.HashTuple("rpc-code-epoch-v1", manifestHash, string(raw)), nil
}
func (a *RPCQualification) pinnedBlock(ctx context.Context, hash common.Hash) (pinnedBlock, types.Receipts, error) {
	if cached, ok := a.reads.block(hash); ok && cached.block.Header.Number.Uint64() >= a.options.Manifest.ActivationHeight {
		return cached.block, cached.receipts, nil
	}
	block, receipts, err := a.pinnedBlockAt(ctx, hash, a.options.Manifest.ActivationHeight)
	if err == nil {
		a.reads.storeBlock(hash, cachedBlock{block, receipts})
	}
	return block, receipts, err
}
func (a *RPCQualification) pinnedBlockAt(ctx context.Context, hash common.Hash, activation uint64) (pinnedBlock, types.Receipts, error) {
	chain, err := a.client.ChainID(ctx)
	if err != nil || chain == nil || chain.Cmp(big.NewInt(125)) != 0 {
		return pinnedBlock{}, nil, ErrQualification
	}
	block, err := a.blockByHash(ctx, hash)
	if err != nil {
		if IsPruned(err) {
			return pinnedBlock{}, nil, err
		}
		return pinnedBlock{}, nil, ErrQualification
	}
	header := block.Header
	if header.Number == nil || !header.Number.IsInt64() || header.Number.Sign() < 0 || header.Number.Uint64() < activation || header.Time == 0 || header.Time > math.MaxInt64/1000 {
		return pinnedBlock{}, nil, ErrQualification
	}
	_, canonical, err := a.headerByNumber(ctx, header.Number)
	if err != nil || canonical != hash {
		return pinnedBlock{}, nil, ErrQualification
	}
	return a.pinnedReceipts(ctx, block)
}

func (a *RPCQualification) pinnedReceipts(ctx context.Context, block pinnedBlock) (pinnedBlock, types.Receipts, error) {
	header, hash := block.Header, block.Hash
	if !a.reportedIdentity() && types.DeriveSha(block.Transactions, trie.NewStackTrie(nil)) != header.TxHash {
		return pinnedBlock{}, nil, ErrQualification
	}
	var receipts []*types.Receipt
	var err error
	var pending *pinnedReceiptRead
	if p := livePlan(ctx); p != nil {
		pending = p.blockReceipts.Load()
	}
	if pending != nil && pending.hash == hash {
		receipts, err = pending.read()
	} else {
		receipts, err = a.client.BlockReceipts(ctx, rpc.BlockNumberOrHashWithHash(hash, true))
	}
	if err != nil {
		var rpcErr rpc.Error
		if !errors.As(err, &rpcErr) || rpcErr.ErrorCode() != -32601 {
			return pinnedBlock{}, nil, err
		}
		receipts = make([]*types.Receipt, len(block.Transactions))
		if err = parallelItems(len(receipts), func(i int) error {
			r, e := a.client.TransactionReceipt(ctx, block.Transactions[i].Hash())
			receipts[i] = r
			return e
		}); err != nil {
			return pinnedBlock{}, nil, err
		}
	}
	regular, _, err := SeparateShellReceipts(block.Transactions, types.Receipts(receipts), hash, header.Number, header.Bloom, header.ReceiptHash, a.reportedIdentity())
	if err != nil {
		return pinnedBlock{}, nil, err
	}
	return block, regular, nil
}
func receiptEqual(a, b *types.Receipt) bool {
	if a == nil || b == nil {
		return false
	}
	x, xe := json.Marshal(a)
	y, ye := json.Marshal(b)
	return xe == nil && ye == nil && bytes.Equal(x, y)
}
func (a *RPCQualification) Bundle(ctx context.Context, hash common.Hash) (Bundle, error) {
	read, cancel := context.WithTimeout(ctx, a.options.Timeout)
	defer cancel()
	var r *types.Receipt
	var err error
	if p := livePlan(ctx); p != nil && p.authority.reads == a.reads {
		if verified, ok := p.verified.Load(hash); ok {
			r = verified.(*types.Receipt)
		} else if p.receipt != nil && p.hint.Transaction == hash {
			r, err = p.receipt()
		}
	}
	if r == nil && err == nil {
		r, err = a.client.TransactionReceipt(read, hash)
	}
	if err != nil || r == nil {
		return Bundle{}, ErrQualification
	}
	block, receipts, err := a.pinnedBlock(read, r.BlockHash)
	if err != nil {
		return Bundle{}, err
	}
	lenReceiptsUint2, conversionErr := checked.Convert[uint](len(receipts))
	if conversionErr != nil {
		return Bundle{}, conversionErr
	}
	if r.TransactionIndex >= lenReceiptsUint2 || !receiptEqual(r, receipts[r.TransactionIndex]) || block.Transactions[r.TransactionIndex].Hash() != hash {
		return Bundle{}, ErrQualification
	}
	b := Bundle{Receipt: receipts[r.TransactionIndex], Transaction: block.Transactions[r.TransactionIndex], Header: block.Header, BlockHash: block.Hash, PrepayReceipts: []*types.Receipt{}}
	return clone(b)
}
func (a *RPCQualification) ValidateReceipt(ctx context.Context, b Bundle) error {
	if err := boundedBundle(b); err != nil {
		return err
	}
	if _, err := coordinates(b); err != nil {
		return err
	}
	if err := a.ValidateSignedDomain(ctx, b); err != nil {
		return err
	}
	read, cancel := context.WithTimeout(ctx, a.options.Timeout)
	defer cancel()
	block, receipts, err := a.pinnedBlock(read, bundleBlockHash(b))
	if err != nil {
		return err
	}
	pinnedHeader, err := digest(block.Header)
	if err != nil {
		return err
	}
	claimedHeader, err := digest(b.Header)
	if err != nil || pinnedHeader != claimedHeader {
		return ErrQualification
	}
	index := b.Receipt.TransactionIndex
	lenReceiptsUint3, conversionErr := checked.Convert[uint](len(receipts))
	if conversionErr != nil {
		return conversionErr
	}
	if index >= lenReceiptsUint3 || block.Transactions[index].Hash() != b.Transaction.Hash() || !receiptEqual(receipts[index], b.Receipt) {
		return ErrQualification
	}
	for _, r := range b.PrepayReceipts {
		if r == nil {
			return ErrQualification
		}
		_, prior, err := a.pinnedBlock(read, r.BlockHash)
		if err != nil {
			return err
		}
		lenPriorUint, conversionErr := checked.Convert[uint](len(prior))
		if conversionErr != nil {
			return conversionErr
		}
		if r.TransactionIndex >= lenPriorUint || !receiptEqual(r, prior[r.TransactionIndex]) {
			return ErrQualification
		}
	}
	for _, l := range b.Receipt.Logs {
		e, err := a.epoch(l.Address, decode.Order{Block: l.BlockNumber, Transaction: l.TxIndex, Log: l.Index})
		if err != nil {
			// A contract with no deployment epoch may log inside a qualified
			// transaction. Its logs stay opaque whatever their first topic;
			// only decoded envelopes can supply deployment events. Emitters
			// with epochs still require an active, authorized binding.
			env, derr := a.registry.Decode(*l)
			if derr != nil {
				return derr
			}
			if (env.Status != "opaque" && (env.Status != "quarantined" || env.FailureReason != "bounds")) || env.Event != nil {
				return ErrQualification
			}
			continue
		}
		if _, err = a.validateCode(read, e, block.Hash); err != nil {
			return err
		}
		if _, err = a.registry.Decode(*l); err != nil {
			return err
		}
	}
	return nil
}
func (a *RPCQualification) StableMetadata(ctx context.Context, pool common.Address, hash common.Hash) (StablePoolMetadata, error) {
	var out StablePoolMetadata
	read, cancel := context.WithTimeout(ctx, a.options.Timeout)
	defer cancel()
	if p := livePlan(ctx); p != nil && p.authority == a && p.metadata != nil && p.hint.Block == hash && p.pool == pool {
		return p.metadata()
	}
	header, err := a.headerByHash(read, hash)
	if err != nil || header == nil || header.Number == nil || !header.Number.IsInt64() {
		return out, qualificationRefusal(valueSidioraPool, a.discoveryKind(valueSidioraPool), pool, "identity")
	}
	return a.metadataAt(read, pool, hash, header.Number.Uint64())
}

func (a *RPCQualification) metadataAt(read context.Context, pool common.Address, hash common.Hash, height uint64) (StablePoolMetadata, error) {
	var out StablePoolMetadata
	order := decode.Order{Block: height, Transaction: ^uint(0), Log: ^uint(0)}
	pe, err := a.epoch(pool, order)
	if err != nil {
		return out, err
	}
	if pe.Deployment.Role != valueSidioraPool {
		return out, pe.refusal("identity")
	}
	manifest, err := a.epochManifest(pe)
	if err != nil {
		return out, err
	}
	var poolEpoch string
	var token common.Address
	settlement := common.HexToAddress(manifest.Roles[valueUSDL].Address)
	emitter := common.HexToAddress(manifest.Roles[valueEventEmitter].Address)
	config := common.HexToAddress(manifest.Roles["ProtocolConfig"].Address)
	registry := common.HexToAddress(manifest.Roles["PoolRegistry"].Address)
	checkAddress := func(signature string, want common.Address) func() error {
		return func() error {
			got, err := a.address(read, pool, signature, hash)
			if err != nil {
				return qualificationRead(err, pe.refusal("identity"))
			}
			if got != want {
				return pe.refusal("identity")
			}
			return nil
		}
	}
	checks := []func() error{
		func() error { var e error; poolEpoch, e = a.validateCode(read, pe, hash); return e },
		checkAddress("usdlAddress()", settlement), checkAddress("eventEmitter()", emitter), checkAddress("protocolConfig()", config),
		func() error {
			registered, e := a.word(read, registry, "isRegisteredPool(address)", hash, pool)
			if e != nil {
				return qualificationRead(e, pe.refusal("identity"))
			}
			if new(big.Int).SetBytes(registered).Cmp(big.NewInt(1)) != 0 {
				return pe.refusal("identity")
			}
			return nil
		},
	}
	if pe.Identity.Kind == valueSurface {
		// The attested native pool surface executes in the launchpad
		// precompile, which emits Swap at its own address. The market still
		// retains its configured EventEmitter binding, but that retired
		// contract does not issue native economic events and may have no code.
		native, approved := manifest.Roles[deployment.LaunchpadPrecompileRole]
		if !approved || native.Kind != valuePrecompile || native.Address != deployment.LaunchpadPrecompileAddress {
			return out, pe.refusal("identity")
		}
		emitter = common.HexToAddress(native.Address)
	}
	var emitterEpoch, revision string
	var td []byte
	// Only the token binding depends on tokenAddress. Launch its dependent
	// reads immediately, without waiting for the other manifest checks.
	checks = append(checks, func() error {
		var err error
		token, err = a.address(read, pool, "tokenAddress()", hash)
		if err != nil {
			return qualificationRead(err, pe.refusal("identity"))
		}
		e, err := a.epoch(token, order)
		if err != nil {
			return err
		}
		return parallelReads(func() error {
			linked, err := a.address(read, registry, "getPoolByToken(address)", hash, token)
			if err != nil {
				return qualificationRead(err, pe.refusal("identity"))
			}
			if linked != pool {
				return pe.refusal("identity")
			}
			return nil
		}, func() error {
			epoch, err := a.validateCode(read, e, hash)
			if err != nil {
				return err
			}
			td, err = a.decimals(read, token, epoch, hash)
			if err != nil {
				return qualificationRead(err, qualificationRefusal(valueSidioraERC20, a.discoveryKind(valueSidioraERC20), token, "identity"))
			}
			if new(big.Int).SetBytes(td).BitLen() > 8 {
				return qualificationRefusal(valueSidioraERC20, a.discoveryKind(valueSidioraERC20), token, "identity")
			}
			return nil
		})
	})
	for i, address := range []common.Address{settlement, emitter, config, registry} {
		e, err := a.epoch(address, order)
		if err != nil {
			return out, err
		}
		if address == emitter && pe.Identity.Kind == valueSurface && (e.Deployment.Role != deployment.LaunchpadPrecompileRole || e.Identity != manifest.Roles[deployment.LaunchpadPrecompileRole]) {
			return out, e.refusal("identity")
		}
		checks = append(checks, func() error {
			epoch, err := a.validateCode(read, e, hash)
			if err != nil {
				return err
			}
			switch i {
			case 0:
				sd, err := a.decimals(read, settlement, epoch, hash)
				if err != nil {
					return qualificationRead(err, qualificationRefusal(valueUSDL, manifest.Roles[valueUSDL].Kind, settlement, "identity"))
				}
				if new(big.Int).SetBytes(sd).Cmp(big.NewInt(6)) != 0 {
					return qualificationRefusal(valueUSDL, manifest.Roles[valueUSDL].Kind, settlement, "identity")
				}
			case 1:
				emitterEpoch, revision = epoch, e.Deployment.ABIRevision
			}
			return nil
		})
	}
	if err = parallelReads(checks...); err != nil {
		return out, err
	}
	sourceManifest, err := a.sourceManifest(pe)
	if err != nil {
		return out, err
	}
	tdUint64Uint8, conversionErr := checked.Convert[uint8](new(big.Int).SetBytes(td).Uint64())
	if conversionErr != nil {
		return StablePoolMetadata{}, conversionErr
	}
	return StablePoolMetadata{Pool: pool, Token: token, Settlement: settlement, TokenDecimals: tdUint64Uint8, SettlementDecimals: 6, DeploymentID: sourceManifest.DeploymentVersion, ABIRevision: revision, EmitterCodeEpoch: emitterEpoch, PoolCodeEpoch: poolEpoch, BlockHash: hash}, nil
}
func (a *RPCQualification) SourceProvenance(ctx context.Context, b Bundle, address common.Address) (accounting.Provenance, error) {
	var out accounting.Provenance
	if err := a.ValidateReceipt(ctx, b); err != nil {
		return out, err
	}
	var found *types.Log
	for _, l := range b.Receipt.Logs {
		if l.Address == address {
			found = l
			break
		}
	}
	if found == nil {
		return out, ErrQualification
	}
	read, cancel := context.WithTimeout(ctx, a.options.Timeout)
	defer cancel()
	e, err := a.epoch(address, decode.Order{Block: found.BlockNumber, Transaction: found.TxIndex, Log: found.Index})
	if err != nil {
		return out, err
	}
	ep, err := a.validateCode(read, e, bundleBlockHash(b))
	if err != nil {
		return out, err
	}
	rd, err := digest(b.Receipt)
	if err != nil {
		return out, err
	}
	hd, err := provenanceHeaderDigest(b.Header)
	if err != nil {
		return out, err
	}
	manifest, err := a.sourceManifest(e)
	if err != nil {
		return out, err
	}
	out = accounting.Provenance{DeploymentID: manifest.DeploymentVersion, ABIRevision: e.Deployment.ABIRevision, EmitterCodeEpoch: ep, ReceiptSHA256: hex.EncodeToString(rd[:]), HeaderSHA256: hex.EncodeToString(hd[:])}
	if e.Deployment.Role == valueSidioraPool {
		out.PoolCodeEpoch = ep
	}
	if e.Deployment.Role == valueSidioraFactory {
		pools := map[common.Address]bool{}
		for _, l := range b.Receipt.Logs {
			if l.Address != address {
				continue
			}
			env, err := a.registry.Decode(*l)
			if err != nil {
				return out, err
			}
			if env.Status != valueDecoded || env.EventName != valueMarketCreated || env.Event == nil || env.Family == nil || env.Family.Authority != valueNative {
				continue
			}
			value, ok := env.Event.Args["pool"].(string)
			if !ok || !common.IsHexAddress(value) {
				return out, qualificationRefusal(valueSidioraPool, a.discoveryKind(valueSidioraPool), common.Address{}, "identity")
			}
			pool := common.HexToAddress(value)
			pools[pool] = true
			meta, err := a.StableMetadata(read, pool, bundleBlockHash(b))
			if err != nil {
				return out, err
			}
			out.PoolCodeEpoch = meta.PoolCodeEpoch
		}
		if len(pools) > 1 {
			return out, e.refusal("identity")
		}
	}
	return out, nil
}
func (a *RPCQualification) ExecutionPolicy(ctx context.Context, b Bundle, index uint32) (accounting.ExecutionPolicy, error) {
	unavailable := accounting.ExecutionPolicy{Quality: valueUnavailable, Evidence: []accounting.EvidenceRef{}}
	if err := a.ValidateReceipt(ctx, b); err != nil {
		return unavailable, err
	}
	return a.validatedExecutionPolicy(ctx, b, index)
}

func (a *RPCQualification) validatedExecutionPolicy(ctx context.Context, b Bundle, index uint32) (accounting.ExecutionPolicy, error) {
	unavailable := accounting.ExecutionPolicy{Quality: valueUnavailable, Evidence: []accounting.EvidenceRef{}}
	var swap *types.Log
	var selected *decode.DecodedEnvelope
	fills := 0
	for _, l := range b.Receipt.Logs {
		env, err := a.registry.Decode(*l)
		if err != nil {
			return unavailable, err
		}
		if env.Status == valueDecoded && env.Event != nil && env.Family != nil && env.Family.EconomicFill {
			fills++
			lIndexUint32, conversionErr := checked.Convert[uint32](l.Index)
			if conversionErr != nil {
				return accounting.ExecutionPolicy{}, conversionErr
			}
			if lIndexUint32 == index {
				selected = env
				swap = l
			}
		}
	}
	if selected == nil {
		return unavailable, ErrQualification
	}
	if fills != 1 || b.Header.Number.Sign() == 0 {
		return unavailable, nil
	}
	if policy, ok := a.nativeBuyPolicy(b, selected, swap); ok {
		return policy, nil
	}
	if b.Receipt.TransactionIndex != 0 {
		return unavailable, nil
	}
	data := b.Transaction.Data()
	to := b.Transaction.To()
	if !a.routerSwap(to, data) {
		return unavailable, nil
	}
	poolID, ok := selected.Event.Args["poolId"].(string)
	if !ok || len(poolID) != 66 {
		return unavailable, ErrQualification
	}
	pool := common.HexToAddress(poolID)
	read, cancel := context.WithTimeout(ctx, a.options.Timeout)
	defer cancel()
	parentHash := b.Header.ParentHash
	inputs, err := a.policyInputs(read, pool, parentHash, b.Header.Number.Uint64()-1)
	optical, values := inputs.optical, inputs.values
	if err != nil || optical != (common.Address{}) || values == nil {
		return unavailable, err
	}
	if values["feeDecayRate()"] != "0" || values["volatilityWeight()"] != "0" || values["concentrationWeight()"] != "0" {
		return unavailable, nil
	}
	fee, err := strconv.ParseUint(values["baseFeeBps()"], 10, 16)
	if err != nil {
		return unavailable, ErrQualification
	}
	minimum, err := strconv.ParseUint(values["minFeeBps()"], 10, 16)
	if err != nil {
		return unavailable, ErrQualification
	}
	maximum, err := strconv.ParseUint(values["maxFeeBps()"], 10, 16)
	if err != nil || minimum > maximum || maximum >= 10000 {
		return unavailable, ErrQualification
	}
	if fee > maximum {
		fee = maximum
	}
	if fee < minimum {
		fee = minimum
	}
	configHash, err := digest(values)
	if err != nil {
		return unavailable, err
	}
	preHash, err := digest(struct {
		Parent        common.Hash
		Pool          common.Address
		Optical       common.Address
		Configuration map[string]string
	}{parentHash, pool, optical, values})
	if err != nil {
		return unavailable, err
	}
	replayHash, err := digest(struct {
		Transaction common.Hash
		Header      common.Hash
		Index       uint32
		PreState    [32]byte
		Receipt     *types.Receipt
	}{b.Transaction.Hash(), bundleBlockHash(b), index, preHash, b.Receipt})
	if err != nil {
		return unavailable, err
	}
	configDigest := accounting.Digest(hex.EncodeToString(configHash[:]))
	preDigest := accounting.Digest(hex.EncodeToString(preHash[:]))
	replayDigest := accounting.Digest(hex.EncodeToString(replayHash[:]))
	zero := strings.ToLower(optical.Hex())
	bps, conversionErr := checked.Convert[uint16](fee)
	if conversionErr != nil {
		return accounting.ExecutionPolicy{}, conversionErr
	}
	return accounting.ExecutionPolicy{Quality: "qualified_execution", FeeBPS: &bps, ConfigDigest: &configDigest, PreTransactionStateDigest: &preDigest, ReplayEvidenceDigest: &replayDigest, OpticalImplementation: &zero, Evidence: []accounting.EvidenceRef{{Kind: "first-transaction-constant-fee-nohook", ArtifactSHA256: string(replayDigest), ArtifactID: strings.ToLower(b.Transaction.Hash().Hex())}}}, nil
}
func rawRecord(l *types.Log) store.RawRecord {
	topics := make([]string, len(l.Topics))
	for i, t := range l.Topics {
		topics[i] = strings.ToLower(t.Hex())
	}
	return store.RawRecord{TransactionHash: strings.ToLower(l.TxHash.Hex()), BlockHash: strings.ToLower(l.BlockHash.Hex()), Emitter: strings.ToLower(l.Address.Hex()), Height: int64(l.BlockNumber), TransactionIndex: uint32(l.TxIndex), LogIndex: uint32(l.Index), Topics: topics, Data: append([]byte{}, l.Data...)} //nolint:gosec // chain value uses the existing signed storage representation
}
func (a *RPCQualification) discover(ctx context.Context, receipts types.Receipts) (*RPCQualification, error) {
	started := time.Now()
	defer func() { RecordReadPart(ctx, "discover", time.Since(started)) }()
	owned := a.options
	changed := false
	for _, r := range receipts {
		for _, l := range r.Logs {
			if l.Address != common.HexToAddress(owned.Manifest.Roles[valueSidioraFactory].Address) {
				continue
			}
			env, err := a.registry.Decode(*l)
			if err != nil {
				return nil, qualificationRefusal(valueSidioraFactory, owned.Manifest.Roles[valueSidioraFactory].Kind, l.Address, "identity")
			}
			if env.Status != valueDecoded || env.EventName != valueMarketCreated || env.EmitterRole != valueSidioraFactory || env.Event == nil || env.Family == nil || env.Family.Authority != valueNative {
				continue
			}
			factory, err := a.epoch(l.Address, decode.Order{Block: l.BlockNumber, Transaction: l.TxIndex, Log: l.Index})
			if err != nil {
				return nil, err
			}
			if _, err = a.validateCode(ctx, factory, l.BlockHash); err != nil {
				return nil, err
			}
			for _, item := range []struct{ Key, Role string }{{"token", valueSidioraERC20}, {"pool", valueSidioraPool}} {
				value, ok := env.Event.Args[item.Key].(string)
				if !ok || !common.IsHexAddress(value) {
					return nil, qualificationRefusal(item.Role, a.discoveryKind(item.Role), common.Address{}, "identity")
				}
				address := common.HexToAddress(value)
				exists := false
				for _, e := range owned.Epochs {
					if e.Deployment.Address == address {
						exists = true
						break
					}
				}
				if exists {
					continue
				}
				e, err := a.discoveryEpoch(owned, address, item.Role, decode.Order{Block: l.BlockNumber, Transaction: l.TxIndex, Log: 0})
				if err != nil {
					return nil, err
				}
				if _, err = a.validateCode(ctx, e, l.BlockHash); err != nil {
					return nil, err
				}
				if item.Role == valueSidioraERC20 {
					source, err := a.address(ctx, address, "deploymentFactory()", l.BlockHash)
					if err != nil || source != l.Address {
						return nil, e.refusal("identity")
					}
				}
				if len(owned.Epochs) >= 4096 {
					return nil, e.refusal("coverage")
				}
				if !changed {
					owned, err = clone(a.options)
					if err != nil {
						return nil, err
					}
				}
				owned.Epochs = append(owned.Epochs, e)
				changed = true
			}
		}
	}
	if !changed {
		return a, nil
	}
	deployments := make([]decode.Deployment, len(owned.Epochs))
	for i, e := range owned.Epochs {
		deployments[i] = e.Deployment
	}
	registry, err := decode.NewRegistry(owned.CatalogJSON, deployments)
	if err != nil {
		return nil, qualificationRefusal("discovery", valueUnknown, common.Address{}, "coverage")
	}
	return &RPCQualification{client: a.client, options: owned, registry: registry, manifestHash: a.manifestHash, privateFixture: a.privateFixture, identityVerified: a.identityVerified, reads: a.reads}, nil
}

type pinnedHeight struct {
	header   *types.Header
	block    pinnedBlock
	receipts types.Receipts
	// skipped: the block's bloom excluded every gated address when it was
	// pinned, so its receipts were not read.
	skipped bool
}

// pinRange pins the range's blocks in parallel (read-ahead pins first). Every
// read is independent and bound to the node-named block identity; the
// chain-order checks (parent linkage, discovery, decoding) run sequentially
// over the results. gate, when set, skips receipts of blocks it proves
// irrelevant.
func (a *RPCQualification) pinRange(ctx context.Context, from, to uint64, gate bloomGate) ([]pinnedHeight, error) {
	started := time.Now()
	defer func() { RecordReadPart(ctx, "pinsWall", time.Since(started)) }()
	a.reads.dropAheadBelow(from)
	out := make([]pinnedHeight, to-from+1)
	errs := make([]error, len(out))
	readCtx, cancelAll := context.WithCancel(ctx)
	defer cancelAll()
	var firstErr error
	var firstErrOnce sync.Once
	var totalsMu sync.Mutex
	totalTransactions, totalLogs, totalBytes := 0, 0, 0
	slots := make(chan struct{}, a.reads.rangeConcurrency())
	var wg sync.WaitGroup
	// Chain identity and individual heights are independent. Do not publish
	// any of the pins until the chain and the entire range have passed.
	wg.Go(func() {
		chain, err := a.client.ChainID(readCtx)
		if err != nil || chain == nil || chain.Cmp(big.NewInt(125)) != 0 {
			firstErrOnce.Do(func() { firstErr = ErrQualification; cancelAll() })
		}
	})
	for i := range out {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			defer func() {
				if from == to || gate != nil || out[i].block.Header == nil {
					return
				}
				totalsMu.Lock()
				defer totalsMu.Unlock()
				totalTransactions += len(out[i].block.Transactions)
				for _, r := range out[i].receipts {
					if r == nil {
						errs[i] = ErrQualification
						firstErrOnce.Do(func() { firstErr = ErrQualification; cancelAll() })
						return
					}
					totalLogs += len(r.Logs)
					for _, log := range r.Logs {
						if log == nil {
							errs[i] = ErrQualification
							firstErrOnce.Do(func() { firstErr = ErrQualification; cancelAll() })
							return
						}
						totalBytes += 256 + len(log.Data) + 32*len(log.Topics)
					}
				}
				if totalTransactions > 4096 || totalLogs > 65536 || totalBytes > 32<<20 {
					errs[i] = ErrQualification
					firstErrOnce.Do(func() { firstErr = ErrQualification; cancelAll() })
				}
			}()
			offset, err := checked.Convert[uint64](i)
			if err != nil {
				errs[i] = err
				return
			}
			if pinned, ok := a.reads.takeAhead(readCtx, from+offset); ok {
				out[i] = pinned
				return
			}
			if cached, ok := a.reads.height(from + offset); ok && livePlan(ctx) == nil {
				out[i] = pinnedHeight{header: cached.block.Header, block: cached.block, receipts: cached.receipts}
				return
			}
			select {
			case slots <- struct{}{}:
			case <-readCtx.Done():
				errs[i] = readCtx.Err()
				return
			}
			defer func() { <-slots }()
			read, cancel := context.WithTimeout(readCtx, a.options.Timeout)
			defer cancel()
			block, receipts, skipped, err := a.pinnedBlockAtHeight(read, from+offset, gate)
			if err != nil {
				errs[i] = err
				firstErrOnce.Do(func() { firstErr = err; cancelAll() })
				return
			}
			out[i] = pinnedHeight{header: block.Header, block: block, receipts: receipts, skipped: skipped}
		}(i)
	}
	wg.Wait()
	if firstErr != nil {
		return nil, firstErr
	}
	for _, err := range errs {
		if err != nil {
			if ctx.Err() != nil {
				return nil, ctx.Err()
			}
			return nil, err
		}
	}
	for i, pin := range out {
		if !pin.skipped {
			cached := cachedBlock{pin.block, pin.receipts}
			a.reads.storeBlock(pin.block.Hash, cached)
			a.reads.storeHeight(from+uint64(i), cached)
		}
	}
	return out, nil
}

func (a *RPCQualification) sourceBlocks(ctx context.Context, from, to uint64) (store.CanonicalBatch, *RPCQualification, error) {
	return a.sourceBlocksPinned(ctx, from, to, nil)
}

// LivePins binds a speculative range read to the issuing authority. The
// committed source must still independently supply matching blocks and logs.
type LivePins struct {
	authority *RPCQualification
	from, to  uint64
	pins      []pinnedHeight
}

func (a *RPCQualification) PinLive(ctx context.Context, from, to uint64) (*LivePins, error) {
	if from < a.options.Manifest.ActivationHeight || to < from || to > math.MaxInt64 || to-from >= 64 {
		return nil, ErrBinding
	}
	pins, err := a.pinRange(ctx, from, to, a.current().bloomGate())
	if err != nil {
		return nil, err
	}
	if p := livePlan(ctx); p != nil {
		for _, pin := range pins {
			p.headers.Store(pin.block.Hash, pin.header)
		}
	}
	return &LivePins{a, from, to, pins}, nil
}

func (a *RPCQualification) sourceBlocksPinned(ctx context.Context, from, to uint64, pinned []pinnedHeight) (store.CanonicalBatch, *RPCQualification, error) {
	a.sourceMu.Lock()
	defer a.sourceMu.Unlock()
	fromInt64, conversionErr := checked.Convert[int64](from)
	if conversionErr != nil {
		return store.CanonicalBatch{}, nil, conversionErr
	}
	b := store.CanonicalBatch{ChainID: 125, PreviousHeight: fromInt64 - 1, Blocks: []store.BlockCompleteness{}, Records: []store.RawRecord{}}
	if from < a.options.Manifest.ActivationHeight || to < from || to > math.MaxInt64 || to-from >= 64 {
		return b, nil, ErrBinding
	}
	authority := a
	if a.discovered != nil {
		authority = a.discovered
	}
	gate := authority.bloomGate()
	var err error
	if pinned == nil {
		pinned, err = a.pinRange(ctx, from, to, gate)
		if err != nil {
			return b, nil, err
		}
	}
	var prior common.Hash
	for height := from; height <= to; height++ {
		read, cancel := context.WithTimeout(ctx, a.options.Timeout)
		fetched := pinned[height-from]
		header, block, receipts := fetched.header, fetched.block, fetched.receipts
		if height > from && header.ParentHash != prior {
			cancel()
			return b, nil, ErrQualification
		}
		if fetched.skipped {
			// Pinned without receipts under the gate of its read; a market
			// discovered since may make the bloom relevant now.
			if gate.relevant(header.Bloom) {
				if block, receipts, err = a.pinnedReceipts(read, block); err != nil {
					cancel()
					return b, nil, err
				}
				a.reads.storeBlock(block.Hash, cachedBlock{block, receipts})
				a.reads.receiptReads.Add(1)
			} else {
				a.reads.bloomSkipped.Add(1)
			}
		} else {
			a.reads.receiptReads.Add(1)
		}
		if p := livePlan(ctx); p != nil && p.atHead && a.reads.advanceSlots(fetched, p) && a.identityVerified {
			warmStart := time.Now()
			a.warmSlots(read, block.Hash)
			RecordReadPart(ctx, "warmSlots", time.Since(warmStart))
		}
		previous := authority
		authority, err = authority.discover(read, receipts)
		if err != nil {
			cancel()
			return b, nil, err
		}
		if authority != previous {
			gate = authority.bloomGate()
		}
		count := 0
		var checks []func() error
		type emitterKey struct {
			address common.Address
			from    decode.Order
		}
		seen := make(map[emitterKey]bool)
		for _, r := range receipts {
			before := count
			for _, l := range r.Logs {
				e, err := authority.epoch(l.Address, decode.Order{Block: l.BlockNumber, Transaction: l.TxIndex, Log: l.Index})
				if err != nil {
					continue
				}
				k := emitterKey{l.Address, e.Deployment.From}
				if !seen[k] {
					seen[k] = true
					checks = append(checks, func() error {
						if _, err := authority.validateCode(read, e, block.Hash); err != nil {
							return fmt.Errorf("%w: source log %d %s code epoch at %s: %v", ErrQualification, l.Index, e.Deployment.Role, e.Deployment.Address, err)
						}
						return nil
					})
				}
				if _, err = authority.registry.Decode(*l); err != nil {
					cancel()
					return b, nil, err
				}
				b.Records = append(b.Records, rawRecord(l))
				count++
				if from < to && len(b.Records) > 65536 {
					cancel()
					return b, nil, ErrQualification
				}
			}
			if p := livePlan(ctx); p != nil && count > before {
				checks = append(checks, func() error { return p.verifyReceipt(read, r) })
			}
		}
		checksStart := time.Now()
		checkErr := parallelItems(len(checks), func(i int) error { return checks[i]() })
		RecordReadPart(ctx, "checks", time.Since(checksStart))
		if err := checkErr; err != nil {
			cancel()
			return b, nil, err
		}
		heightInt64, conversionErr := checked.Convert[int64](height)
		if conversionErr != nil {
			cancel()
			return b, nil, conversionErr
		}
		b.Blocks = append(b.Blocks, store.BlockCompleteness{Height: heightInt64, Hash: strings.ToLower(block.Hash.Hex()), RawCount: count, FetchComplete: true, RequiredDecodeComplete: true})
		prior = block.Hash
		cancel()
	}
	identity, err := digest(struct {
		Genesis  common.Hash
		Anchor   *BlockAnchor `json:",omitempty"`
		Manifest string
		Blocks   []store.BlockCompleteness
		Records  []store.RawRecord
	}{a.options.GenesisHash, a.options.Anchor, a.manifestHash, b.Blocks, b.Records})
	if err != nil {
		return b, nil, err
	}
	b.BatchID = "rpc-" + hex.EncodeToString(identity[:])
	a.discovered = authority
	return b, authority, nil
}
func (a *RPCQualification) issueBatch(ctx context.Context, b store.CanonicalBatch) ([]*QualifiedReceipt, error) {
	hashes := map[common.Hash]bool{}
	for _, r := range b.Records {
		if !rpcHash(r.TransactionHash) {
			return nil, ErrBinding
		}
		hashes[common.HexToHash(r.TransactionHash)] = true
	}
	keys := make([]common.Hash, 0, len(hashes))
	for h := range hashes {
		keys = append(keys, h)
	}
	sort.Slice(keys, func(i, j int) bool { return bytes.Compare(keys[i][:], keys[j][:]) < 0 })
	if len(b.Blocks) > 1 && len(keys) > 4096 {
		return nil, ErrQualification
	}
	qualified := make([]*QualifiedReceipt, len(keys))
	if err := parallelItems(len(keys), func(i int) error {
		h := keys[i]
		bundle, err := a.Bundle(ctx, h)
		if err != nil {
			return err
		}
		q, err := Qualify(ctx, a.registry, a, bundle)
		if err != nil {
			return fmt.Errorf("%w: transaction %s: %v", ErrQualification, h, err)
		}
		qualified[i] = q
		return nil
	}); err != nil {
		return nil, err
	}
	if err := ValidateBindings(ctx, b, qualified); err != nil {
		return nil, err
	}
	return qualified, nil
}
func (a *RPCQualification) FetchQualifiedBatch(ctx context.Context, from, to uint64) (store.CanonicalBatch, []*QualifiedReceipt, error) {
	b, authority, err := a.sourceBlocks(ctx, from, to)
	if err != nil {
		return b, nil, err
	}
	receipts, err := authority.issueBatch(ctx, b)
	return b, receipts, err
}
func (a *RPCQualification) QualifiedBatch(ctx context.Context, b store.CanonicalBatch) ([]*QualifiedReceipt, error) {
	return a.qualifiedBatch(ctx, b, nil)
}
func (r *LivePins) QualifiedBatch(ctx context.Context, b store.CanonicalBatch) ([]*QualifiedReceipt, error) {
	if r == nil || r.authority == nil {
		return nil, ErrBinding
	}
	return r.authority.qualifiedBatch(ctx, b, r)
}
func (a *RPCQualification) qualifiedBatch(ctx context.Context, b store.CanonicalBatch, r *LivePins) ([]*QualifiedReceipt, error) {
	if b.ChainID != 125 || len(b.Blocks) > 1 && len(b.Records) > 65536 || len(b.Blocks) == 0 || len(b.Blocks) > 64 || b.Blocks[0].Height < 0 || b.Blocks[len(b.Blocks)-1].Height < 0 {
		return nil, ErrBinding
	}
	firstHeightUint, conversionErr := checked.Convert[uint64](b.Blocks[0].Height)
	if conversionErr != nil {
		return nil, conversionErr
	}
	lastHeightUint, conversionErr := checked.Convert[uint64](b.Blocks[len(b.Blocks)-1].Height)
	if conversionErr != nil {
		return nil, conversionErr
	}
	var pinned []pinnedHeight
	if r != nil {
		if r.from != firstHeightUint || r.to != lastHeightUint {
			return nil, ErrBinding
		}
		pinned = r.pins
	}
	expected, authority, err := a.sourceBlocksPinned(ctx, firstHeightUint, lastHeightUint, pinned)
	if err != nil {
		return nil, err
	}
	if len(expected.Blocks) != len(b.Blocks) || len(expected.Records) != len(b.Records) {
		return nil, ErrBinding
	}
	for i, block := range expected.Blocks {
		if block != b.Blocks[i] {
			return nil, ErrBinding
		}
	}
	byPosition := map[string]store.RawRecord{}
	for _, raw := range expected.Records {
		rawLogIndexUint64, conversionErr := checked.Convert[uint64](raw.LogIndex)
		if conversionErr != nil {
			return nil, conversionErr
		}
		byPosition[raw.TransactionHash+":"+strconv.FormatUint(rawLogIndexUint64, 10)] = raw
	}
	for _, raw := range b.Records {
		rawLogIndexUint642, conversionErr := checked.Convert[uint64](raw.LogIndex)
		if conversionErr != nil {
			return nil, conversionErr
		}
		key := raw.TransactionHash + ":" + strconv.FormatUint(rawLogIndexUint642, 10)
		want, ok := byPosition[key]
		if !ok {
			return nil, ErrBinding
		}
		x, err := digest(raw)
		if err != nil {
			return nil, err
		}
		y, err := digest(want)
		if err != nil || x != y {
			return nil, ErrBinding
		}
		delete(byPosition, key)
	}
	if len(byPosition) != 0 {
		return nil, ErrBinding
	}
	return authority.issueBatch(ctx, b)
}

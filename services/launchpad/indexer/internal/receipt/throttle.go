package receipt

import (
	"context"
	"encoding/json"
	"math/rand/v2"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/ethereum/go-ethereum/common"
)

// Rate-limited and inconsistent node answers.
//
// Public nodes limit requests per client and answer HTTP 429 (JSON-RPC
// -32005 "rate limit exceeded") above the limit. Such an answer says nothing
// about the chain, so the bounded transport retries that one request after a
// delay (Retry-After when the node sends it, otherwise an exponential backoff
// with jitter) instead of failing the read and with it the whole batch. The
// time one request may spend waiting on refusals is bounded by the throttle
// budget; a node that keeps refusing past it gets its answer passed on, and
// the caller fails exactly as before.
//
// While refusals arrive each leg (primary and archive) lowers the number of
// requests it keeps in flight (halved at most once per cut interval) and
// regains one slot per window of successful answers, so the reader settles
// below the node's limit instead of running into it again at full speed.
//
// An answer that is not data for the request (an error page in place of a
// JSON-RPC body, a block of another height or hash, receipts of another block)
// is asked again a bounded number of times; if it persists it is passed on
// unchanged and verified exactly like any other answer.

const (
	// DefaultThrottleBudget bounds the time one request may wait on
	// rate-limit refusals before the refusal is passed on.
	DefaultThrottleBudget = 20 * time.Second
	MinThrottleBudget     = time.Second
	MaxThrottleBudget     = 120 * time.Second

	throttleBaseDelay   = 100 * time.Millisecond
	throttleMaxDelay    = 2 * time.Second
	throttleCutInterval = 250 * time.Millisecond
	// inconsistentRereads bounds how often an answer that is not data for its
	// request is asked again.
	inconsistentRereads = 3
	inconsistentDelay   = 50 * time.Millisecond
)

var transportRequests, transportRetries, transportThrottled, transportInconsistent atomic.Uint64

// TransportCounters are process-wide counts of the bounded qualification
// transport: HTTP requests sent, requests repeated (after a refusal or an
// answer that was not data), rate-limit refusals received and answers that
// were not data for their request.
type TransportCounters struct {
	Requests, Retries, Throttled, Inconsistent uint64
}

// ReadTransportCounters reports the process-wide transport counts.
func ReadTransportCounters() TransportCounters {
	return TransportCounters{transportRequests.Load(), transportRetries.Load(), transportThrottled.Load(), transportInconsistent.Load()}
}

// adaptiveLimit is an additive-increase, multiplicative-decrease bound on
// requests in flight to one node.
type adaptiveLimit struct {
	mu        sync.Mutex
	limit     int
	ceiling   int
	inFlight  int
	successes int
	lastCut   time.Time
	refused   time.Time
	wake      chan struct{}
	memory    *limitMemory
}

// limitMemory carries the bound learned for one node across clients: the
// historical reader builds a new client for every range, and a client that
// started again at its ceiling would run into the node's limit once per range.
type limitMemory struct {
	mu    sync.Mutex
	limit int
	at    time.Time
}

// limitMemoryTTL is how long a learned bound outlives its last change; a
// client created later starts at its ceiling again.
const limitMemoryTTL = 30 * time.Second

var (
	limitMemoriesMu sync.Mutex
	limitMemories   = map[string]*limitMemory{}
)

func newAdaptiveLimit(ceiling int) *adaptiveLimit {
	ceiling = max(1, ceiling)
	return &adaptiveLimit{limit: ceiling, ceiling: ceiling, wake: make(chan struct{})}
}

// newNodeLimit is newAdaptiveLimit starting from the bound recently learned
// for the node named by key.
func newNodeLimit(key string, ceiling int) *adaptiveLimit {
	l := newAdaptiveLimit(ceiling)
	limitMemoriesMu.Lock()
	memory := limitMemories[key]
	if memory == nil {
		memory = &limitMemory{}
		limitMemories[key] = memory
	}
	limitMemoriesMu.Unlock()
	memory.mu.Lock()
	if memory.limit > 0 && time.Since(memory.at) < limitMemoryTTL {
		l.limit = min(l.ceiling, memory.limit)
	}
	memory.mu.Unlock()
	l.memory = memory
	return l
}

func (l *adaptiveLimit) remember() {
	if l.memory == nil {
		return
	}
	l.memory.mu.Lock()
	l.memory.limit, l.memory.at = l.limit, time.Now()
	l.memory.mu.Unlock()
}

func (l *adaptiveLimit) acquire(ctx context.Context) error {
	if l == nil {
		return nil
	}
	for {
		l.mu.Lock()
		if l.inFlight < l.limit {
			l.inFlight++
			l.mu.Unlock()
			return nil
		}
		wake := l.wake
		l.mu.Unlock()
		select {
		case <-wake:
		case <-ctx.Done():
			return ctx.Err()
		}
	}
}

// release returns a slot; throttled reports a rate-limit refusal.
func (l *adaptiveLimit) release(throttled bool) {
	if l == nil {
		return
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	l.inFlight--
	if throttled {
		l.successes = 0
		now := time.Now()
		l.refused = now
		if now.Sub(l.lastCut) >= throttleCutInterval {
			l.limit = max(1, l.limit/2)
			l.lastCut = now
			l.remember()
		}
	} else {
		l.successes++
		// Grow by one per window of successes, and not within a cut
		// interval of the last refusal.
		if l.successes >= l.limit && l.limit < l.ceiling && time.Since(l.refused) >= throttleCutInterval {
			l.limit++
			l.successes = 0
			l.remember()
		}
	}
	close(l.wake)
	l.wake = make(chan struct{})
}

func (l *adaptiveLimit) current() int {
	if l == nil {
		return 0
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.limit
}

// throttledAnswer reports a rate-limit refusal: HTTP 429, or a JSON-RPC
// -32005 error naming a request rate limit, or -32000 when its message says
// the request was rejected for a rate limit. Other -32000 errors are chain
// answers and must continue through normal qualification.
func throttledAnswer(response *http.Response, encoded []byte) bool {
	if response == nil {
		return false
	}
	if response.StatusCode == http.StatusTooManyRequests {
		return true
	}
	var envelope struct {
		Error *struct {
			Code    int    `json:"code"`
			Message string `json:"message"`
		} `json:"error"`
	}
	if json.Unmarshal(encoded, &envelope) != nil || envelope.Error == nil {
		return false
	}
	message := strings.ToLower(envelope.Error.Message)
	switch envelope.Error.Code {
	case -32005:
		return strings.Contains(message, "rate limit") || strings.Contains(message, "too many requests")
	case -32000:
		// A contract may revert with these words: that is its answer.
		return strings.Contains(message, "rejected due to rate limit") && !strings.Contains(message, "revert")
	default:
		return false
	}
}

// throttleDelay is the wait before asking again: the node's Retry-After when
// present (seconds or an HTTP date), otherwise an exponential backoff with
// jitter.
func throttleDelay(response *http.Response, attempt int) time.Duration {
	if response != nil {
		if value := strings.TrimSpace(response.Header.Get("Retry-After")); value != "" {
			if seconds, err := strconv.Atoi(value); err == nil && seconds >= 0 {
				return time.Duration(seconds) * time.Second
			}
			if at, err := http.ParseTime(value); err == nil {
				return max(0, time.Until(at))
			}
		}
	}
	backoff := throttleMaxDelay
	if attempt < 8 {
		backoff = min(throttleMaxDelay, throttleBaseDelay<<attempt)
	}
	// Half fixed, half random: refused requests do not return together.
	return backoff/2 + rand.N(backoff/2+1) //nolint:gosec // jitter, not a secret
}

// inconsistentAnswer reports an answer that is not data for its request.
func inconsistentAnswer(response *http.Response, method string, params []json.RawMessage, encoded []byte) bool {
	if response == nil || response.StatusCode != http.StatusOK {
		return false
	}
	var envelope struct {
		JSONRPC string          `json:"jsonrpc"`
		Result  json.RawMessage `json:"result"`
		Error   json.RawMessage `json:"error"`
	}
	if json.Unmarshal(encoded, &envelope) != nil || envelope.JSONRPC != "2.0" {
		// An error page or a cut answer in place of a JSON-RPC body.
		return true
	}
	if len(envelope.Error) > 0 && string(envelope.Error) != "null" || len(params) == 0 {
		return false
	}
	switch method {
	case valueEthGetBlockByNumber:
		var tag string
		if json.Unmarshal(params[0], &tag) != nil || !strings.HasPrefix(tag, "0x") {
			return false
		}
		requested, err := strconv.ParseUint(tag[2:], 16, 64)
		if err != nil {
			return false
		}
		if len(envelope.Result) == 0 || string(envelope.Result) == "null" {
			// A node behind the others does not know the height yet.
			return true
		}
		var block struct {
			Number string `json:"number"`
		}
		if json.Unmarshal(envelope.Result, &block) != nil || !strings.HasPrefix(block.Number, "0x") {
			return true
		}
		number, err := strconv.ParseUint(block.Number[2:], 16, 64)
		return err != nil || number != requested
	case valueEthGetBlockByHash:
		var hash common.Hash
		if json.Unmarshal(params[0], &hash) != nil || len(envelope.Result) == 0 || string(envelope.Result) == "null" {
			return false
		}
		var block struct {
			Hash *common.Hash `json:"hash"`
		}
		return json.Unmarshal(envelope.Result, &block) != nil || block.Hash != nil && *block.Hash != hash
	case valueEthGetBlockReceipts:
		hash, ok := receiptsBlockHash(params[0])
		if !ok || len(envelope.Result) == 0 || string(envelope.Result) == "null" {
			return false
		}
		var receipts []struct {
			BlockHash *common.Hash `json:"blockHash"`
		}
		if json.Unmarshal(envelope.Result, &receipts) != nil {
			return true
		}
		for _, r := range receipts {
			if r.BlockHash == nil || *r.BlockHash != hash {
				return true
			}
		}
	}
	return false
}

// receiptsBlockHash returns the block hash an eth_getBlockReceipts call names
// (a bare hash or a block-number-or-hash object).
func receiptsBlockHash(param json.RawMessage) (common.Hash, bool) {
	var hash string
	if json.Unmarshal(param, &hash) == nil {
		if len(hash) == 66 && strings.HasPrefix(hash, "0x") {
			return common.HexToHash(hash), true
		}
		return common.Hash{}, false
	}
	var selector struct {
		BlockHash *common.Hash `json:"blockHash"`
	}
	if json.Unmarshal(param, &selector) != nil || selector.BlockHash == nil {
		return common.Hash{}, false
	}
	return *selector.BlockHash, true
}

func waitFor(ctx context.Context, delay time.Duration) bool {
	if delay <= 0 {
		return ctx.Err() == nil
	}
	timer := time.NewTimer(delay)
	defer timer.Stop()
	select {
	case <-timer.C:
		return true
	case <-ctx.Done():
		return false
	}
}

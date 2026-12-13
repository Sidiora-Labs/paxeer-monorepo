// Package source provides swappable EVM log + chain-head sources for the
// indexer, parity with the TS source-factory (paxscan | rpc | rpc-getlogs).
//
//   - rpc-getlogs : load-balanced eth_getLogs over a pool of validator RPCs with
//     stale-node quarantine + failover (live-preferred). [evm.go]
//   - rpc         : single-node eth_getLogs (local-dev / disaster-recovery). [evm.go]
//   - paxscan     : SQL reads from the Blockscout DB (backfill-preferred). [paxscan.go]
//
// Meta-AG is excluded from the new chain (L4), so the monitored address set is
// just the EventEmitter and there is no meta-ag log partition.
package source

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/core/indexer/internal/checked"
	"github.com/ethereum/go-ethereum/common"

	ethtypes "github.com/ethereum/go-ethereum/core/types"

	"github.com/Sidiora-Technologies/KindleLaunch/protocol"
)

// FetchOptions bounds one fetchLogs call.
type FetchOptions struct {
	// MonitoredAddresses is the set of lowercased 0x-hex contract addresses to
	// fetch logs for (the EventEmitter for this build).
	MonitoredAddresses []string
	// FromBlock / ToBlock is the inclusive range.
	FromBlock int64
	ToBlock   int64
	// Concurrency caps parallel per-block enrichment calls (rpc sources only).
	Concurrency     int
	Historical      bool
	skipProvenEmpty bool // Allow the empty-range shortcut when every header is independently pinned.
}

// ParallelBatchRead runs a bounded set of indexed reads. Results retain input
// order, and a failed read or cancelled context stops queued and in-flight
// reads through the derived context before the function returns.
func ParallelBatchRead[T any](ctx context.Context, count, concurrency int, read func(context.Context, int) (T, error)) ([]T, error) {
	if count < 0 || concurrency < 1 || read == nil {
		return nil, sourceError(InvalidError, "batch-read", nil)
	}
	if count == 0 {
		return []T{}, nil
	}
	if concurrency > count {
		concurrency = count
	}
	readCtx, cancel := context.WithCancel(ctx)
	defer cancel()
	results := make([]T, count)
	jobs := make(chan int)
	var wg sync.WaitGroup
	var first error
	var firstOnce sync.Once
	worker := func() {
		defer wg.Done()
		for index := range jobs {
			value, err := read(readCtx, index)
			if err != nil {
				firstOnce.Do(func() { first = err; cancel() })
				continue
			}
			results[index] = value
		}
	}
	for range concurrency {
		wg.Add(1)
		go worker()
	}
dispatch:
	for index := range count {
		select {
		case jobs <- index:
		case <-readCtx.Done():
			break dispatch
		}
		if readCtx.Err() != nil {
			break
		}
	}
	close(jobs)
	wg.Wait()
	if ctx.Err() != nil {
		return nil, ctx.Err()
	}
	if first != nil {
		return nil, first
	}
	return results, nil
}

// FetchResult is the source-agnostic output consumed by the processor.
type FetchResult struct {
	// Production completeness metadata; legacy adapters leave Complete false.
	Complete       bool
	CoveredRanges  []CoveredRange
	Blocks         map[uint64]BlockRecord
	ManifestDigest string
	Explorer       *ExplorerProvenance
	// Logs are the matched logs in (block, logIndex) ascending order.
	Logs []ethtypes.Log
	// BlockTimestamps maps block number -> unix epoch seconds.
	BlockTimestamps map[uint64]int64
	// TxFromMap maps a lowercased tx hash -> the EOA `from` that signed it,
	// populated only for the Swap-like events that need it (see TxFromTopics).
	TxFromMap map[string]string
}

// LogSource fetches decoded-ready logs for a block range.
type LogSource interface {
	FetchLogs(ctx context.Context, opts FetchOptions) (FetchResult, error)
	Name() string
	Close() error
}

// HeadSource reports the current chain head.
type HeadSource interface {
	Head(ctx context.Context) (int64, error)
	Name() string
	Close() error
}

// txFromTopics is the set of topic0s whose authoritative EOA sender lives on the
// transaction's `from` rather than in the event args (Swap, TokenForTokenSwap).
// Computed once from the protocol registry so it always tracks the bindings.
// (BestRouteSwap / MultiHopSwap are meta-ag events, excluded — L4.)
var txFromTopics = buildTxFromTopics()

func buildTxFromTopics() map[string]struct{} {
	want := map[string]struct{}{"Swap": {}, "TokenForTokenSwap": {}}
	out := make(map[string]struct{})
	for _, d := range protocol.Events() {
		if _, ok := want[d.Name]; ok {
			out[strings.ToLower(d.Topic0.Hex())] = struct{}{}
		}
	}
	return out
}

// needsTxFrom reports whether a log's topic0 requires an EOA-sender lookup.
func needsTxFrom(topic0 string) bool {
	_, ok := txFromTopics[strings.ToLower(topic0)]
	return ok
}

type EndpointHealth struct {
	SourceID         string
	LastGoodHeight   uint64
	LastHash         common.Hash
	QuarantineReason string
	FirstFailureAt   time.Time
	RecoveryChecks   uint64
}
type IntegrityIncident struct {
	Height                                uint64
	AcceptedHash, ConflictingHash         common.Hash
	AcceptedSourceID, ConflictingSourceID string
	DetectedAt                            time.Time
}
type SourceSelectionAuthorization struct {
	ID, Kind, Scope, Reason, RequestedBy, ApprovedBy, State, PayloadHash string
	Revision                                                             uint64
	Expires                                                              time.Time
	SourceID                                                             string
	Height                                                               uint64
	Hash                                                                 common.Hash
}
type SourceSelectionAuthority interface {
	AuthorizeSourceSelection(context.Context, string, string, uint64, common.Hash) (SourceSelectionAuthorization, error)
}
type transportMetrics struct {
	throttles, invalidResponses      atomic.Uint64
	inFlight                         atomic.Int64
	responseBytes, retries, timeouts atomic.Uint64
	liveWaitNanos                    atomic.Int64
	historicalQueue                  atomic.Int64
}
type TransportMetrics struct {
	InFlightRequests                       int64
	ResponseBytes, RetryAttempts, Timeouts uint64
	// Throttles counts 429 answers and archive gateway overloads (502-504).
	Throttles                         uint64
	LiveWaitNanoseconds               int64
	PendingRanges                     int
	HistoricalQueueDepth              int64
	HistoricalPaused                  bool
	PausedBackfillNanoseconds         int64
	CancellationCompletionNanoseconds int64
}
type sourceLifecycle struct {
	mu         sync.Mutex
	closed     bool
	active     map[uint64]context.CancelFunc
	next       uint64
	drained    chan struct{}
	closeOnce  sync.Once
	completion atomic.Int64
	closeErr   error
}

func newSourceLifecycle() *sourceLifecycle {
	return &sourceLifecycle{active: map[uint64]context.CancelFunc{}, drained: make(chan struct{})}
}
func (l *sourceLifecycle) begin(parent context.Context) (context.Context, func(), error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.closed {
		return nil, nil, sourceError(ClosedError, "scheduler", nil)
	}
	if err := parent.Err(); err != nil {
		return nil, nil, err
	}
	if len(l.active) >= 1024 {
		return nil, nil, sourceError(OverloadError, "scheduler", nil)
	}
	ctx, cancel := context.WithCancel(parent)
	l.next++
	id := l.next
	l.active[id] = cancel
	var once sync.Once
	return ctx, func() {
		once.Do(func() {
			cancel()
			l.mu.Lock()
			delete(l.active, id)
			if l.closed && len(l.active) == 0 {
				select {
				case <-l.drained:
				default:
					close(l.drained)
				}
			}
			l.mu.Unlock()
		})
	}, nil
}
func (l *sourceLifecycle) close() error {
	l.closeOnce.Do(func() {
		started := time.Now()
		l.mu.Lock()
		l.closed = true
		for _, cancel := range l.active {
			cancel()
		}
		if len(l.active) == 0 {
			close(l.drained)
		}
		l.mu.Unlock()
		timer := time.NewTimer(20 * time.Second)
		defer timer.Stop()
		select {
		case <-l.drained:
		case <-timer.C:
			l.closeErr = sourceError(TimeoutError, "shutdown", context.DeadlineExceeded)
		}
		l.completion.Store(time.Since(started).Nanoseconds())
	})
	return l.closeErr
}

type backfillControl struct {
	mu                                           sync.Mutex
	highSince, lowSince, pausedSince, observedAt time.Time
	paused                                       bool
	pausedNanos                                  int64
	changed                                      chan struct{}
}

func (s *CommittedSource) ReportLiveLag(observedAt time.Time, lag time.Duration) error {
	if lag < 0 {
		return sourceError(InvalidError, "lag", nil)
	}
	return s.reportHistoricalLag(observedAt, lag > 2*time.Second, lag < 500*time.Millisecond)
}

func (s *CommittedSource) reportHistoricalLag(observedAt time.Time, behind, caughtUp bool) error {
	if observedAt.IsZero() || observedAt.After(time.Now().Add(time.Second)) {
		return sourceError(InvalidError, "lag", nil)
	}
	b := &s.backfill
	b.mu.Lock()
	defer b.mu.Unlock()
	if !b.observedAt.IsZero() && observedAt.Before(b.observedAt) {
		return sourceError(InvalidError, "lag", nil)
	}
	b.observedAt = observedAt
	if !b.paused {
		if behind {
			if b.highSince.IsZero() {
				b.highSince = observedAt
			}
			if observedAt.Sub(b.highSince) >= 30*time.Second {
				b.paused = true
				b.pausedSince = observedAt
				b.changed = make(chan struct{})
				b.lowSince = time.Time{}
			}
		} else {
			b.highSince = time.Time{}
		}
	} else {
		if caughtUp {
			if b.lowSince.IsZero() {
				b.lowSince = observedAt
			}
			if observedAt.Sub(b.lowSince) >= 60*time.Second {
				b.paused = false
				b.pausedNanos += observedAt.Sub(b.pausedSince).Nanoseconds()
				b.highSince = time.Time{}
				close(b.changed)
			}
		} else {
			b.lowSince = time.Time{}
		}
	}
	return nil
}
func (s *CommittedSource) waitHistorical(ctx context.Context) error {
	for {
		s.backfill.mu.Lock()
		paused, changed := s.backfill.paused, s.backfill.changed
		s.backfill.mu.Unlock()
		if !paused {
			return ctx.Err()
		}
		select {
		case <-changed:
		case <-ctx.Done():
			return sourceError(TimeoutError, "historical-paused", ctx.Err())
		}
	}
}
func (s *CommittedSource) TransportMetrics() TransportMetrics {
	m := TransportMetrics{HistoricalQueueDepth: s.transport.historicalQueue.Load(), InFlightRequests: s.transport.inFlight.Load(), ResponseBytes: s.transport.responseBytes.Load(), RetryAttempts: s.transport.retries.Load(), Timeouts: s.transport.timeouts.Load(), Throttles: s.transport.throttles.Load(), LiveWaitNanoseconds: s.transport.liveWaitNanos.Load()}
	if s.lifecycle != nil {
		s.lifecycle.mu.Lock()
		m.PendingRanges = len(s.lifecycle.active)
		s.lifecycle.mu.Unlock()
		m.CancellationCompletionNanoseconds = s.lifecycle.completion.Load()
	}
	s.backfill.mu.Lock()
	m.HistoricalPaused = s.backfill.paused
	m.PausedBackfillNanoseconds = s.backfill.pausedNanos
	if s.backfill.paused {
		m.PausedBackfillNanoseconds += max(int64(0), time.Since(s.backfill.pausedSince).Nanoseconds())
	}
	s.backfill.mu.Unlock()
	return m
}
func (s *CommittedSource) disagreeLocked(e *committedEndpoint, height uint64, accepted, conflicting common.Hash) {
	e.quarantined = true
	e.generation++
	e.selection = nil
	e.health.QuarantineReason = "canonical_hash_disagreement"
	e.health.SourceID = e.id
	if e.health.FirstFailureAt.IsZero() {
		e.health.FirstFailureAt = time.Now().UTC()
	}
	e.health.RecoveryChecks = 0
	if s.incidents == nil {
		s.incidents = map[uint64]IntegrityIncident{}
	}
	if _, exists := s.incidents[height]; !exists {
		acceptedSource := ""
		if record, ok := s.cache[accepted]; ok {
			acceptedSource = record.SourceID
		}
		s.incidents[height] = IntegrityIncident{height, accepted, conflicting, acceptedSource, e.id, time.Now().UTC()}
	}
}
func (s *CommittedSource) fenceLocked(height uint64) error {
	for boundary, incident := range s.incidents {
		if height >= boundary {
			resolved := false
			for _, endpoint := range s.endpoints {
				if a := endpoint.selection; a != nil && !endpoint.quarantined && a.Height == boundary && a.Hash == incident.AcceptedHash && a.Expires.After(time.Now()) {
					resolved = true
					break
				}
			}
			if !resolved {
				return sourceError(IntegrityError, incident.ConflictingSourceID, nil)
			}
		}
	}
	return nil
}
func (s *CommittedSource) EndpointHealth() []EndpointHealth {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make([]EndpointHealth, 0, len(s.endpoints))
	for _, e := range s.endpoints {
		health := e.health
		health.SourceID = e.id
		out = append(out, health)
	}
	return out
}
func (s *CommittedSource) IntegrityIncidents() []IntegrityIncident {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make([]IntegrityIncident, 0, len(s.incidents))
	for _, incident := range s.incidents {
		out = append(out, incident)
	}
	return out
}

type RangeTask struct {
	ID           string
	Priority     string
	Deadline     time.Time
	Range        CoveredRange
	Attempt      uint32
	Cancellation context.Context
}
type rangeTaskKey struct{}

// liveRangePriority marks a range task the live processor started. Live reads
// never wait on the historical pause: the pause is released only by live
// progress, so a live read held by it could never be released.
const liveRangePriority = "live"

// liveRange reports whether ctx carries a live range task.
func liveRange(ctx context.Context) bool {
	task, ok := ctx.Value(rangeTaskKey{}).(RangeTask)
	return ok && task.Priority == liveRangePriority
}

// withLiveRange marks ctx as live work for blocks [from, to] (the read-ahead
// a live range starts).
func withLiveRange(ctx context.Context, from, to uint64) context.Context {
	deadline, _ := ctx.Deadline()
	return context.WithValue(ctx, rangeTaskKey{}, RangeTask{Priority: liveRangePriority, Deadline: deadline, Range: CoveredRange{from, to}, Cancellation: ctx})
}

func (l *sourceLifecycle) beginRange(parent context.Context, options FetchOptions, historical bool, manifest string) (context.Context, func(), error) {
	optionsFromBlockUint64, conversionErr := checked.Convert[uint64](options.FromBlock)
	if conversionErr != nil {
		return nil, nil, conversionErr
	}
	optionsToBlockUint64, conversionErr := checked.Convert[uint64](options.ToBlock)
	if conversionErr != nil {
		return nil, nil, conversionErr
	}
	ctx, done, err := l.begin(parent)
	if err != nil {
		return nil, nil, err
	}
	priority := liveRangePriority
	if historical {
		priority = "historical"
	}
	identity, _ := json.Marshal(struct {
		Priority, Manifest string
		From, To           int64
	}{priority, manifest, options.FromBlock, options.ToBlock})
	hash := sha256.Sum256(identity)
	deadline, _ := ctx.Deadline()

	task := RangeTask{ID: hex.EncodeToString(hash[:]), Priority: priority, Deadline: deadline, Range: CoveredRange{optionsFromBlockUint64, optionsToBlockUint64}, Cancellation: ctx}
	return context.WithValue(ctx, rangeTaskKey{}, task), done, nil
}

const historicalSteadyDistanceBlocks uint64 = 4

func (s *CommittedSource) ReportDurableHeight(observedAt time.Time, durable uint64) error {
	s.mu.Lock()
	headHash, headKnown := s.accepted[s.authoritative.Height]
	durableHash, durableKnown := s.accepted[durable]
	head, headCached := s.cache[headHash]
	committed, committedCached := s.cache[durableHash]
	s.mu.Unlock()
	if !headKnown || !durableKnown || !headCached || !committedCached || head.TimestampSeconds < committed.TimestampSeconds || head.Height < durable {
		return sourceError(IncompleteError, "durable-lag", nil)
	}
	distance := head.Height - durable
	behind := distance > historicalSteadyDistanceBlocks
	if floor := s.ArchiveFloor(); floor > 0 && durable < floor-1 {
		// Below the primaries' floor the live path catches up from the
		// archive; its distance to the head there does not arm the pause.
		behind = false
	}
	return s.reportHistoricalLag(observedAt, behind, distance <= historicalSteadyDistanceBlocks)
}

func (s *CommittedSource) Ready() error {
	if s == nil {
		return sourceError(IdentityError, "pool", nil)
	}
	if s.lifecycle != nil {
		s.lifecycle.mu.Lock()
		closed, pending := s.lifecycle.closed, len(s.lifecycle.active)
		s.lifecycle.mu.Unlock()
		if closed {
			return sourceError(ClosedError, "scheduler", nil)
		}
		if pending >= 1024 {
			return sourceError(OverloadError, "scheduler", nil)
		}
	}
	if len(s.eligible()) == 0 {
		return sourceError(IdentityError, "pool", nil)
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	boundary := s.authoritative.Height
	if boundary < ^uint64(0) {
		boundary++
	}
	return s.fenceLocked(boundary)
}

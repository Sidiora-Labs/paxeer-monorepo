// Package processor is the indexer spine: it polls the chain head, fetches logs
// for each block range via the configured source, decodes launchpad events,
// writes the typed tables idempotently, and fans the events out as signed
// webhooks AFTER the DB write (so a downstream consumer never sees an event
// whose row failed to persist). Parity with the TS block-processor.ts.
package processor

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"math/big"
	"strconv"
	"strings"
	"sync/atomic"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/core/indexer/internal/checked"
	"github.com/ethereum/go-ethereum/common"
	"github.com/jackc/pgx/v5/pgconn"

	"github.com/Sidiora-Technologies/KindleLaunch/core/indexer/internal/db/sqlcdb"
	"github.com/Sidiora-Technologies/KindleLaunch/core/indexer/internal/decode"
	"github.com/Sidiora-Technologies/KindleLaunch/core/indexer/internal/publisher"
	"github.com/Sidiora-Technologies/KindleLaunch/core/indexer/internal/receipt"
	"github.com/Sidiora-Technologies/KindleLaunch/core/indexer/internal/source"
	"github.com/Sidiora-Technologies/KindleLaunch/core/indexer/internal/store"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/delivery"
)

// NFTResolver resolves a pool's NFT id via the PoolRegistry (MarketCreated
// enrichment). A nil resolver, or a resolver error, yields a null nft_id —
// matching the TS fail-open behaviour.
type NFTResolver interface {
	NftIDByPool(ctx context.Context, pool common.Address) (*big.Int, error)
}

// Deps wires a Processor. All fields except NFT are required.
type QualifiedBatchSource interface {
	FetchQualifiedBatch(context.Context, uint64, uint64) (store.CanonicalBatch, []*receipt.QualifiedReceipt, error)
}

// ReserveReader reads a pool's reserves pinned to a block identity.
type ReserveReader interface {
	PoolReserves(context.Context, common.Address, common.Hash) (receipt.PoolReserves, error)
}

// ProcessorStore is the persistence boundary used by the processor. Canonical
// projections must use the transaction-bound store supplied by the backend.
type ProcessorStore interface {
	AcquireLease(ctx context.Context, chain int32, stream, owner string, ttl time.Duration) (int64, error)
	CanonicalEpochGuarded() bool
	CommitProjectedCanonical(ctx context.Context, b store.CanonicalBatch, project func(context.Context, *store.Store) ([]store.OutboxIntent, error)) error
	CommitProjectedCanonicalTx(ctx context.Context, b store.CanonicalBatch, project func(context.Context, store.CanonicalTx) ([]store.OutboxIntent, error)) error
	GetCanonicalWatermark(ctx context.Context, chain int32, stream string) (int64, error)
	CreationSnapshotCandidates(context.Context, int32, int) ([]store.CreationSnapshotCandidate, error)
	LastCompleteSnapshotBlock(context.Context, int32, string) (store.BlockCompleteness, error)
	CommitCreationSnapshot(context.Context, int32, string, string, int64, store.CreationSnapshotCandidate, store.BlockCompleteness, bool, *sqlcdb.InsertPoolStateSnapshotParams) error
	GetCursor(ctx context.Context, chainID int32) (*int64, error)
	GetPoolByAddress(ctx context.Context, poolAddress string) (*sqlcdb.IndexerPool, error)
	GetPoolByNftID(ctx context.Context, nftID int64) (*sqlcdb.IndexerPool, error)
	GetPoolByPoolID(ctx context.Context, poolID string) (*sqlcdb.IndexerPool, error)
	IngestReady(ctx context.Context, chain int32, stream, owner string, fence int64) error
	InsertAirdropClaim(ctx context.Context, p sqlcdb.InsertAirdropClaimParams) error
	InsertLaunchedChain(ctx context.Context, row store.LaunchedChain) error
	InsertChainRevenueEpoch(ctx context.Context, row store.ChainRevenueEpoch) error
	InsertChainRevenueClaim(ctx context.Context, row store.ChainRevenueClaim) error
	RetireLaunchedChain(ctx context.Context, chain, block int64) error
	InsertConfigUpdate(ctx context.Context, p sqlcdb.InsertConfigUpdateParams) error
	InsertFeeDistribution(ctx context.Context, p sqlcdb.InsertFeeDistributionParams) error
	InsertFeeEvent(ctx context.Context, p sqlcdb.InsertFeeEventParams) error
	InsertFeeStrategyChange(ctx context.Context, p sqlcdb.InsertFeeStrategyChangeParams) error
	InsertOpticalExecution(ctx context.Context, p sqlcdb.InsertOpticalExecutionParams) error
	InsertPool(ctx context.Context, p sqlcdb.InsertPoolParams) error
	InsertPoolStateSnapshot(ctx context.Context, p sqlcdb.InsertPoolStateSnapshotParams) error
	InsertSwap(ctx context.Context, p sqlcdb.InsertSwapParams) error
	InsertTokenForTokenSwap(ctx context.Context, p sqlcdb.InsertTokenForTokenSwapParams) error
	LifecycleEnabled() bool
	PoisonRetryDue(ctx context.Context, chain int32, stream, transaction string, index uint32) (bool, error)
	ReconcileCanonicalCommit(ctx context.Context, b store.CanonicalBatch) (bool, error)
	ReleaseLease(ctx context.Context, chain int32, stream, owner string, fence int64) error
	RenewLease(ctx context.Context, chain int32, stream, owner string, fence int64, ttl time.Duration) error
	RetainPoison(ctx context.Context, p store.PoisonRecord) error
	UpsertCursor(ctx context.Context, chainID int32, lastProcessedBlock int64) error
}

var _ ProcessorStore = (*store.Store)(nil)

type Deps struct {
	AfterCommit                 func(context.Context, store.CanonicalBatch, []*receipt.QualifiedReceipt)
	Quarantine                  *QuarantinePolicy
	HistoricalReplay            *ReplayRunner
	HistoricalRequest           *store.ReplayRequest
	HistoricalRequests          []store.ReplayRequest
	QualifiedBatchSource        QualifiedBatchSource
	CanonicalStreamID           string
	CanonicalOwner              string
	AccountingPartitions        *delivery.PartitionStore
	Durable                     *publisher.DurableStager
	AccountingProjectionVersion string
	InventoryGeneration         string
	InventoryProjectionVersion  string
	// InventoryBaselineWaitBlocks bounds the inventory deferral (inventory.go);
	// zero selects the production InventoryBaselineWaitBlocks.
	InventoryBaselineWaitBlocks int64
	Source                      source.LogSource
	Head                        source.HeadSource
	Store                       ProcessorStore
	Publisher                   *publisher.Publisher
	Decoder                     *decode.Decoder
	NFT                         NFTResolver
	EventEmitterAddress         string
	// LegacyProjection also writes the typed read tables (indexer.pools,
	// swaps, pool_state_snapshots, fee_*, airdrop_claims, ...) from qualified
	// canonical batches, inside the same canonical transaction. Production
	// readers across core-api, stats, ranking, pnl, charts, metadata, social
	// and user resolve markets and trades through these tables.
	LegacyProjection bool
	// Reserves reads pool reserves pinned to a creation or swap block for the typed
	// pool_state_snapshots projection (required with LegacyProjection).
	Reserves     ReserveReader
	ChainID      int32
	StartBlock   int64
	BatchSize    int
	Concurrency  int
	PollInterval time.Duration
	// CanonicalReadTimeout bounds one qualified source read. Zero uses the
	// process default; the lease is renewed while the read is active.
	CanonicalReadTimeout time.Duration
	Logger               *slog.Logger
}

// Processor indexes launchpad events into Postgres + webhooks.
type Processor struct {
	readyFence       *atomic.Int64
	canonicalFence   int64
	canonicalRenewed time.Time
	leaseLost        <-chan struct{}
	stopHeartbeat    func()
	stopCompleteness func()
	pendingCanonical *store.CanonicalBatch
	pendingOmissions []receipt.OmittedTrade
	deps             Deps
	monitored        []string
	nftCache         map[string]*int64
	completeness     *completenessRuns

	standingHeightPasses *atomic.Uint64
}

// New builds a Processor.
func New(d Deps) *Processor {
	if d.Logger == nil {
		d.Logger = slog.Default()
	}
	if d.BatchSize <= 0 {
		d.BatchSize = 50
	}
	if d.PollInterval <= 0 {
		d.PollInterval = 100 * time.Millisecond
	}
	if d.CanonicalReadTimeout <= 0 {
		d.CanonicalReadTimeout = 120 * time.Second
	}
	return &Processor{
		readyFence:   new(atomic.Int64),
		deps:         d,
		monitored:    []string{strings.ToLower(d.EventEmitterAddress)},
		nftCache:     map[string]*int64{},
		completeness: newCompletenessRuns(),

		standingHeightPasses: new(atomic.Uint64),
	}
}

// Run starts the live block-processing loop, blocking until ctx is cancelled.
func (p *Processor) Run(ctx context.Context) (result error) {
	defer func() {
		p.stopLeaseWorker()
		if p.deps.QualifiedBatchSource != nil && p.canonicalFence != 0 {
			cleanup, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
			defer cancel()
			result = errors.Join(result, p.deps.Store.ReleaseLease(cleanup, p.deps.ChainID, p.deps.CanonicalStreamID, p.deps.CanonicalOwner, p.canonicalFence))
			p.canonicalFence = 0
			p.readyFence.Store(0)
		}
	}()
	last := p.deps.StartBlock
	if p.deps.QualifiedBatchSource != nil {
		if p.deps.CanonicalStreamID == "" {
			return fmt.Errorf("processor: canonical stream required")
		}
		checkpoint, err := p.deps.Store.GetCanonicalWatermark(ctx, p.deps.ChainID, p.deps.CanonicalStreamID)
		if err != nil {
			return fmt.Errorf("processor: canonical watermark: %w", err)
		}
		last = checkpoint
	} else {
		cursor, err := p.deps.Store.GetCursor(ctx, p.deps.ChainID)
		if err != nil {
			return fmt.Errorf("processor: load cursor: %w", err)
		}
		if cursor != nil {
			last = *cursor
		}
	}
	logSource := "qualified-rpc"
	if p.deps.QualifiedBatchSource == nil {
		logSource = p.deps.Source.Name()
	}
	p.deps.Logger.Info("starting block processor", slog.Int64("lastProcessed", last), slog.String("logSource", logSource), slog.String("headSource", p.deps.Head.Name()))

	size := p.deps.BatchSize
	budget := min(source.DefaultLiveDeadline, p.deps.CanonicalReadTimeout)
	previous := last
	passStarted := false
	progress := newCommitProgress()
	var times passTimes
	p.standingHeightPasses.Store(0)
	finishPass := func() {
		if passStarted {
			progress.record(p.deps.Logger, &times, size)
			p.recordStandingHeight(previous, last)
			previous = last
			passStarted = false
		}
	}
	defer finishPass()
	snapshotsStarted := false
	retriedHeight := int64(-1)
	qualificationRetryHeight := int64(-1)
	qualificationRetries := 0
	var dbRetries int
	for {
		finishPass()
		if err := ctx.Err(); err != nil {
			return err
		}
		passStarted = true
		times = passTimes{start: time.Now()}
		times.limitBefore = size
		if p.deps.QualifiedBatchSource != nil && p.canonicalFence == 0 {
			fence, err := p.deps.Store.AcquireLease(ctx, p.deps.ChainID, p.deps.CanonicalStreamID, p.deps.CanonicalOwner, canonicalLeaseTTL)
			times.lease += time.Since(times.start)
			if err != nil {
				if ctx.Err() != nil {
					return ctx.Err()
				}
				if !errors.Is(err, store.ErrFenced) && !store.IsLockTimeout(err) {
					p.deps.Logger.Error("canonical lease acquisition failed, retrying", slog.String("err", err.Error()))
				}
				progress.record(p.deps.Logger, &times, size)
				if !sleep(ctx, canonicalLeaseRetryInterval) {
					return ctx.Err()
				}
				continue
			}
			p.canonicalFence = fence
			p.readyFence.Store(fence)
			p.canonicalRenewed = time.Now()
			checkpoint, err := p.deps.Store.GetCanonicalWatermark(ctx, p.deps.ChainID, p.deps.CanonicalStreamID)
			if err != nil {
				p.clearCanonicalLease()
				return fmt.Errorf("processor: canonical watermark: %w", err)
			}
			last = checkpoint
			size = p.deps.BatchSize
			p.resetCompletenessRun()
			p.startCompletenessWarmup(ctx)
		}
		if p.deps.QualifiedBatchSource != nil && p.leaseLost == nil {
			p.startHeartbeat(ctx, progress)
		}
		select {
		case <-p.leaseLost:
			p.deps.Logger.Warn("canonical lease lost, entering standby")
			p.clearCanonicalLease()
			continue
		default:
		}
		if !snapshotsStarted && p.pendingCanonical == nil && p.deps.QualifiedBatchSource != nil && p.deps.LegacyProjection {
			if err := p.backfillCreationSnapshots(ctx); err != nil {
				if errors.Is(err, store.ErrFenced) {
					p.clearCanonicalLease()
					continue
				}
				return err
			}
			snapshotsStarted = true
		}
		// Resolve the original immutable batch before observing a head that can
		// advance the live source's durable-height fence or choosing a new range.
		if p.pendingCanonical != nil {
			batch := p.pendingCanonical
			committed, err := p.reconcilePendingCanonical(ctx)
			if err != nil {
				p.deps.Logger.Error("canonical commit reconciliation failed, retrying", slog.String("err", err.Error()))
				progress.record(p.deps.Logger, &times, size)
				if !sleep(ctx, p.deps.PollInterval) {
					return ctx.Err()
				}
				continue
			}
			if committed {
				last = batch.Blocks[len(batch.Blocks)-1].Height
				dbRetries = 0
				// An ambiguous commit gives no timing evidence for growth.
			} else {
				// A definitive rollback can retry a smaller range. An unknown
				// outcome must retain the original range until reconciled.
				size = max(1, size/2)
			}
		}
		started := time.Now()
		headCtx := source.WithHeadWriteTiming(ctx, func(duration time.Duration) { times.headWrite = duration })
		head, err := p.deps.Head.Head(headCtx)
		times.head = time.Since(started)
		if err != nil {
			p.deps.Logger.Error("get head failed, retrying", slog.String("err", err.Error()))
			progress.record(p.deps.Logger, &times, size)
			if !sleep(ctx, p.deps.PollInterval) {
				return ctx.Err()
			}
			continue
		}
		from := last + 1
		if from > head {
			progress.record(p.deps.Logger, &times, size)
			// Poll start-to-start. A slow head read already spent this interval.
			if wait := p.deps.PollInterval - time.Since(started); wait > 0 && !sleep(ctx, wait) {
				return ctx.Err()
			}
			continue
		}
		if p.deps.QualifiedBatchSource != nil {
			liveLimit := source.LiveRangeLimit(budget, time.Since(started))
			// Let a genuinely large backlog use the measured backlog capacity.
			// A near node with only a small queue keeps the base range limit.
			if head-last <= int64(liveLimit) {
				size = min(size, liveLimit)
			}
		}
		sizeInt64, conversionErr := checked.Convert[int64](size)
		if conversionErr != nil {
			return conversionErr
		}
		to := from + sizeInt64 - 1
		if to > head {
			to = head
		}
		attempted := int(to - from + 1) // bounded by size
		times.from, times.blocks, times.waiting = from, to-from+1, head-last
		times.limitBefore = size
		batchCtx := times.context(ctx)
		batchStart := time.Now()
		if err := p.ProcessBatch(batchCtx, from, to); err != nil {
			p.deps.Logger.Error("block processing error, retrying", slog.Int64("height", from), slog.Int64("from", from), slog.Int64("to", to), slog.String("err", err.Error()))
			progress.failedBatch()
			// Shrink the attempted prefix, even when head clipped the window.
			// An ambiguous commit must be reconciled at its original size.
			const defaultDelay = 5 * time.Second
			delay := defaultDelay
			if errors.Is(err, store.ErrFenced) {
				p.clearCanonicalLease()
				delay = canonicalLeaseRetryInterval
			} else if p.pendingCanonical == nil {
				var se *source.SourceError
				timeout := errors.Is(err, context.DeadlineExceeded) || errors.As(err, &se) && se.Kind == source.TimeoutError
				refused := errors.Is(err, receipt.ErrQualification) || se != nil && (se.Kind == source.RangeLimitError || se.Kind == source.OversizeError)
				transient := receipt.IsTransientQualification(err)
				if transient {
					// A node can briefly expose the head before its state arrives.
					// Retry a few times at the same range, then use the normal delay.
					if qualificationRetryHeight != from {
						qualificationRetryHeight, qualificationRetries = from, 0
					}
					if qualificationRetries < 3 {
						qualificationRetries++
						progress.record(p.deps.Logger, &times, size)
						if !sleep(ctx, p.deps.PollInterval) {
							return ctx.Err()
						}
						continue
					}
					qualificationRetryHeight, qualificationRetries = -1, 0
				} else {
					size = max(1, attempted/2)
				}
				// Give a transient single-height refusal one immediate retry.
				// A persistent refusal still observes the normal backoff.
				if !transient && (timeout || refused) && (attempted > 1 || retriedHeight != from) {
					if attempted == 1 {
						retriedHeight = from
					}
					continue
				}
				if timeout || refused {
					// At one height there is nothing left to split. Avoid a
					// tight loop on persistent validation failures.
					delay = p.deps.PollInterval
				}
			}
			// A failed canonical transaction also sets pendingCanonical.
			// Shorten the wait before reconciliation, never bypass it.
			if delay == defaultDelay && batchDatabaseTimeout(err) {
				switch dbRetries {
				case 0:
					delay = 250 * time.Millisecond
					dbRetries++
				case 1:
					delay = time.Second
					dbRetries++
				}
			}
			progress.record(p.deps.Logger, &times, size)
			if !sleep(ctx, delay) {
				return ctx.Err()
			}
			continue
		}
		if p.deps.QualifiedBatchSource != nil {
			size = nextLiveSizeWithWaiting(size, attempted, p.deps.BatchSize, time.Since(batchStart), budget, head-last)
		} else {
			size = min(p.deps.BatchSize, size*2)
		}
		last = to
		qualificationRetryHeight, qualificationRetries = -1, 0
		dbRetries = 0
		lastPassMs := time.Since(started).Milliseconds()
		progress.record(p.deps.Logger, &times, size)
		progress.committed(p.deps.Logger.With("lastPassMs", lastPassMs, "lastPassBlocks", to-from+1), from, to)
	}
}

// SQLSTATE 57014 also covers user cancellation and 55P03 covers NOWAIT.
func batchDatabaseTimeout(err error) bool {
	var pg *pgconn.PgError
	return errors.As(err, &pg) && (pg.Code == "57014" && pg.Message == "canceling statement due to statement timeout" ||
		pg.Code == "55P03" && pg.Message == "canceling statement due to lock timeout")
}

// A clipped pass can only demonstrate capacity for the heights it read.
// Include commit time as a conservative allowance for local contention.
func nextLiveSize(size, attempted, limit int, elapsed, budget time.Duration) int {
	return nextLiveSizeWithWaiting(size, attempted, limit, elapsed, budget, 0)
}

// backlogRange is the range a slow but successful pass is not cut below while more blocks wait.
const backlogRange = 16

// nextLiveSizeWithWaiting favors draining an observed backlog. A slow remote
// node often has a fixed per-pass round-trip cost, so a one-block pass can be
// expanded while a genuinely expensive multi-block pass still shrinks.
func nextLiveSizeWithWaiting(size, attempted, limit int, elapsed, budget time.Duration, waiting int64) int {
	if elapsed >= budget*3/4 {
		if waiting > int64(attempted) && attempted > 0 {
			// The pass was slow but it succeeded. Below backlogRange the time is mostly
			// round trips, so a smaller range would only fall further behind.
			return min(limit, max(attempted/2, min(attempted*4, backlogRange)))
		}
		return max(1, attempted/2)
	}
	if waiting > int64(attempted) && attempted > 0 {
		// Fixed per-pass latency is amortized gradually. Never jump by more
		// than four times the range that just ran.
		return min(limit, max(size+1, size*4))
	}
	if elapsed <= budget/3 {
		return min(limit, max(size, attempted*2))
	}
	return size
}

// ProcessBatch fetches, decodes, persists, and fans out the events for the
// inclusive [from,to] block range, then advances the cursor. Exported so tests
// drive one batch directly against real Postgres + a real RPC/SQL source.
func (p *Processor) ProcessBatch(ctx context.Context, from, to int64) error {
	if p.deps.QualifiedBatchSource != nil {
		if from < 0 || to < from {
			return fmt.Errorf("invalid canonical source range")
		}
		if p.deps.CanonicalStreamID == "" || p.deps.CanonicalOwner == "" {
			return fmt.Errorf("canonical stream and process owner required")
		}
		if p.pendingCanonical != nil {
			pending := p.pendingCanonical
			committed, err := p.reconcilePendingCanonical(ctx)
			if err != nil {
				return err
			}
			if committed {
				if pending.PreviousHeight == from-1 && pending.Blocks[len(pending.Blocks)-1].Height == to {
					return nil
				}
				return store.ErrWatermark
			}
		}
		times := passFrom(ctx)
		leaseStart := time.Now()
		if p.canonicalFence == 0 {
			fence, err := p.deps.Store.AcquireLease(ctx, p.deps.ChainID, p.deps.CanonicalStreamID, p.deps.CanonicalOwner, 30*time.Second)
			if err != nil {
				return err
			}
			p.canonicalFence = fence
			p.readyFence.Store(fence)
			p.canonicalRenewed = time.Now()
			p.resetCompletenessRun()
			p.startCompletenessWarmup(ctx)
		} else if err := p.renewStandalone(ctx); err != nil {
			return err
		}
		if times != nil {
			times.lease += time.Since(leaseStart)
		}
		checkpoint, err := p.deps.Store.GetCanonicalWatermark(ctx, p.deps.ChainID, p.deps.CanonicalStreamID)
		if err != nil {
			return err
		}
		if checkpoint != from-1 && checkpoint < to {
			return store.ErrWatermark
		}
		fromUint64, conversionErr := checked.Convert[uint64](from)
		if conversionErr != nil {
			return conversionErr
		}
		toUint64, conversionErr := checked.Convert[uint64](to)
		if conversionErr != nil {
			return conversionErr
		}
		readStart := time.Now()
		batch, receipts, err := p.fetchQualifiedWithLease(ctx, fromUint64, toUint64)
		if times != nil {
			// Pins overlap the block fetch. Only charge the exposed wait.
			times.receipts += time.Since(readStart) - times.reads.Snapshot().Blocks
		}
		if err != nil {
			if errors.Is(err, store.ErrFenced) {
				return err
			}
			if p.deps.Quarantine != nil && p.deps.Source != nil {
				original, fetchErr := p.deps.Source.FetchLogs(ctx, source.FetchOptions{MonitoredAddresses: p.monitored, FromBlock: from, ToBlock: to, Concurrency: p.deps.Concurrency})
				if fetchErr != nil {
					return fmt.Errorf("qualified source failed: %w; original input fetch: %v", err, fetchErr)
				}
				if retainErr := p.RetainSourcePoison(ctx, original); retainErr != nil {
					return retainErr
				}
			}
			return err
		}
		if batch.ChainID != p.deps.ChainID || len(batch.Blocks) == 0 || batch.Blocks[0].Height != from || batch.Blocks[len(batch.Blocks)-1].Height != to {
			return fmt.Errorf("qualified source range mismatch")
		}
		leaseStart = time.Now()
		if err = p.renewStandalone(ctx); err != nil {
			return err
		}
		if times != nil {
			times.lease += time.Since(leaseStart)
		}
		batch.StreamID = p.deps.CanonicalStreamID
		batch.Owner = p.deps.CanonicalOwner
		batch.Fence = p.canonicalFence
		batch.PreviousHeight = from - 1
		if batch.BatchID == "" {
			batch.BatchID = fmt.Sprintf("%d-%d-%s", from, to, strings.TrimPrefix(batch.Blocks[len(batch.Blocks)-1].Hash, "0x"))
		}
		if checkpoint >= to {
			if err = receipt.ValidateBindings(ctx, batch, receipts); err != nil {
				return err
			}
			committed, err := p.deps.Store.ReconcileCanonicalCommit(ctx, batch)
			if err != nil {
				return err
			}
			if !committed {
				return store.ErrWatermark
			}
			return nil
		}
		if err = p.ProcessQualifiedCanonicalBatch(ctx, batch, receipts); err != nil {
			if errors.Is(err, store.ErrFenced) {
				p.clearCanonicalLease()
			} else {
				p.pendingCanonical = &batch
				p.pendingOmissions = omittedTrades(receipts)
			}
			return err
		}
		p.recordOmissions(omittedTrades(receipts))
		if p.deps.AfterCommit != nil {
			p.deps.AfterCommit(ctx, batch, receipts)
		}
		return nil
	}
	events, err := p.collect(ctx, from, to)
	if err != nil {
		return err
	}
	if err := p.deps.Store.UpsertCursor(ctx, p.deps.ChainID, to); err != nil {
		return fmt.Errorf("upsert cursor: %w", err)
	}
	// Fan out AFTER the DB commit + cursor advance (i9 ordering).
	if p.deps.Publisher != nil {
		p.deps.Publisher.PublishBatch(ctx, events)
	}
	return nil
}

const (
	canonicalLeaseTTL           = 30 * time.Second
	canonicalLeaseRenewInterval = 10 * time.Second
	canonicalLeaseRetryInterval = time.Second
)

// fetchQualifiedWithLease keeps the canonical lease alive for the complete
// qualified read. A rejected heartbeat cancels the read before any durable
// write is attempted and returns the fence error to the caller.
func (p *Processor) fetchQualifiedWithLease(ctx context.Context, from, to uint64) (store.CanonicalBatch, []*receipt.QualifiedReceipt, error) {
	readCtx, cancel := context.WithTimeout(ctx, p.deps.CanonicalReadTimeout)
	defer cancel()
	type result struct {
		batch    store.CanonicalBatch
		receipts []*receipt.QualifiedReceipt
		err      error
	}
	readDone := make(chan result, 1)
	go func() {
		batch, receipts, err := p.deps.QualifiedBatchSource.FetchQualifiedBatch(readCtx, from, to)
		readDone <- result{batch: batch, receipts: receipts, err: err}
	}()
	ticker := time.NewTicker(canonicalLeaseRenewInterval)
	defer ticker.Stop()
	for {
		select {
		case done := <-readDone:
			return done.batch, done.receipts, done.err
		case <-p.leaseLost:
			cancel()
			<-readDone
			p.clearCanonicalLease()
			return store.CanonicalBatch{}, nil, store.ErrFenced
		case <-ticker.C:
			if err := p.renewStandalone(ctx); err != nil {
				cancel()
				<-readDone
				return store.CanonicalBatch{}, nil, err
			}
		case <-ctx.Done():
			cancel()
			<-readDone
			return store.CanonicalBatch{}, nil, ctx.Err()
		}
	}
}

var omittedTradeCount atomic.Uint64

func omittedTrades(receipts []*receipt.QualifiedReceipt) []receipt.OmittedTrade {
	var trades []receipt.OmittedTrade
	for _, q := range receipts {
		trades = append(trades, q.OmittedTrades()...)
	}
	return trades
}

// Report only confirmed commits. A retry or historical verification must not
// count the same swap again.
func (p *Processor) recordOmissions(trades []receipt.OmittedTrade) {
	for _, trade := range trades {
		p.deps.Logger.Info("old pool trade omitted", "height", trade.Height, "transaction", trade.Transaction.Hex(), "pool", strings.ToLower(trade.Pool.Hex()), "log_index", trade.LogIndex, "omitted_total", omittedTradeCount.Add(1))
	}
}

// reconcilePendingCanonical retains the candidate on an unavailable database;
// only a definitive reconciliation result permits another source range.
func (p *Processor) reconcilePendingCanonical(ctx context.Context) (bool, error) {
	committed, err := p.deps.Store.ReconcileCanonicalCommit(ctx, *p.pendingCanonical)
	if err != nil {
		return false, err
	}
	if committed {
		p.recordOmissions(p.pendingOmissions)
	}
	p.pendingOmissions = nil
	if committed && p.deps.AfterCommit != nil {
		p.deps.AfterCommit(ctx, *p.pendingCanonical, nil)
	}
	p.pendingCanonical = nil
	return committed, nil
}

// collect fetches the range, decodes + persists every matched event, and
// returns the webhook envelopes (no cursor advance, no fan-out). Shared by the
// live ProcessBatch and the backfill processor (which discards the envelopes).
func (p *Processor) collect(ctx context.Context, from, to int64) ([]publisher.WebhookEvent, error) {
	res, err := p.deps.Source.FetchLogs(ctx, source.FetchOptions{
		MonitoredAddresses: p.monitored,
		FromBlock:          from,
		ToBlock:            to,
		Concurrency:        p.deps.Concurrency,
	})
	if err != nil {
		return nil, fmt.Errorf("fetch logs [%d..%d]: %w", from, to, err)
	}

	if p.deps.Quarantine != nil {
		if err = p.RetainSourcePoison(ctx, res); err != nil {
			return nil, err
		}
	}
	var events []publisher.WebhookEvent
	for i := range res.Logs {
		ev, derr := p.deps.Decoder.Decode(res.Logs[i])
		if derr != nil {
			p.deps.Logger.Warn("decode log failed", slog.String("err", derr.Error()))
			continue
		}
		if ev == nil {
			continue
		}
		blockTs, ok := res.BlockTimestamps[ev.BlockNumber]
		if !ok || blockTs == 0 {
			p.deps.Logger.Warn("skipping event — no valid block timestamp",
				slog.Uint64("blockNumber", ev.BlockNumber), slog.String("txHash", ev.TxHash))
			continue
		}
		wev, herr := p.processEvent(ctx, ev, blockTs, res.TxFromMap)
		if herr != nil {
			return nil, fmt.Errorf("process %s @ %d: %w", ev.EventName, ev.BlockNumber, herr)
		}
		if wev != nil {
			events = append(events, *wev)
		}
	}
	return events, nil
}

// processEvent persists one decoded event to its typed table and returns the
// webhook envelope to fan out (nil for events with no downstream contract).
func (p *Processor) processEvent(ctx context.Context, ev *decode.Event, blockTs int64, txFrom map[string]string) (*publisher.WebhookEvent, error) {
	blockNumber, conversionErr := checked.Convert[int64](ev.BlockNumber)
	if conversionErr != nil {
		return nil, conversionErr
	}
	logIndex, conversionErr := checked.Convert[int32](ev.LogIndex)
	if conversionErr != nil {
		return nil, conversionErr
	}
	id := fmt.Sprintf("%s-%d", ev.TxHash, ev.LogIndex)
	traceID := fmt.Sprintf("%s:%d", ev.TxHash, ev.LogIndex)

	// serializedArgs is the webhook arg map (decode already humanized bigints
	// to strings). Enrichments below mutate this copy, not the decoder output.
	args := cloneArgs(ev.Args)

	webhookLogIndex, conversionErr := checked.Convert[int](ev.LogIndex)
	if conversionErr != nil {
		return nil, conversionErr
	}
	wev := func() *publisher.WebhookEvent {
		return &publisher.WebhookEvent{
			EventName:      ev.EventName,
			BlockNumber:    blockNumber,
			BlockTimestamp: blockTs,
			TxHash:         ev.TxHash,
			LogIndex:       webhookLogIndex,
			Args:           args,
			TraceID:        traceID,
		}
	}

	switch ev.EventName {
	case "ChainLaunched":
		chain, err := chainLaunchNumber(args)
		if err != nil {
			return nil, err
		}
		err = p.deps.Store.InsertLaunchedChain(ctx, store.LaunchedChain{Chain: chain, ChainID: asString(args["chainId"]), Pool: asString(args["pool"]), Token: asString(args["token"]), FeeRight: asString(args["nftId"]), Creator: asString(args["creator"]), BlockNumber: blockNumber, TxHash: ev.TxHash})
		if err != nil {
			return nil, err
		}
		return wev(), nil
	case "ChainRevenueEpochOpened":
		chain, err := chainLaunchNumber(args)
		if err != nil {
			return nil, err
		}
		err = p.deps.Store.InsertChainRevenueEpoch(ctx, store.ChainRevenueEpoch{Chain: chain, Epoch: asString(args["epoch"]), Amount: asString(args["epochAmount"]), SnapshotBlock: asString(args["snapshotBlock"]), EligibleSupply: asString(args["eligibleSupply"]), OpenedBlock: blockNumber})
		if err != nil {
			return nil, err
		}
		return wev(), nil
	case "ChainRevenueClaimed":
		chain, err := chainLaunchNumber(args)
		if err != nil {
			return nil, err
		}
		err = p.deps.Store.InsertChainRevenueClaim(ctx, store.ChainRevenueClaim{Chain: chain, Epoch: asString(args["epoch"]), Holder: asString(args["holder"]), Amount: asString(args["amount"]), BlockNumber: blockNumber, TxHash: ev.TxHash})
		if err != nil {
			return nil, err
		}
		return wev(), nil
	case "LaunchedChainRetired":
		chain, err := chainLaunchNumber(args)
		if err != nil {
			return nil, err
		}
		if err := p.deps.Store.RetireLaunchedChain(ctx, chain, blockNumber); err != nil {
			return nil, err
		}
		return wev(), nil
	case valueMarketCreated:
		if err := p.handleMarketCreated(ctx, args, ev.TxHash, blockNumber, blockTs); err != nil {
			return nil, err
		}
		return wev(), nil

	case valueSwap:
		eventSender := asString(args["sender"])
		actualUser := eventSender
		poolAddr, err := p.handleSwap(ctx, args, id, eventSender, actualUser, blockNumber, blockTs, logIndex)
		if err != nil {
			return nil, err
		}
		args["poolAddress"] = poolAddr
		args["actors"] = unknownLegacyActors(eventSender)
		args["blockTimestamp"] = blockTs
		return wev(), nil

	case "PoolStateUpdated":
		poolID := asString(args["poolId"])
		if err := p.handlePoolStateUpdated(ctx, args, poolID, ev.TxHash, blockNumber, blockTs, logIndex); err != nil {
			return nil, err
		}
		poolAddr := ""
		if pool, err := p.deps.Store.GetPoolByPoolID(ctx, poolID); err != nil {
			return nil, err
		} else if pool != nil {
			poolAddr = pool.PoolAddress
		}
		args["poolAddress"] = poolAddr
		return wev(), nil

	case "FeeRecorded":
		if err := p.handleFeeRecorded(ctx, args, id, blockNumber, blockTs, logIndex); err != nil {
			return nil, err
		}
		return wev(), nil

	case "FeeDistributed":
		if err := p.handleFeeDistributed(ctx, args, id, blockNumber, blockTs, logIndex); err != nil {
			return nil, err
		}
		return wev(), nil

	case "FeeStrategyChanged":
		if err := p.handleFeeStrategyChanged(ctx, args, id, blockNumber, blockTs, logIndex); err != nil {
			return nil, err
		}
		return wev(), nil

	case "AirdropClaimed":
		if err := p.handleAirdropClaimed(ctx, args, ev.EventName, id, blockNumber, blockTs, logIndex); err != nil {
			return nil, err
		}
		return nil, nil

	case "FeeFlow":
		if asString(args["kind"]) != feeFlowKindAirdropClaimed {
			return nil, nil
		}
		if err := p.handleAirdropClaimed(ctx, args, ev.EventName, id, blockNumber, blockTs, logIndex); err != nil {
			return nil, err
		}
		return nil, nil

	case "OpticalExecuted":
		if err := p.handleOpticalExecuted(ctx, args, id, blockNumber, blockTs, logIndex); err != nil {
			return nil, err
		}
		return wev(), nil

	case "TokenForTokenSwap":
		actualUser := asString(args["sender"])
		if err := p.handleTokenForTokenSwap(ctx, args, id, actualUser, blockNumber, blockTs, logIndex); err != nil {
			return nil, err
		}
		args["actors"] = unknownLegacyActors(actualUser)
		args["blockTimestamp"] = blockTs
		return wev(), nil

	case "ConfigUpdated":
		if err := p.handleConfigUpdated(ctx, args, id, blockNumber, blockTs, logIndex); err != nil {
			return nil, err
		}
		return wev(), nil

	default:
		return nil, nil
	}
}

func (p *Processor) handleMarketCreated(ctx context.Context, args map[string]any, txHash string, blockNumber, blockTs int64) error {
	pool := asString(args["pool"])
	nftID := p.resolveNftID(ctx, pool)
	return p.deps.Store.InsertPool(ctx, sqlcdb.InsertPoolParams{
		PoolAddress:  pool,
		TokenAddress: asString(args["token"]),
		Creator:      asString(args["creator"]),
		Optical:      asString(args["optical"]),
		PoolID:       asString(args["poolId"]),
		NftID:        nftID,
		CreatedAt:    blockTs,
		CreatedBlock: blockNumber,
		TxHash:       txHash,
	})
}

func (p *Processor) handleSwap(ctx context.Context, args map[string]any, id, eventSender, actualUser string, blockNumber, blockTs int64, logIndex int32) (string, error) {
	poolID := asString(args["poolId"])
	poolAddr := ""
	if pool, err := p.deps.Store.GetPoolByPoolID(ctx, poolID); err != nil {
		return "", err
	} else if pool != nil {
		poolAddr = pool.PoolAddress
	}
	router := eventSender
	return poolAddr, p.deps.Store.InsertSwap(ctx, sqlcdb.InsertSwapParams{
		ID:             id,
		PoolID:         poolID,
		PoolAddress:    poolAddr,
		Sender:         actualUser,
		Router:         &router,
		IsBuy:          asBool(args["isBuy"]),
		AmountIn:       asString(args["amountIn"]),
		AmountOut:      asString(args["amountOut"]),
		Fee:            asString(args["fee"]),
		Price:          asString(args["price"]),
		BlockNumber:    blockNumber,
		BlockTimestamp: blockTs,
		TxHash:         strings.SplitN(id, "-", 2)[0],
		LogIndex:       logIndex,
	})
}

func (p *Processor) handlePoolStateUpdated(ctx context.Context, args map[string]any, poolID, txHash string, blockNumber, blockTs int64, logIndex int32) error {
	return p.deps.Store.InsertPoolStateSnapshot(ctx, sqlcdb.InsertPoolStateSnapshotParams{
		ID:             fmt.Sprintf("%s-%d-%d", poolID, blockNumber, logIndex),
		PoolID:         poolID,
		VirtualReserve: asString(args["virtualReserve"]),
		RealReserve:    asString(args["realReserve"]),
		TokenReserve:   asString(args["tokenReserve"]),
		Price:          asString(args["price"]),
		BlockNumber:    blockNumber,
		BlockTimestamp: blockTs,
		TxHash:         txHash,
		LogIndex:       logIndex,
	})
}

func (p *Processor) handleFeeRecorded(ctx context.Context, args map[string]any, id string, blockNumber, blockTs int64, logIndex int32) error {
	return p.deps.Store.InsertFeeEvent(ctx, sqlcdb.InsertFeeEventParams{
		ID:             id,
		PoolID:         asString(args["poolId"]),
		FeeAmount:      asString(args["feeAmount"]),
		ProtocolCut:    asString(args["protocolCut"]),
		PoolCut:        asString(args["poolCut"]),
		BlockNumber:    blockNumber,
		BlockTimestamp: blockTs,
		TxHash:         txHashFromID(id),
		LogIndex:       logIndex,
	})
}

func (p *Processor) handleFeeDistributed(ctx context.Context, args map[string]any, id string, blockNumber, blockTs int64, logIndex int32) error {
	nftID, err := asInt64(args["nftId"])
	if err != nil {
		return fmt.Errorf("nftId: %w", err)
	}
	strategy, err := asInt64(args["strategy"])
	if err != nil {
		return fmt.Errorf("strategy: %w", err)
	}
	strategyInt32, conversionErr := checked.Convert[int32](strategy)
	if conversionErr != nil {
		return conversionErr
	}
	return p.deps.Store.InsertFeeDistribution(ctx, sqlcdb.InsertFeeDistributionParams{
		ID:             id,
		PoolID:         asString(args["poolId"]),
		NftID:          nftID,
		Strategy:       strategyInt32,
		Amount:         asString(args["amount"]),
		Recipient:      asString(args["recipient"]),
		BlockNumber:    blockNumber,
		BlockTimestamp: blockTs,
		TxHash:         txHashFromID(id),
		LogIndex:       logIndex,
	})
}

func (p *Processor) handleFeeStrategyChanged(ctx context.Context, args map[string]any, id string, blockNumber, blockTs int64, logIndex int32) error {
	nftID, err := asInt64(args["nftId"])
	if err != nil {
		return fmt.Errorf("nftId: %w", err)
	}
	oldStrat, err := asInt64(args["oldStrategy"])
	if err != nil {
		return fmt.Errorf("oldStrategy: %w", err)
	}
	newStrat, err := asInt64(args["newStrategy"])
	if err != nil {
		return fmt.Errorf("newStrategy: %w", err)
	}
	oldStratInt32, conversionErr := checked.Convert[int32](oldStrat)
	if conversionErr != nil {
		return conversionErr
	}
	newStratInt32, conversionErr := checked.Convert[int32](newStrat)
	if conversionErr != nil {
		return conversionErr
	}
	return p.deps.Store.InsertFeeStrategyChange(ctx, sqlcdb.InsertFeeStrategyChangeParams{
		ID:             id,
		PoolID:         asString(args["poolId"]),
		NftID:          nftID,
		OldStrategy:    oldStratInt32,
		NewStrategy:    newStratInt32,
		BlockNumber:    blockNumber,
		BlockTimestamp: blockTs,
		TxHash:         txHashFromID(id),
		LogIndex:       logIndex,
	})
}

// feeFlowKindAirdropClaimed is the IEventEmitter.FeeFlow kind code mirroring a
// FeeAccumulator AirdropClaimed settlement (0=Recorded 1=Claimed 2=Burned
// 3=AirdropTriggered 4=AirdropClaimed 5=LpRewardsSent ...).
const feeFlowKindAirdropClaimed = "4"

// handleAirdropClaimed persists one holder airdrop claim. Three emitted shapes
// reach it: FeeAccumulator AirdropClaimed(pool, holder, amount, epoch), the
// EventEmitter FeeFlow(kind=4, pool, party, amount, ..., epoch) mirror, and
// FeesRouter AirdropClaimed(nftId, holder, amount). The pool identity is
// resolved from the registered pools table by address or by NFT id; a claim
// that cannot be attributed is still recorded (holder, amount, evidence) with a
// null pool so no settlement evidence is dropped and nothing is invented.
func (p *Processor) handleAirdropClaimed(ctx context.Context, args map[string]any, eventName, id string, blockNumber, blockTs int64, logIndex int32) error {
	holder := asString(args["holder"])
	if holder == "" {
		holder = asString(args["party"])
	}
	if holder == "" {
		return fmt.Errorf("airdrop claim without holder")
	}
	amount := asString(args["amount"])
	if amount == "" {
		return fmt.Errorf("airdrop claim without amount")
	}
	var pool *sqlcdb.IndexerPool
	var nftID *int64
	if address := asString(args["pool"]); address != "" {
		found, err := p.deps.Store.GetPoolByAddress(ctx, address)
		if err != nil {
			return err
		}
		pool = found
		if pool == nil {
			p.deps.Logger.Warn("airdrop claim for unregistered pool", slog.String("pool", address), slog.String("event", eventName))
		}
	} else if raw, present := args["nftId"]; present {
		n, err := asInt64(raw)
		if err != nil {
			return fmt.Errorf("nftId: %w", err)
		}
		nftID = &n
		found, err := p.deps.Store.GetPoolByNftID(ctx, n)
		if err != nil {
			return err
		}
		pool = found
		if pool == nil {
			p.deps.Logger.Warn("airdrop claim for unregistered nft", slog.Int64("nftId", n), slog.String("event", eventName))
		}
	} else {
		return fmt.Errorf("airdrop claim without pool or nftId")
	}
	params := sqlcdb.InsertAirdropClaimParams{
		ID:             id,
		NftID:          nftID,
		Holder:         holder,
		Amount:         amount,
		EventName:      eventName,
		BlockNumber:    blockNumber,
		BlockTimestamp: blockTs,
		TxHash:         txHashFromID(id),
		LogIndex:       logIndex,
	}
	if epoch := asString(args["epoch"]); epoch != "" {
		params.Epoch = &epoch
	}
	if pool != nil {
		poolID, poolAddress := pool.PoolID, pool.PoolAddress
		params.PoolID = &poolID
		params.PoolAddress = &poolAddress
		if params.NftID == nil {
			params.NftID = pool.NftID
		}
	} else if address := asString(args["pool"]); address != "" {
		params.PoolAddress = &address
	}
	return p.deps.Store.InsertAirdropClaim(ctx, params)
}

func (p *Processor) handleOpticalExecuted(ctx context.Context, args map[string]any, id string, blockNumber, blockTs int64, logIndex int32) error {
	return p.deps.Store.InsertOpticalExecution(ctx, sqlcdb.InsertOpticalExecutionParams{
		ID:             id,
		PoolID:         asString(args["poolId"]),
		Optical:        asString(args["optical"]),
		HookName:       asString(args["hookName"]),
		Data:           asString(args["data"]),
		BlockNumber:    blockNumber,
		BlockTimestamp: blockTs,
		TxHash:         txHashFromID(id),
		LogIndex:       logIndex,
	})
}

func (p *Processor) handleTokenForTokenSwap(ctx context.Context, args map[string]any, id, actualUser string, blockNumber, blockTs int64, logIndex int32) error {
	return p.deps.Store.InsertTokenForTokenSwap(ctx, sqlcdb.InsertTokenForTokenSwapParams{
		ID:               id,
		Sender:           actualUser,
		TokenIn:          asString(args["tokenIn"]),
		TokenOut:         asString(args["tokenOut"]),
		PoolIn:           asString(args["poolIn"]),
		PoolOut:          asString(args["poolOut"]),
		AmountIn:         asString(args["amountIn"]),
		IntermediateUsdl: asString(args["intermediateUsdl"]),
		AmountOut:        asString(args["amountOut"]),
		FeeIn:            asString(args["feeIn"]),
		FeeOut:           asString(args["feeOut"]),
		BlockNumber:      blockNumber,
		BlockTimestamp:   blockTs,
		TxHash:           txHashFromID(id),
		LogIndex:         logIndex,
	})
}

func (p *Processor) handleConfigUpdated(ctx context.Context, args map[string]any, id string, blockNumber, blockTs int64, logIndex int32) error {
	return p.deps.Store.InsertConfigUpdate(ctx, sqlcdb.InsertConfigUpdateParams{
		ID:             id,
		Key:            asString(args["key"]),
		OldValue:       asString(args["oldValue"]),
		NewValue:       asString(args["newValue"]),
		BlockNumber:    blockNumber,
		BlockTimestamp: blockTs,
		TxHash:         txHashFromID(id),
		LogIndex:       logIndex,
	})
}

// resolveNftID looks up (and caches) the pool's NFT id, returning nil on a
// missing resolver or any lookup error (fail-open parity with the TS handler).
func (p *Processor) resolveNftID(ctx context.Context, pool string) *int64 {
	key := strings.ToLower(pool)
	if v, ok := p.nftCache[key]; ok {
		return v
	}
	if p.deps.NFT == nil {
		p.nftCache[key] = nil
		return nil
	}
	bi, err := p.deps.NFT.NftIDByPool(ctx, common.HexToAddress(pool))
	if err != nil || bi == nil {
		p.deps.Logger.Warn("failed to read nftId for pool", slog.String("pool", pool))
		p.nftCache[key] = nil
		return nil
	}
	v := bi.Int64()
	p.nftCache[key] = &v
	return &v
}

func txHashFromID(id string) string { return strings.SplitN(id, "-", 2)[0] }

// ── arg coercion helpers ───────────────────────────────────────────

func cloneArgs(in map[string]any) map[string]any {
	out := make(map[string]any, len(in)+3)
	for k, v := range in {
		out[k] = v
	}
	return out
}

func asString(v any) string {
	switch x := v.(type) {
	case nil:
		return ""
	case string:
		return x
	default:
		return fmt.Sprint(x)
	}
}

func asBool(v any) bool {
	switch x := v.(type) {
	case bool:
		return x
	case *big.Int:
		return x.Sign() != 0
	default:
		return false
	}
}

func asInt64(v any) (int64, error) {
	switch x := v.(type) {
	case string:
		return strconv.ParseInt(x, 10, 64)
	case int64:
		return x, nil
	case int:
		return checked.Convert[int64](x)
	case uint8:
		return checked.Convert[int64](x)
	case uint16:
		return checked.Convert[int64](x)
	case uint32:
		return checked.Convert[int64](x)
	case uint64:
		return checked.Convert[int64](x)
	case *big.Int:
		return x.Int64(), nil
	default:
		return 0, fmt.Errorf("cannot coerce %T to int64", v)
	}
}

// sleep waits d or returns false if ctx is cancelled first.
func sleep(ctx context.Context, d time.Duration) bool {
	t := time.NewTimer(d)
	defer t.Stop()
	select {
	case <-ctx.Done():
		return false
	case <-t.C:
		return true
	}
}

func (p *Processor) clearCanonicalLease() {
	p.stopLeaseWorker()
	p.canonicalFence = 0
	p.readyFence.Store(0)
	p.canonicalRenewed = time.Time{}
	if p.completeness != nil {
		p.completeness.invalidate(p.deps.CanonicalStreamID)
	}
}

// LeaseState reports the ingestion role exposed by the readiness endpoint.
// A canonical processor without its fencing token is a standby and performs
// no projection writes until it acquires the lease.
func (p *Processor) LeaseState() string {
	if p == nil || p.deps.QualifiedBatchSource == nil || p.readyFence == nil {
		return "held"
	}
	if p.readyFence.Load() == 0 {
		return "standby"
	}
	return "held"
}

// StandingPassLimit and StandingLagLimit bound a stalled ingestion: an
// instance whose durable height has not advanced for StandingPassLimit
// consecutive passes while the observed head is more than StandingLagLimit
// blocks ahead is not ready. Lag alone never fails readiness, so an instance
// that is catching up passes the deployment health check.
const (
	StandingPassLimit = 10
	StandingLagLimit  = 4
)

// ErrIngestionStanding reports a lease holder whose durable height stands
// below the observed head.
var ErrIngestionStanding = errors.New("ingestion standing below the observed head")

// HeadProgress is implemented by a head source that keeps the last head it
// observed together with the durable height it observed it against.
type HeadProgress interface {
	ObservedProgress() (head, durable int64, observed bool)
}

// Progress is the ingestion progress reported by readiness and status.
type Progress struct {
	Observed             bool
	HeadHeight           int64
	DurableHeight        int64
	LagBlocks            int64
	StandingHeightPasses uint64
}

// Progress reports the last observed head, the durable height it was observed
// against and the consecutive passes without durable progress. Observed is
// false until the head source has observed a head.
func (p *Processor) Progress() Progress {
	if p == nil {
		return Progress{}
	}
	progress := Progress{}
	if p.standingHeightPasses != nil {
		progress.StandingHeightPasses = p.StandingHeightPasses()
	}
	observer, ok := p.deps.Head.(HeadProgress)
	if !ok {
		return progress
	}
	head, durable, observed := observer.ObservedProgress()
	if !observed {
		return progress
	}
	progress.Observed, progress.HeadHeight, progress.DurableHeight = true, head, durable
	if head > durable {
		progress.LagBlocks = head - durable
	}
	return progress
}

func (p *Processor) Ready(ctx context.Context) error {
	if p == nil || p.readyFence == nil || p.deps.Store == nil || p.deps.QualifiedBatchSource == nil {
		return errors.New("qualified ingestion unavailable")
	}
	if p.readyFence.Load() == 0 {
		return nil
	}
	if progress := p.Progress(); progress.Observed && progress.StandingHeightPasses >= StandingPassLimit && progress.LagBlocks > StandingLagLimit {
		return fmt.Errorf("%w: %d blocks behind after %d passes", ErrIngestionStanding, progress.LagBlocks, progress.StandingHeightPasses)
	}
	return p.deps.Store.IngestReady(ctx, p.deps.ChainID, p.deps.CanonicalStreamID, p.deps.CanonicalOwner, p.readyFence.Load())
}

func unknownLegacyActors(caller string) *decode.ActorContext {
	actors := &decode.ActorContext{AttributionConfidence: "unknown", AttributionMethod: valueUnavailable, EvidenceIdentity: []decode.RawIdentity{}, Revision: "actor-v1"}
	if common.IsHexAddress(caller) && common.HexToAddress(caller) != (common.Address{}) {
		normalized := strings.ToLower(common.HexToAddress(caller).Hex())
		actors.EventCaller = &normalized
	}
	return actors
}

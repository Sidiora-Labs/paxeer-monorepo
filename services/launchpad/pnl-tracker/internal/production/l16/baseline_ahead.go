package l16

import (
	"context"
	"errors"
	"os"
	"strconv"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/core/pnl-tracker/internal/consumerhealth"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/canonicalsource"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/delivery"
	"github.com/jackc/pgx/v5"
)

// BaselineAheadWindowBlocks bounds which canonical creations receive
// ahead-of-fill baselines: those within this many blocks of the indexer's
// complete watermark (about 50 hours at chain 125's ~0.18 s blocks). Open pnl
// inventory partitions are rebound to every new source epoch regardless.
const BaselineAheadWindowBlocks = 1_000_000

// BaselineAheadFillWindowBlocks mirrors core/indexer's inventory deferral
// bound, processor.InventoryBaselineWaitBlocks = 300
// (core/indexer/internal/processor/inventory.go): the indexer holds a
// same-owner fill's accounting.inventory.v1 facet while its height is in
// [from-300, to] of the committing batch, i.e. above watermark-300, and then
// records the pair market-only (requirement
// accounting.inventory.v1:<code>-timeout). Fills inside this window that have
// no inventory publication are the most urgent baseline candidates.
const BaselineAheadFillWindowBlocks = 300

// baselineAheadRefusalCap bounds the in-process memory of pairs whose
// creation facts permanently refuse a fresh baseline.
const baselineAheadRefusalCap = 4096

// Candidate priorities, most urgent first (baselineCandidate.priority).
const (
	baselinePriorityPendingFill = iota
	baselinePriorityOpenPartition
	baselinePriorityCreation
	baselinePriorityEnrollee
)

// BaselineAhead issues fresh zero creation baselines bound to the indexer's
// current source lease (owner, fence), so the indexer (core/indexer processor
// inventory.go planInventory / creation.go qualifiedInventoryEnrichment) can
// publish a wallet's accounting.inventory.v1 partition from sequence 1. The
// indexer only reads a baseline bound to the lease of the batch it commits.
// It holds a wallet's unpublished same-owner fills for up to
// BaselineAheadFillWindowBlocks canonical blocks waiting for that baseline
// (and an open partition's next fill likewise after a fence change); past the
// bound the pair is recorded market-only until recovery. Every tick therefore
// binds, in this order:
//
//   - wallets whose same-owner fill inside BaselineAheadFillWindowBlocks of
//     the watermark has no inventory publication yet (held by the indexer;
//     the earliest such fill first, as it times out first). They are exempt
//     from the "has not moved the token" filter: their fill moved it, and
//     Capture only refuses movement at the creation height;
//   - open pnl inventory partitions (rebound after each indexer fence change,
//     otherwise their next fill times out market-only and the partition
//     stalls),
//   - the creator of every canonical creation inside BaselineAheadWindowBlocks
//     that has not moved the token yet, and wallets already issued a baseline
//     for such a token (rebinding),
//   - actively enrolled live-portfolio wallets for such tokens they have not
//     moved yet.
//
// A tick handles at most one batch of pairs. Each Capture is the full
// BaselineAuthority proof (factory creation path, complete indexed movements
// cross-checked against RPC logs, code and zero balance at the creation block)
// inside the recovery epoch guard and the source lease fence; a pair already
// bound to the current lease is never captured again, and a refusal is
// remembered so it is not retried every tick. Capture runs on the primary node
// first and on the archive node when the primary cannot serve the
// creation-block state (pruned history).
type BaselineAhead struct {
	primary, archive *BaselineAuthority
	batch            int
	refused          map[string]struct{}
	order            []string
	freshness        canonicalsource.Config
	retries          map[string]baselineRetry
	loop             baselineRetry
	now              func() time.Time
}

func NewBaselineAhead(primary, archive *BaselineAuthority, batch int) (*BaselineAhead, error) {
	if primary == nil || archive == nil || primary == archive || batch <= 0 || batch > 256 {
		return nil, errors.New("baseline ahead: primary and archive authorities and a bounded batch required")
	}
	if primary.pool != archive.pool || primary.schema != archive.schema || primary.sourceStream != archive.sourceStream || primary.consumerID != archive.consumerID || primary.generation != archive.generation || primary.owner != archive.owner || primary.projectionVersion != archive.projectionVersion || primary.factory != archive.factory || primary.epochGuard == nil || archive.epochGuard == nil {
		return nil, errors.New("baseline ahead: authorities must share one bound identity")
	}
	freshness, err := canonicalsource.ConfigFromEnv(os.Getenv)
	if err != nil {
		return nil, err
	}
	return &BaselineAhead{primary: primary, archive: archive, batch: min(batch, MaxBaselinePairs), freshness: freshness, retries: make(map[string]baselineRetry), now: time.Now, refused: map[string]struct{}{}}, nil
}

// A pass never loops over a fence change's entire wallet/token product.
const MaxBaselinePairs = 2

type baselineRetry struct {
	delay time.Duration
	until time.Time
}

func (r baselineRetry) next(now time.Time) baselineRetry {
	delay := min(30*time.Second, max(500*time.Millisecond, r.delay*2))
	return baselineRetry{delay, now.Add(delay)}
}

// NextDelay lets the worker sleep instead of waking to poll a cooled pair.
func (b *BaselineAhead) NextDelay() time.Duration {
	return max(250*time.Millisecond, b.loop.until.Sub(b.now()))
}

func (b *BaselineAhead) checkSource(ctx context.Context) error {
	fresh, err := canonicalsource.Read(ctx, b.primary.pool, b.primary.sourceStream, b.freshness)
	if err != nil {
		return err
	}
	if fresh.State != canonicalsource.StateCurrent {
		return consumerhealth.SourceError(fresh)
	}
	return nil
}

type baselineCandidate struct {
	wallet, token string
	priority      int
}

// candidates lists the pairs that still lack a baseline bound to the current
// source lease, most urgent first. It returns no pairs while the indexer holds
// no live lease (nothing could be bound).
func (b *BaselineAhead) candidates(ctx context.Context) ([]baselineCandidate, error) {
	a := b.primary
	refused := make([]string, 0, len(b.order))
	refused = append(refused, b.order...)
	now := b.now()
	for key, r := range b.retries {
		if now.Before(r.until) {
			refused = append(refused, key)
		}
	}
	rows, err := a.pool.Query(ctx, baselineCandidatesQuery(a), a.sourceStream, a.consumerID, a.generation, int64(BaselineAheadWindowBlocks), refused, b.batch, int64(BaselineAheadFillWindowBlocks))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]baselineCandidate, 0, b.batch)
	for rows.Next() {
		var c baselineCandidate
		if err = rows.Scan(&c.wallet, &c.token, &c.priority); err != nil {
			return nil, err
		}
		out = append(out, c)
	}
	return out, rows.Err()
}

// baselineCandidatesQuery reads only the reviewed pnl_runtime grants: the
// indexer lease, watermark, canonical creation, raw log, accounting fill,
// accounting publication and token transfer views, and pnl's own tables.
// The two index ranges exclude rows that themselves prove the current
// binding. Keep the final anti-lookup for older rows, other candidate
// sources and noncanonical partitions. OFFSET 0 keeps the probes local
// to a token or partition even with a generic prepared plan.
// Pending fills are found through the raw log canonical-order index (height)
// joined to the fills' unique (chain_id, transaction_hash, log_index) key.
func baselineCandidatesQuery(a *BaselineAuthority) string {
	return `WITH lease AS (
 SELECT owner_instance,fence_token FROM indexer.indexer_ingest_leases_v1 WHERE chain_id=125 AND stream_id=$1 AND expires_at>clock_timestamp()
), head AS (
 SELECT LEAST(raw_complete_height,typed_complete_height) AS h FROM indexer.indexer_ingest_watermarks_v1 WHERE chain_id=125 AND stream_id=$1
), recent AS (
 SELECT c.token,c.creator,c.height FROM indexer.indexer_canonical_creations_v1 c,head WHERE c.height<=head.h AND c.height>head.h-$4
), pending AS MATERIALIZED (
 SELECT f.payload->'attribution'->>'payer' AS wallet,f.payload->'token'->>'address' AS token,min(r.height) AS height
  FROM head,indexer.indexer_raw_logs_v1 r JOIN indexer.indexer_accounting_fills_v1 f ON f.chain_id=r.chain_id AND f.transaction_hash=r.transaction_hash AND f.log_index=r.log_index
  WHERE r.chain_id=125 AND r.height>head.h-$7
   AND f.payload->'attribution'->>'payer'=f.payload->'attribution'->>'recipient'
   AND NOT EXISTS(SELECT 1 FROM indexer.indexer_accounting_publications_v1 p WHERE p.payload->>'facet'='inventory' AND p.payload->>'sourceFillId'=f.source_fill_id)
  GROUP BY 1,2
), recovery AS (
 SELECT o.wallet,f.payload->'token'->>'address' AS token,min((f.payload->'position'->>'height')::bigint) AS height
 FROM ` + a.table("inventory_l16_live_owners_v1") + ` o JOIN indexer.indexer_accounting_fills_v1 f
 ON f.payload->'attribution'->>'payer'=o.wallet AND f.payload->'attribution'->>'recipient'=o.wallet
 WHERE o.cancelled_at IS NULL AND o.expires_at>clock_timestamp() AND f.chain_id=125
 AND NOT EXISTS(SELECT 1 FROM indexer.indexer_accounting_publications_v1 p WHERE p.payload->>'facet'='inventory' AND p.payload->>'sourceFillId'=f.source_fill_id)
 GROUP BY 1,2
), candidates AS (
 SELECT p.wallet,p.token,` + strconv.Itoa(baselinePriorityPendingFill) + ` AS priority,p.height AS urgent,p.height,true AS exempt FROM pending p
 UNION ALL SELECT split_part(o.partition_key,':',2),split_part(o.partition_key,':',3),` + strconv.Itoa(baselinePriorityOpenPartition) + `,NULL::bigint,0::bigint,true
  FROM ` + a.table("delivery_partition_offsets") + ` o WHERE o.consumer_id=$2 AND o.projection_generation=$3 AND o.partition_kind='inventory' AND o.partition_key ~ '^125:0x[0-9a-f]{40}:0x[0-9a-f]{40}$'
 UNION ALL SELECT r.wallet,r.token,` + strconv.Itoa(baselinePriorityOpenPartition) + `,r.height,r.height,true FROM recovery r
 UNION ALL SELECT r.creator,r.token,` + strconv.Itoa(baselinePriorityCreation) + `,NULL::bigint,r.height,false FROM recent r
 UNION ALL SELECT DISTINCT b.wallet,r.token,` + strconv.Itoa(baselinePriorityCreation) + `,NULL::bigint,r.height,true
 FROM recent r CROSS JOIN lease l CROSS JOIN LATERAL (
  SELECT wallet FROM ` + a.table("inventory_l16_baselines") + `
  WHERE consumer_id=$2 AND projection_generation=$3 AND source_stream=$1 AND token=r.token
   AND (CASE WHEN partition='125:'||wallet||':'||token THEN source_epoch ELSE 0 END,source_owner)<(l.fence_token,l.owner_instance)
  UNION ALL
  SELECT wallet FROM ` + a.table("inventory_l16_baselines") + `
  WHERE consumer_id=$2 AND projection_generation=$3 AND source_stream=$1 AND token=r.token
   AND (CASE WHEN partition='125:'||wallet||':'||token THEN source_epoch ELSE 0 END,source_owner)>(l.fence_token,l.owner_instance)
  OFFSET 0
 ) b
 UNION ALL SELECT o.wallet,r.token,` + strconv.Itoa(baselinePriorityEnrollee) + `,NULL::bigint,r.height,false FROM ` + a.table("inventory_l16_live_owners_v1") + ` o CROSS JOIN recent r WHERE o.cancelled_at IS NULL AND o.expires_at>clock_timestamp()
)
SELECT c.wallet,c.token,min(c.priority) FROM candidates c,lease
WHERE c.wallet ~ '^0x[0-9a-f]{40}$' AND c.token ~ '^0x[0-9a-f]{40}$'
 AND NOT ('125:'||c.wallet||':'||c.token = ANY($5::text[]))
 AND NOT EXISTS(SELECT 1 FROM ` + a.table("inventory_l16_baselines") + ` x WHERE x.consumer_id=$2 AND x.projection_generation=$3 AND x.partition='125:'||c.wallet||':'||c.token AND x.source_stream=$1 AND x.source_owner=lease.owner_instance AND x.source_epoch=lease.fence_token OFFSET 0)
 AND (c.exempt OR NOT EXISTS(SELECT 1 FROM indexer.indexer_token_transfers_v1 t WHERE t.chain_id=125 AND t.token=c.token AND (t.from_address=c.wallet OR t.to_address=c.wallet)))
GROUP BY c.wallet,c.token
ORDER BY min(c.priority),min(c.urgent) NULLS LAST,max(c.height) DESC,c.wallet,c.token
LIMIT $6`
}

func (b *BaselineAhead) refuse(key string) {
	if _, ok := b.refused[key]; ok {
		return
	}
	if len(b.order) >= baselineAheadRefusalCap {
		delete(b.refused, b.order[0])
		b.order = b.order[1:]
	}
	b.refused[key] = struct{}{}
	b.order = append(b.order, key)
}

// RunOnce runs a single bounded pass. Excluding cooling pairs in SQL allows
// other pairs to advance even when the most urgent one cannot be served.
func (b *BaselineAhead) RunOnce(ctx context.Context) (issued int, result error) {
	if err := ctx.Err(); err != nil {
		return 0, err
	}
	if b.now().Before(b.loop.until) {
		return 0, nil
	}
	retry := false
	defer func() {
		if issued == 0 && (retry || result != nil) {
			b.loop = b.loop.next(b.now())
		} else {
			b.loop = baselineRetry{}
		}
	}()
	if err := b.checkSource(ctx); err != nil {
		return 0, err
	}
	pending, err := b.candidates(ctx)
	if err != nil {
		return 0, err
	}
	var failures []error
	for _, c := range pending {
		if err = b.checkSource(ctx); err != nil {
			return issued, err
		}
		key := "125:" + c.wallet + ":" + c.token
		_, err = b.primary.Capture(ctx, c.wallet, c.token)
		if err != nil && !errors.Is(err, ErrBaselineUnavailable) && !errors.Is(err, delivery.ErrLease) && !errors.Is(err, delivery.ErrGap) && !errors.Is(err, pgx.ErrNoRows) && ctx.Err() == nil {
			if e := b.checkSource(ctx); e != nil {
				return issued, e
			}
			_, err = b.archive.Capture(ctx, c.wallet, c.token)
		}
		prev := b.retries[key]
		delete(b.retries, key)
		switch {
		case err == nil:
			issued++
		case errors.Is(err, ErrBaselineUnavailable) || errors.Is(err, pgx.ErrNoRows):
			b.refuse(key)
		case errors.Is(err, delivery.ErrIntegrity):
			b.refuse(key)
			failures = append(failures, errors.New(key+": "+err.Error()))
		default:
			retry = true
			if len(b.retries) >= baselineAheadRefusalCap {
				for old := range b.retries {
					delete(b.retries, old)
					break
				}
			}
			b.retries[key] = prev.next(b.now())
			if !errors.Is(err, delivery.ErrLease) && !errors.Is(err, delivery.ErrGap) {
				failures = append(failures, errors.New(key+": "+err.Error()))
			}
		}
		if errors.Is(err, delivery.ErrLease) {
			break
		}
	}
	return issued, errors.Join(failures...)
}

// Drain yields to the indexer between batches, even on a full backlog.
func (b *BaselineAhead) Drain(ctx context.Context) error {
	_, err := b.RunOnce(ctx)
	return err
}

package projectionstats

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math/big"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/shared/accounting"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/delivery"
	interfaces "github.com/Sidiora-Technologies/KindleLaunch/shared/interfaces/v2"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

// Public market statistics (the market.stats.<pool> topic of the core-api
// stream projection). core-api serves GET /v2/pools/{pool}, GET
// /v2/pools/{pool}/stats, POST /v2/pools/stats:batch and /v2/snapshots from
// this topic and never computes statistics itself, so the stats worker is the
// only production producer.
//
// Every document is computed inside one REPEATABLE READ snapshot from committed
// canonical sources only:
//   - the canonical watermark (ReadService.coherentTx: complete typed height,
//     live ingest lease, no frozen pool, every indexer fill committed here);
//   - committed market fills (trade_facts joined with accounting_market_commits);
//   - the authorized EventEmitter's raw Swap / PoolStateUpdated logs (spot
//     price and syncReserves resets) from the indexer raw log table;
//   - canonical pool creations and Transfer-authoritative holdings.
//
// The document is anchored at the latest committed canonical market event
// (fill or pool creation) at or below the watermark: sourceUpperPosition is
// that event's chain position, the watermark carries its height and block hash,
// and the rolling 24h window advances with the minute-rounded observation clock.

const (
	publicStatsWindowSeconds = 86400
	publicStatsClockStep     = time.Minute
	publicStatsTopicPrefix   = "market.stats."
	publicStatsLockKey       = "stats:public-market-stats:v1"
	publicStatsMaxSyncEvents = 256
	publicStatsMaxReversals  = 1000
	publicStatsMaxRetries    = 3
	publicStatsPoolRetries   = 4
)

// EventEmitter topic0 values (keccak256 of the canonical event signatures).
const (
	swapEventTopic        = accounting.SwapTopic                                                 // Swap(bytes32,address,bool,uint256,uint256,uint256,uint256,uint256,uint256)
	poolStateUpdatedTopic = "0x8155a4b38a877d212b271811786986f8f7d78074c82fce4526c58defcc6d7ebd" // PoolStateUpdated(bytes32,uint256,uint256,uint256,uint256,uint256,uint256)
)

// PublicStatsConfig binds the projector to its canonical sources and sink.
type PublicStatsConfig struct {
	Reads        *ReadService
	HolderSchema string
	StreamSchema string
	Batch        int
}

// PublicStatsProjector appends market.stats.<pool> frames to the core-api
// stream projection whenever a pool's committed statistics change.
type PublicStatsProjector struct {
	reads   *ReadService
	holders string
	stream  string
	batch   int
}

func NewPublicStatsProjector(c PublicStatsConfig) (*PublicStatsProjector, error) {
	if c.Reads == nil || c.Reads.repository == nil || !schemaName.MatchString(c.HolderSchema) || c.StreamSchema != publicStreamSchema || c.Batch < 1 || c.Batch > 100 {
		return nil, ErrInvalid
	}
	return &PublicStatsProjector{reads: c.Reads, holders: c.HolderSchema, stream: c.StreamSchema, batch: c.Batch}, nil
}

// PublicStatsResult reports one refresh pass.
type PublicStatsResult struct {
	Pools       int
	Appended    int
	Prices      int
	Anchor      *Position
	FailedPools []string
}

// PoolRefreshResult describes frames committed by one pool attempt.
type PoolRefreshResult struct {
	Appended bool
	Priced   bool
	Pending  bool
}

// RefreshOnce recomputes every canonical pool's public statistics and appends a
// frame for each pool whose document changed. Pools are processed in bounded
// pages, each page in its own snapshot transaction.
func (p *PublicStatsProjector) RefreshOnce(ctx context.Context, now time.Time) (PublicStatsResult, error) {
	var out PublicStatsResult
	if p == nil || ctx == nil || now.IsZero() {
		return out, ErrInvalid
	}
	for attempt := 0; ; attempt++ {
		out, err := p.refreshOnce(ctx, now)
		if err == nil || !publicStatsRetryableSerialization(err) || attempt >= publicStatsMaxRetries {
			return out, err
		}
		if err := ctx.Err(); err != nil {
			return out, err
		}
	}
}

func (p *PublicStatsProjector) refreshOnce(ctx context.Context, now time.Time) (PublicStatsResult, error) {
	var out PublicStatsResult
	after := ""
	var failures error
	for {
		if err := ctx.Err(); err != nil {
			return out, err
		}
		page, err := p.refreshPage(ctx, after, now, "")
		if err != nil {
			return out, err
		}
		failures = errors.Join(failures, page.failure)
		out.FailedPools = append(out.FailedPools, page.failedPools...)
		out.Pools += page.pools
		out.Appended += page.appended
		out.Prices += page.prices
		if page.anchor != nil {
			anchor := *page.anchor
			out.Anchor = &anchor
		}
		if !page.more {
			return out, failures
		}
		after = page.last
	}
}

func publicStatsRetryableSerialization(err error) bool {
	var pgErr *pgconn.PgError
	return errors.As(err, &pgErr) && (pgErr.Code == "40001" || pgErr.Code == "40P01" || pgErr.Code == "55P03")
}

// RetryablePoolRefresh reports transient errors safe to retry for one pool.
func RetryablePoolRefresh(err error) bool {
	return errors.Is(err, errPendingTransfer) || errors.Is(err, errPublicStatsPoolBusy) || publicStatsRetryableSerialization(err)
}

var errPublicStatsPoolBusy = errors.New("public stats pool refresh busy")

type publicStatsPage struct {
	pools, appended, prices int
	pending                 bool
	more                    bool
	last                    string
	anchor                  *Position
	failure                 error
	failedPools             []string
}

type publicAnchor struct {
	Position
	timestamp int64
}

func (p *PublicStatsProjector) table(schema, name string) string {
	return pgx.Identifier{schema, name}.Sanitize()
}

// RefreshPool uses the same source fences, savepoint and append checks as
// recovery, without scanning unrelated pools or moving the sweep cursor.
func (p *PublicStatsProjector) RefreshPool(ctx context.Context, pool string) error {
	if !address.MatchString(pool) {
		return ErrInvalid
	}
	page, err := p.refreshPageWithPoolRetries(ctx, "", time.Now(), pool, publicStatsPoolRetries, true)
	if err == nil && page.failure == nil && !page.pending && page.pools == 0 {
		return ErrSourceNotCurrent
	}
	if err == nil && page.failure == nil && !page.pending {
		return nil
	}
	last := errors.Join(err, page.failure)
	if page.pending {
		last = errPendingTransfer
	}
	return last
}

// RefreshPoolOnce performs one bounded transaction for a pool. Callers that
// need to coordinate holder catch-up can retry this operation as one unit.
func (p *PublicStatsProjector) RefreshPoolOnce(ctx context.Context, pool string) (PoolRefreshResult, error) {
	return p.RefreshPoolOnceNotify(ctx, pool, nil)
}

// RefreshPoolOnceNotify is the committed fast path. onCommit runs only after
// the pool transaction commits, so consumers can wake immediately per frame.
func (p *PublicStatsProjector) RefreshPoolOnceNotify(ctx context.Context, pool string, onCommit func(PoolRefreshResult)) (PoolRefreshResult, error) {
	var out PoolRefreshResult
	if !address.MatchString(pool) {
		return out, ErrInvalid
	}
	page, err := p.refreshPageWithPoolRetries(ctx, "", time.Now(), pool, 1, true, onCommit)
	if err != nil {
		return out, err
	}
	if page.failure != nil {
		return out, page.failure
	}
	if page.pools == 0 && !page.pending {
		return out, ErrSourceNotCurrent
	}
	return PoolRefreshResult{Appended: page.appended > 0, Priced: page.prices > 0, Pending: page.pending}, nil
}

func waitPublicStatsRetry(ctx context.Context, attempt int) error {
	timer := time.NewTimer(time.Duration(10*(1<<attempt)) * time.Millisecond)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-timer.C:
		return nil
	}
}

func (p *PublicStatsProjector) refreshPage(ctx context.Context, after string, now time.Time, target string) (publicStatsPage, error) {
	return p.refreshPageWithPoolRetries(ctx, after, now, target, publicStatsPoolRetries, false)
}

func (p *PublicStatsProjector) refreshPageWithPoolRetries(ctx context.Context, after string, now time.Time, target string, poolRetries int, asyncCommit bool, onCommit ...func(PoolRefreshResult)) (publicStatsPage, error) {
	var page publicStatsPage
	tx, err := p.reads.repository.pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead})
	if err != nil {
		return page, err
	}
	defer func() {
		cleanup, cancel := context.WithTimeout(context.WithoutCancel(ctx), time.Second)
		defer cancel()
		rollbackTransaction(cleanup, tx)
	}()
	watermark, err := p.reads.coherentTx(ctx, tx, "", now.Unix())
	if err != nil {
		return page, err
	}
	anchor, found, err := p.anchorTx(ctx, tx, watermark)
	if err != nil || !found {
		return page, err
	}
	page.anchor = &anchor.Position
	var observedAt time.Time
	if err = tx.QueryRow(ctx, "SELECT clock_timestamp()").Scan(&observedAt); err != nil {
		return page, err
	}
	rows, err := tx.Query(ctx, "SELECT pool,token,lower(creator),block_timestamp FROM "+p.reads.source("indexer_canonical_creations_v1")+" WHERE height<=$1 AND pool>$2 AND ($4::text='' OR pool=$4) ORDER BY pool LIMIT $3", anchor.Height, after, p.batch+1, target)
	if err != nil {
		return page, err
	}
	type creation struct {
		pool, token, creator string
		created              int64
	}
	pools := []creation{}
	for rows.Next() {
		var c creation
		if err = rows.Scan(&c.pool, &c.token, &c.creator, &c.created); err != nil {
			rows.Close()
			return page, err
		}
		if !address.MatchString(c.pool) || !address.MatchString(c.token) || !address.MatchString(c.creator) || c.created < 0 {
			rows.Close()
			return page, ErrIntegrity
		}
		pools = append(pools, c)
	}
	rows.Close()
	if err = rows.Err(); err != nil {
		return page, err
	}
	emitters, err := p.emittersTx(ctx, tx)
	if err != nil {
		return page, err
	}
	if err = tx.Commit(ctx); err != nil {
		return page, err
	}
	if len(pools) > p.batch {
		pools = pools[:p.batch]
		page.more = true
	}
	for _, c := range pools {
		appended, priced, pending, poolErr := p.refreshPoolWithRetry(ctx, anchor, emitters, c.pool, c.token, c.creator, c.created, now, observedAt, poolRetries, asyncCommit, func(result PoolRefreshResult) {
			if len(onCommit) > 0 && onCommit[0] != nil {
				onCommit[0](result)
			}
		})
		if poolErr != nil {
			if errors.Is(poolErr, errPublicStatsPoolBusy) {
				// A fast-path transaction owns this pool briefly. Periodic
				// readiness remains healthy while that work is in flight.
				page.pending = true
			} else {
				page.failure = errors.Join(page.failure, fmt.Errorf("stats public pool %s: %w", c.pool, poolErr))
				page.failedPools = append(page.failedPools, c.pool)
			}
		} else {
			if pending {
				page.pending = true
			}
			if appended {
				page.appended++
			}
			if priced {
				page.prices++
			}
			page.pools++
		}
		page.last = c.pool
	}
	return page, nil
}

func (p *PublicStatsProjector) refreshPoolWithRetry(ctx context.Context, anchor publicAnchor, emitters []string, pool, token, creator string, created int64, now, observedAt time.Time, maxAttempts int, asyncCommit bool, onCommit func(PoolRefreshResult)) (bool, bool, bool, error) {
	var last error
	var appendedAny, pricedAny bool
	if maxAttempts < 1 {
		maxAttempts = 1
	}
	for attempt := 0; attempt < maxAttempts; attempt++ {
		poolTx, err := p.reads.repository.pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead})
		if err != nil {
			return false, false, false, err
		}
		if asyncCommit {
			if _, err = poolTx.Exec(ctx, "SET LOCAL synchronous_commit = off"); err != nil {
				_ = poolTx.Rollback(ctx)
				return false, false, false, err
			}
		}
		appended, priced, pending, poolErr := p.refreshPoolTx(ctx, poolTx, anchor, emitters, pool, token, creator, created, now, observedAt)
		if poolErr != nil {
			cleanup, cancel := context.WithTimeout(context.WithoutCancel(ctx), time.Second)
			_ = poolTx.Rollback(cleanup)
			cancel()
		} else if err = poolTx.Commit(ctx); err != nil {
			poolErr = err
		} else if onCommit != nil && (appended || priced) {
			onCommit(PoolRefreshResult{Appended: appended, Priced: priced, Pending: pending})
		}
		if poolErr == nil {
			// These flags describe committed frames only. A transaction that
			// fails during commit must not make a later retry notify twice.
			appendedAny = appendedAny || appended
			pricedAny = pricedAny || priced
			if !pending {
				return appendedAny, pricedAny, false, nil
			}
		}
		last = poolErr
		if pending {
			last = errPendingTransfer
		}
		if !errors.Is(last, errPendingTransfer) && !errors.Is(last, errPublicStatsPoolBusy) && !publicStatsRetryableSerialization(last) {
			return false, false, false, last
		}
		if attempt+1 == maxAttempts {
			break
		}
		if err := waitPublicStatsRetry(ctx, attempt); err != nil {
			return false, false, false, err
		}
	}
	if errors.Is(last, errPendingTransfer) {
		return appendedAny, pricedAny, true, nil
	}
	return appendedAny, pricedAny, false, last
}

func (p *PublicStatsProjector) refreshPoolTx(ctx context.Context, tx pgx.Tx, anchor publicAnchor, emitters []string, pool, token, creator string, created int64, now, observedAt time.Time) (bool, bool, bool, error) {
	var available bool
	if err := tx.QueryRow(ctx, "SELECT pg_try_advisory_xact_lock(hashtextextended($1,0))", "stats:public-market-stats:pool:"+pool).Scan(&available); err != nil {
		return false, false, false, err
	}
	if !available {
		return false, false, false, errPublicStatsPoolBusy
	}
	end := anchor.timestamp + 1
	clock := now
	if clock.After(observedAt) {
		clock = observedAt
	}
	if minute := clock.Truncate(publicStatsClockStep).Unix(); minute > end {
		end = minute
	}
	writer := delivery.StreamWriter{Schema: p.stream}
	prior, err := writer.MarketProjectionHeadTx(ctx, tx, publicStatsTopicPrefix+pool)
	if err != nil {
		return false, false, false, err
	}
	var previous *publicStatsFrame
	if len(prior) > 0 {
		var parsedPrevious publicStatsFrame
		if ValidatePublicStatsFrame(prior) != nil || json.Unmarshal(prior, &parsedPrevious) != nil || parsedPrevious.Topic != publicStatsTopicPrefix+pool {
			return false, false, false, ErrIntegrity
		}
		previousEnd, err := time.Parse("2006-01-02T15:04:05.000Z", parsedPrevious.Payload.WindowEnd)
		if err != nil {
			return false, false, false, ErrIntegrity
		}
		if previousEnd.Unix() > end {
			end = previousEnd.Unix()
		}
		previousCopy := parsedPrevious
		previous = &previousCopy
	}
	doc, last, err := p.poolStatsTx(ctx, tx, anchor, emitters, pool, token, creator, created, end)
	// The holder catch-up and the periodic sweep can see different snapshots.
	// Let the next refresh publish the verified figures, keeping the price
	// stream independent of a pending transfer.
	var appended, pending bool
	if errors.Is(err, errPendingTransfer) {
		err = nil
		pending = true
		carried := previous
		if previous != nil {
			adjusted := previous.Payload
			if circulating, ok := p.pendingCirculatingSupply(ctx, tx, previous.Payload, anchor); ok {
				adjusted.CirculatingSupplyRaw = &circulating
			}
			carried = &publicStatsFrame{Payload: adjusted}
		}
		if carried != nil && carryHolderFields(&doc, carried.Payload) {
			appended, err = p.appendTx(ctx, tx, anchor, doc, observedAt)
		}
	} else if err == nil {
		appended, err = p.appendTx(ctx, tx, anchor, doc, observedAt)
	}
	if err != nil {
		return false, false, false, err
	}
	priced := false
	if last != nil {
		priced, err = p.appendPriceTx(ctx, tx, *last, observedAt)
	}
	return appended, priced, pending, err
}

// pendingCirculatingSupply advances the prior frame by committed pool trades
// while holder coverage is pending. A stale or reorged prior position is
// deliberately rejected so the caller keeps the old carried value.
func (p *PublicStatsProjector) pendingCirculatingSupply(ctx context.Context, tx pgx.Tx, previous PublicPoolStats, anchor publicAnchor) (string, bool) {
	if previous.SourceUpperPosition.Validate() != nil || anchor.Position.Validate() != nil || previous.SourceUpperPosition.ChainID != anchor.ChainID || previous.SourceUpperPosition.Compare(anchor.Position) >= 0 || previous.CirculatingSupplyRaw == nil || previous.TotalSupplyRaw == nil {
		return "", false
	}
	priorCirculating, ok := new(big.Int).SetString(*previous.CirculatingSupplyRaw, 10)
	if !ok || priorCirculating.Sign() < 0 {
		return "", false
	}
	totalSupply, ok := new(big.Int).SetString(*previous.TotalSupplyRaw, 10)
	if !ok || totalSupply.Sign() < 0 {
		return "", false
	}
	var deltaRaw string
	var validSides, priorCanonical bool
	schema := p.reads.repository.schema
	err := tx.QueryRow(ctx, fmt.Sprintf(`SELECT COALESCE(SUM(CASE WHEN c.fill->>'side'='buy' THEN (c.fill->>'tokenAmountRaw')::numeric WHEN c.fill->>'side'='sell' THEN -(c.fill->>'tokenAmountRaw')::numeric END),0)::text,
 COALESCE(bool_and(c.fill->>'side' IN ('buy','sell') AND (c.fill->>'tokenAmountRaw') ~ '^[0-9]+$'),true),
 EXISTS(SELECT 1 FROM %[2]s b WHERE b.chain_id=125 AND b.stream_id=$1 AND b.height=$2::bigint AND b.block_hash=$3 AND b.fetch_complete AND b.required_decode_complete)
 FROM %[1]s.trade_facts t JOIN %[1]s.accounting_market_commits c ON c.projection_version=t.projection_version AND c.pool=t.pool AND c.fill->'position'->>'transactionHash'=t.payload->'position'->>'transactionHash' AND (c.fill->'position'->>'logIndex')::numeric=t.log_index
	WHERE t.projection_version=$4 AND t.pool=$5 AND (t.height,t.transaction_index,t.log_index)>($6::numeric,$7::numeric,$8::numeric) AND (t.height,t.transaction_index,t.log_index)<=($9::numeric,$10::numeric,$11::numeric)`, schema, p.reads.source("indexer_block_completeness_v1")), p.reads.config.SourceStream, previous.SourceUpperPosition.Height, previous.SourceUpperPosition.BlockHash, p.reads.config.ProjectionVersion, previous.PoolAddress, previous.SourceUpperPosition.Height, previous.SourceUpperPosition.TransactionIndex, previous.SourceUpperPosition.LogIndex, anchor.Height, anchor.TransactionIndex, anchor.LogIndex).Scan(&deltaRaw, &validSides, &priorCanonical)
	if err != nil || !validSides || !priorCanonical {
		return "", false
	}
	delta, ok := new(big.Int).SetString(deltaRaw, 10)
	if !ok {
		return "", false
	}
	circulating, ok := boundedCirculatingSupply(priorCirculating, totalSupply, delta)
	if !ok {
		return "", false
	}
	return circulating.String(), true
}

func boundedCirculatingSupply(previous, total, delta *big.Int) (*big.Int, bool) {
	if previous == nil || total == nil || delta == nil || previous.Sign() < 0 || total.Sign() < 0 {
		return nil, false
	}
	circulating := new(big.Int).Add(previous, delta)
	if circulating.Sign() < 0 || circulating.Cmp(total) > 0 {
		return nil, false
	}
	return circulating, true
}

// carryHolderFields keeps a pending transfer from suppressing volume and
// transaction-count updates. Holder values are copied as one complete set from
// the prior frame, then valuation fields are recalculated from the new price.
func carryHolderFields(doc *PublicPoolStats, previous PublicPoolStats) bool {
	if doc == nil || previous.HolderCount == nil || previous.TotalSupplyRaw == nil || previous.CirculatingSupplyRaw == nil || previous.CirculationModel == nil || previous.Top10HolderShareBps == nil || previous.CreatorHoldingShareBps == nil {
		return false
	}
	doc.HolderCount = previous.HolderCount
	doc.TotalSupplyRaw = previous.TotalSupplyRaw
	doc.CirculatingSupplyRaw = previous.CirculatingSupplyRaw
	doc.CirculationModel = previous.CirculationModel
	doc.Top10HolderShareBps = previous.Top10HolderShareBps
	doc.CreatorHoldingShareBps = previous.CreatorHoldingShareBps
	if doc.SpotPriceWad == nil {
		return previous.SpotPriceWad == nil && previous.SpotPriceUsdlRaw == nil && previous.TotalSupplyValuationUsdlRaw == nil && previous.CirculatingMarketCapUsdlRaw == nil && previous.SupplyValuationQuality == valueUnavailable
	}
	price, ok := new(big.Int).SetString(*doc.SpotPriceWad, 10)
	if !ok || price.Sign() < 0 {
		return false
	}
	supply, ok := new(big.Int).SetString(*doc.TotalSupplyRaw, 10)
	if !ok || supply.Sign() < 0 {
		return false
	}
	circulating, ok := new(big.Int).SetString(*doc.CirculatingSupplyRaw, 10)
	if !ok || circulating.Sign() < 0 {
		return false
	}
	doc.TotalSupplyValuationUsdlRaw = wadValue(supply, price)
	doc.CirculatingMarketCapUsdlRaw = wadValue(circulating, price)
	doc.SupplyValuationQuality = "verified"
	return true
}

// anchorTx selects the latest committed canonical market event (fill or pool
// creation) at or below the coherent watermark and proves its block complete.
func (p *PublicStatsProjector) anchorTx(ctx context.Context, tx pgx.Tx, w CanonicalWatermark) (publicAnchor, bool, error) {
	var a publicAnchor
	schema := p.reads.repository.schema
	err := tx.QueryRow(ctx, fmt.Sprintf(`SELECT height::text,transaction_index::text,log_index::text,transaction_hash,block_hash,block_timestamp FROM (
 SELECT t.height,t.transaction_index,t.log_index,t.payload->'position'->>'transactionHash' AS transaction_hash,t.payload->'position'->>'blockHash' AS block_hash,t.block_timestamp
  FROM %[1]s.trade_facts t JOIN %[1]s.accounting_market_commits c ON c.projection_version=t.projection_version AND c.pool=t.pool AND c.fill->'position'->>'transactionHash'=t.payload->'position'->>'transactionHash' AND (c.fill->'position'->>'logIndex')::numeric=t.log_index
  WHERE t.projection_version=$1 AND t.height<=$2::numeric
 UNION ALL
 SELECT k.height::numeric,k.transaction_index::numeric,k.log_index::numeric,k.transaction_hash,k.block_hash,k.block_timestamp FROM %[2]s k WHERE k.height<=$2::bigint
) a ORDER BY a.height DESC,a.transaction_index DESC,a.log_index DESC LIMIT 1`, schema, p.reads.source("indexer_canonical_creations_v1")), p.reads.config.ProjectionVersion, w.Height).Scan(&a.Height, &a.TransactionIndex, &a.LogIndex, &a.TransactionHash, &a.BlockHash, &a.timestamp)
	if errors.Is(err, pgx.ErrNoRows) {
		return a, false, nil
	}
	if err != nil {
		return a, false, err
	}
	a.ChainID = "125"
	a.TransactionHash, a.BlockHash = strings.ToLower(a.TransactionHash), strings.ToLower(a.BlockHash)
	if a.Validate() != nil || a.timestamp < 0 {
		return a, false, ErrIntegrity
	}
	var complete bool
	if err = tx.QueryRow(ctx, "SELECT EXISTS(SELECT 1 FROM "+p.reads.source("indexer_block_completeness_v1")+" WHERE chain_id=125 AND stream_id=$1 AND height=$2::bigint AND block_hash=$3 AND fetch_complete AND required_decode_complete)", p.reads.config.SourceStream, a.Height, a.BlockHash).Scan(&complete); err != nil {
		return a, false, err
	}
	if !complete {
		return a, false, ErrUnavailable
	}
	return a, true, nil
}

// emittersTx returns the EventEmitter addresses that produced committed fills;
// only their raw logs are admitted as price / reserve evidence.
func (p *PublicStatsProjector) emittersTx(ctx context.Context, tx pgx.Tx) ([]string, error) {
	rows, err := tx.Query(ctx, "SELECT DISTINCT fill->>'actualEmitter' FROM "+p.reads.repository.schema+".accounting_market_commits WHERE projection_version=$1 ORDER BY 1", p.reads.config.ProjectionVersion)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []string{}
	for rows.Next() {
		var emitter string
		if err = rows.Scan(&emitter); err != nil {
			return nil, err
		}
		if !address.MatchString(emitter) {
			return nil, ErrIntegrity
		}
		out = append(out, emitter)
	}
	return out, rows.Err()
}

// PublicPoolStats is the frozen IF_POOLSTATS document.
type PublicPoolStats struct {
	// Internal only. A short activity count can change without moving the rounded price.
	lastActivityExpiry int64

	PoolAddress                 string          `json:"poolAddress"`
	Volume24hRaw                string          `json:"volume24hRaw"`
	Buys24h                     string          `json:"buys24h"`
	Sells24h                    string          `json:"sells24h"`
	HolderCount                 *string         `json:"holderCount"`
	RealUsdlBalanceRaw          string          `json:"realUsdlBalanceRaw"`
	IndicativeTvlUsdlRaw        *string         `json:"indicativeTvlUsdlRaw"`
	ValuationMethod             *string         `json:"valuationMethod"`
	WindowStart                 string          `json:"windowStart"`
	WindowEnd                   string          `json:"windowEnd"`
	SourceUpperPosition         Position        `json:"sourceUpperPosition"`
	Watermark                   PublicWatermark `json:"watermark"`
	TotalSupplyValuationUsdlRaw *string         `json:"totalSupplyValuationUsdlRaw"`
	CirculatingMarketCapUsdlRaw *string         `json:"circulatingMarketCapUsdlRaw"`
	SupplyValuationQuality      string          `json:"supplyValuationQuality"`
	PriceChangeBps24h           *string         `json:"priceChangeBps24h"`
	ValuationChangeUsdlRaw      *string         `json:"valuationChangeUsdlRaw"`
	ChangeBaselineQuality       string          `json:"changeBaselineQuality"`
	// Interface 2.2.0 additive fields (see IF_POOLSTATS semantics). They are
	// optional on the wire: poolStatsTx always sets them, and a document
	// decoded from a frame committed before 2.2.0 re-serializes without them.
	PriceChangeBps5m        *string `json:"priceChangeBps5m"`
	PriceChangeBps1h        *string `json:"priceChangeBps1h"`
	PriceChangeBps6h        *string `json:"priceChangeBps6h"`
	PriceChangeBaseWad5m    *string `json:"priceChangeBaseWad5m,omitempty"`
	PriceChangeBaseWad1h    *string `json:"priceChangeBaseWad1h,omitempty"`
	PriceChangeBaseWad6h    *string `json:"priceChangeBaseWad6h,omitempty"`
	PriceChangeBaseWad24h   *string `json:"priceChangeBaseWad24h,omitempty"`
	ChangeBaselineQuality5m string  `json:"changeBaselineQuality5m,omitempty"`
	ChangeBaselineQuality1h string  `json:"changeBaselineQuality1h,omitempty"`
	ChangeBaselineQuality6h string  `json:"changeBaselineQuality6h,omitempty"`
	SpotPriceWad            *string `json:"spotPriceWad"`
	SpotPriceUsdlRaw        *string `json:"spotPriceUsdlRaw"`
	UniqueTraders24h        string  `json:"uniqueTraders24h,omitempty"`
	TxCount24h              string  `json:"txCount24h,omitempty"`
	TotalSupplyRaw          *string `json:"totalSupplyRaw"`
	CirculatingSupplyRaw    *string `json:"circulatingSupplyRaw"`
	CirculationModel        *string `json:"circulationModel"`
	Top10HolderShareBps     *int64  `json:"top10HolderShareBps"`
	CreatorHoldingShareBps  *int64  `json:"creatorHoldingShareBps"`
}

// PublicWatermark is the frozen Watermark object.
type PublicWatermark struct {
	ChainID            string `json:"chainId"`
	Height             string `json:"height"`
	BlockHash          string `json:"blockHash"`
	ProjectionRevision string `json:"projectionRevision"`
	ObservedAt         string `json:"observedAt"`
	Integrity          string `json:"integrity"`
}

func publicTime(seconds int64) string {
	return time.Unix(seconds, 0).UTC().Format("2006-01-02T15:04:05.000Z")
}

type priceEvent struct {
	height, transactionIndex, logIndex *big.Int
	timestamp                          int64
	price                              *big.Int
}

func (e priceEvent) after(o *priceEvent) bool {
	if o == nil {
		return true
	}
	if c := e.height.Cmp(o.height); c != 0 {
		return c > 0
	}
	if c := e.transactionIndex.Cmp(o.transactionIndex); c != 0 {
		return c > 0
	}
	return e.logIndex.Cmp(o.logIndex) > 0
}

func abiWords(data []byte, n int) ([]*big.Int, error) {
	if len(data) != 32*n {
		return nil, ErrIntegrity
	}
	out := make([]*big.Int, n)
	for i := range out {
		out[i] = new(big.Int).SetBytes(data[i*32 : (i+1)*32])
	}
	return out, nil
}

func poolTopic(pool string) string {
	return "0x000000000000000000000000" + strings.TrimPrefix(pool, "0x")
}

func positionInts(height, transactionIndex, logIndex string) (*big.Int, *big.Int, *big.Int, error) {
	h, err := Uint(height)
	if err != nil {
		return nil, nil, nil, ErrIntegrity
	}
	t, err := Uint(transactionIndex)
	if err != nil {
		return nil, nil, nil, ErrIntegrity
	}
	l, err := Uint(logIndex)
	if err != nil {
		return nil, nil, nil, ErrIntegrity
	}
	return h, t, l, nil
}

// swapPriceTx decodes the authorized EventEmitter Swap log at a committed fill's
// position and returns the post-trade spot price it carries.
func (p *PublicStatsProjector) swapPriceTx(ctx context.Context, tx pgx.Tx, fill accounting.FillV1, blockTimestamp int64) (priceEvent, error) {
	var e priceEvent
	var emitter, blockHash string
	var topicsRaw []byte
	var data []byte
	err := tx.QueryRow(ctx, "SELECT emitter,block_hash,topics,data FROM "+p.reads.source("indexer_raw_logs_v1")+" WHERE chain_id=125 AND transaction_hash=$1 AND log_index=$2::bigint AND height=$3::bigint AND transaction_index=$4::bigint", fill.Position.TransactionHash, fill.Position.LogIndex, fill.Position.Height, fill.Position.TransactionIndex).Scan(&emitter, &blockHash, &topicsRaw, &data)
	if errors.Is(err, pgx.ErrNoRows) {
		return e, ErrIntegrity
	}
	if err != nil {
		return e, err
	}
	e.price, err = accounting.SwapMark(fill, blockTimestamp, emitter, blockHash, topicsRaw, data)
	if err != nil {
		return e, ErrIntegrity
	}
	if e.height, e.transactionIndex, e.logIndex, err = positionInts(fill.Position.Height, fill.Position.TransactionIndex, fill.Position.LogIndex); err != nil {
		return e, err
	}
	e.timestamp = blockTimestamp
	return e, nil
}

type syncEvent struct {
	priceEvent
	realReserve *big.Int
}

// PublicStatsDDL is the stats-owned baseline checkpoint migration. It must be
// registered by the database migration owner before this projector is enabled.
const PublicStatsDDL = `CREATE TABLE %[1]s.public_stats_sync_baselines (
 projection_version text NOT NULL,pool text NOT NULL,checkpoint_key text NOT NULL,
 events jsonb NOT NULL CHECK(jsonb_typeof(events)='array' AND jsonb_array_length(events)<=256),
 PRIMARY KEY(projection_version,pool));`

type syncRecord struct {
	Height           string
	TransactionIndex string
	LogIndex         string
	Topics           []byte
	Data             []byte
}

func decodeSyncRecords(records []syncRecord, anchor publicAnchor, pool string) ([]syncEvent, error) {
	if len(records) > publicStatsMaxSyncEvents {
		return nil, ErrUnavailable
	}
	ah, at, al, err := positionInts(anchor.Height, anchor.TransactionIndex, anchor.LogIndex)
	if err != nil {
		return nil, err
	}
	upper := priceEvent{height: ah, transactionIndex: at, logIndex: al}
	out := []syncEvent{}
	for _, r := range records {
		var topics []string
		if json.Unmarshal(r.Topics, &topics) != nil || len(topics) != 2 || strings.ToLower(topics[0]) != poolStateUpdatedTopic || strings.ToLower(topics[1]) != poolTopic(pool) {
			return nil, ErrIntegrity
		}
		words, err := abiWords(r.Data, 6)
		if err != nil {
			return nil, err
		}
		var e syncEvent
		if e.height, e.transactionIndex, e.logIndex, err = positionInts(r.Height, r.TransactionIndex, r.LogIndex); err != nil {
			return nil, err
		}
		if !words[4].IsInt64() || words[4].Sign() < 0 || words[4].Int64() > anchor.timestamp || words[5].Cmp(e.height) != 0 || e.after(&upper) {
			return nil, ErrIntegrity
		}
		e.timestamp, e.price, e.realReserve = words[4].Int64(), words[3], words[1]
		out = append(out, e)
	}
	sort.Slice(out, func(i, j int) bool { return out[j].after(&out[i].priceEvent) })
	return out, nil
}

// syncEventsTx checkpoints the last reserve reset and each window's preceding
// reset, rather than loading the pool's entire lifetime. Raw ABI timestamps are
// compared as unsigned, fixed-width big-endian words; selected rows are decoded
// and verified before the checkpoint can be committed with the public frames.
func (p *PublicStatsProjector) syncEventsTx(ctx context.Context, tx pgx.Tx, anchor publicAnchor, emitters []string, pool string, end int64) ([]syncEvent, error) {
	if len(emitters) == 0 {
		return []syncEvent{}, nil
	}
	identity, err := json.Marshal([]any{anchor.Position, anchor.timestamp, end, emitters, p.reads.config.SourceSchema, p.reads.config.SourceStream})
	if err != nil {
		return nil, err
	}
	key := digestBytes(identity)
	table := p.reads.repository.schema + ".public_stats_sync_baselines"
	var priorKey string
	var raw []byte
	err = tx.QueryRow(ctx, "SELECT checkpoint_key,events FROM "+table+" WHERE projection_version=$1 AND pool=$2", p.reads.config.ProjectionVersion, pool).Scan(&priorKey, &raw)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return nil, err
	}
	if err == nil && priorKey == key {
		var records []syncRecord
		if len(raw) > 256*1024 || json.Unmarshal(raw, &records) != nil {
			return nil, ErrIntegrity
		}
		return decodeSyncRecords(records, anchor, pool)
	}
	records := []syncRecord{}
	// Latest reset for reserves/current price, then the predecessor of every
	// price window. Each lookup returns at most one event, regardless of age.
	cutoffs := []int64{end, end - publicStatsWindowSeconds}
	for _, seconds := range publicChangeWindows {
		cutoffs = append(cutoffs, end-seconds)
	}
	for i, cutoff := range cutoffs {
		if cutoff <= 0 {
			continue
		}
		var word []byte
		if i > 0 {
			word = new(big.Int).SetInt64(cutoff).FillBytes(make([]byte, 32))
		}
		var r syncRecord
		err = tx.QueryRow(ctx, "SELECT height::text,transaction_index::text,log_index::text,topics,data FROM "+p.reads.source("indexer_raw_logs_v1")+" r WHERE chain_id=125 AND emitter=ANY($1) AND lower(topics->>0)=$2 AND lower(topics->>1)=$3 AND (height,transaction_index,log_index)<=($4::bigint,$5::bigint,$6::bigint) AND ($7::bytea IS NULL OR substring(data from 129 for 32)<$7::bytea) ORDER BY r.height DESC,r.transaction_index DESC,r.log_index DESC LIMIT 1", emitters, poolStateUpdatedTopic, poolTopic(pool), anchor.Height, anchor.TransactionIndex, anchor.LogIndex, word).Scan(&r.Height, &r.TransactionIndex, &r.LogIndex, &r.Topics, &r.Data)
		if errors.Is(err, pgx.ErrNoRows) {
			continue
		}
		if err != nil {
			return nil, err
		}
		records = append(records, r)
	}
	events, err := decodeSyncRecords(records, anchor, pool)
	if err != nil {
		return nil, err
	}
	raw, err = json.Marshal(records)
	if err != nil {
		return nil, err
	}
	_, err = tx.Exec(ctx, "INSERT INTO "+table+"(projection_version,pool,checkpoint_key,events) VALUES($1,$2,$3,$4) ON CONFLICT(projection_version,pool) DO UPDATE SET checkpoint_key=excluded.checkpoint_key,events=excluded.events", p.reads.config.ProjectionVersion, pool, key, raw)
	return events, err
}

func (p *PublicStatsProjector) openingPriceTx(ctx context.Context, tx pgx.Tx, pool string) (*big.Int, error) {
	var virtualRaw, realRaw, tokenRaw string
	err := tx.QueryRow(ctx, "SELECT st.virtual_reserve,st.real_reserve,st.token_reserve FROM "+p.reads.source("pool_state_snapshots_v1")+" st JOIN "+p.reads.source("pools_read_v1")+" p ON p.pool_id=st.pool_id JOIN "+p.reads.source("indexer_canonical_creations_v1")+" c ON c.pool=lower(p.pool_address) AND c.height=st.block_number AND c.log_index=st.log_index WHERE c.pool=$1", pool).Scan(&virtualRaw, &realRaw, &tokenRaw)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	virtual, err := Uint(virtualRaw)
	if err != nil {
		return nil, ErrIntegrity
	}
	real, err := Uint(realRaw)
	if err != nil {
		return nil, ErrIntegrity
	}
	token, err := Uint(tokenRaw)
	if err != nil {
		return nil, ErrIntegrity
	}
	if token.Sign() == 0 {
		return nil, nil
	}
	price := new(big.Int).Add(virtual, real)
	price.Mul(price, publicWad)
	price.Quo(price, token)
	return price, nil
}

// committedFill is a committed market fill with its stats commit identity.
type committedFill struct {
	fill      accounting.FillV1
	timestamp int64
	sequence  int64
	digest    string
}

// latestFillTx returns the latest committed fill of the pool at or below the
// anchor, optionally restricted to fills strictly before a block timestamp.
func (p *PublicStatsProjector) latestFillTx(ctx context.Context, tx pgx.Tx, anchor publicAnchor, pool string, before int64) (*committedFill, error) {
	var raw []byte
	var out committedFill
	schema := p.reads.repository.schema
	err := tx.QueryRow(ctx, fmt.Sprintf(`SELECT c.fill,t.block_timestamp,c.sequence,c.source_fact_digest FROM %[1]s.trade_facts t JOIN %[1]s.accounting_market_commits c ON c.projection_version=t.projection_version AND c.pool=t.pool AND c.fill->'position'->>'transactionHash'=t.payload->'position'->>'transactionHash' AND (c.fill->'position'->>'logIndex')::numeric=t.log_index WHERE t.projection_version=$1 AND t.pool=$2 AND (t.height,t.transaction_index,t.log_index)<=($3::numeric,$4::numeric,$5::numeric) AND ($6::bigint<0 OR t.block_timestamp<$6::bigint) ORDER BY t.height DESC,t.transaction_index DESC,t.log_index DESC LIMIT 1`, schema), p.reads.config.ProjectionVersion, pool, anchor.Height, anchor.TransactionIndex, anchor.LogIndex, before).Scan(&raw, &out.timestamp, &out.sequence, &out.digest)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	fill, err := accounting.DecodeFillV1(raw)
	if err != nil || fill.PoolAddress != pool || out.sequence < 1 {
		return nil, ErrIntegrity
	}
	if fill.BlockTimestampSeconds != strconv.FormatInt(out.timestamp, 10) {
		return nil, ErrIntegrity
	}
	out.fill = fill
	return &out, nil
}

// realUsdlTx books the pool's real USDL backing exactly as SidioraPool does:
// buys add paidInput-fee, sells remove amountOut, and syncReserves resets the
// balance to the emitted realReserve.
func (p *PublicStatsProjector) realUsdlTx(ctx context.Context, tx pgx.Tx, anchor publicAnchor, pool string, lastSync *syncEvent) (string, error) {
	from := []any{"-1", "0", "0"}
	base := new(big.Int)
	if lastSync != nil {
		from = []any{lastSync.height.String(), lastSync.transactionIndex.String(), lastSync.logIndex.String()}
		base.Set(lastSync.realReserve)
	}
	var delta string
	var sides *bool
	err := tx.QueryRow(ctx, "SELECT COALESCE(SUM(CASE WHEN fill->>'side'='buy' THEN (fill->>'paidInputRaw')::numeric-(fill->>'feeRaw')::numeric WHEN fill->>'side'='sell' THEN -(fill->>'usdlAmountRaw')::numeric END),0)::text,bool_and(fill->>'side' IN ('buy','sell')) FROM "+p.reads.repository.schema+".accounting_market_commits WHERE projection_version=$1 AND pool=$2 AND ((fill->'position'->>'height')::numeric,(fill->'position'->>'transactionIndex')::numeric,(fill->'position'->>'logIndex')::numeric)>($3::numeric,$4::numeric,$5::numeric) AND ((fill->'position'->>'height')::numeric,(fill->'position'->>'transactionIndex')::numeric,(fill->'position'->>'logIndex')::numeric)<=($6::numeric,$7::numeric,$8::numeric)", p.reads.config.ProjectionVersion, pool, from[0], from[1], from[2], anchor.Height, anchor.TransactionIndex, anchor.LogIndex).Scan(&delta, &sides)
	if err != nil {
		return "", err
	}
	if sides != nil && !*sides {
		return "", ErrIntegrity
	}
	d, ok := new(big.Int).SetString(delta, 10)
	if !ok {
		return "", ErrIntegrity
	}
	total := base.Add(base, d)
	if total.Sign() < 0 || total.BitLen() > 256 {
		return "", ErrIntegrity
	}
	return total.String(), nil
}

// anchorHoldings is the Transfer-authoritative holdings state of a token at a
// stats anchor: current balances with every post-anchor transfer reversed.
type anchorHoldings struct {
	count       int64
	decimals    int
	supply      *big.Int
	poolBalance *big.Int
	creator     *big.Int
	top10       *big.Int
}

var errPendingTransfer = errors.New("holder projection has pending transfers")

// holdingsAtAnchorTx reconstructs the token's holdings at the anchor
// (inclusive_indexed_supply_v1), or returns nil when holdings coverage cannot
// prove them: incomplete/quarantined coverage, a missing cursor, or
// too many post-anchor transfers to reverse. top10 and creator exclude the
// pool contract's own balance (the bonding-curve token reserve).
func (p *PublicStatsProjector) holdingsAtAnchorTx(ctx context.Context, tx pgx.Tx, anchor publicAnchor, token, pool, creator string) (*anchorHoldings, error) {
	var coverage, supplyRaw string
	var decimals int
	var last []byte
	err := tx.QueryRow(ctx, "SELECT coverage,last_event,supply::text,decimals FROM "+p.table(p.holders, "tokens")+" WHERE token=$1", token).Scan(&coverage, &last, &supplyRaw, &decimals)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	if coverage != valueComplete {
		return nil, nil
	}
	supply, err := Uint(supplyRaw)
	if err != nil || decimals < 0 || decimals > 255 {
		return nil, ErrIntegrity
	}
	lastPosition := []string{"-1", "0", "0"}
	if len(last) > 0 && string(last) != "null" {
		var event struct {
			Height           string `json:"height"`
			TransactionIndex string `json:"transactionIndex"`
			LogIndex         string `json:"logIndex"`
		}
		if json.Unmarshal(last, &event) != nil {
			return nil, ErrIntegrity
		}
		if _, _, _, err = positionInts(event.Height, event.TransactionIndex, event.LogIndex); err != nil {
			return nil, err
		}
		lastPosition = []string{event.Height, event.TransactionIndex, event.LogIndex}
	}
	transfers := p.reads.source("indexer_token_transfers_v1")
	var behind bool
	if err = tx.QueryRow(ctx, "SELECT EXISTS(SELECT 1 FROM "+transfers+" WHERE chain_id=125 AND token=$1 AND (height,transaction_index,log_index)>($2::bigint,$3::bigint,$4::bigint) AND (height,transaction_index,log_index)<=($5::bigint,$6::bigint,$7::bigint))", token, lastPosition[0], lastPosition[1], lastPosition[2], anchor.Height, anchor.TransactionIndex, anchor.LogIndex).Scan(&behind); err != nil {
		return nil, err
	}
	if behind {
		if lastPosition[0] != "-1" {
			return nil, errPendingTransfer
		}
		return nil, nil
	}
	rows, err := tx.Query(ctx, "SELECT from_address,to_address,amount_raw::text FROM "+transfers+" WHERE chain_id=125 AND token=$1 AND (height,transaction_index,log_index)>($2::bigint,$3::bigint,$4::bigint) AND (height,transaction_index,log_index)<=($5::bigint,$6::bigint,$7::bigint) LIMIT $8", token, anchor.Height, anchor.TransactionIndex, anchor.LogIndex, lastPosition[0], lastPosition[1], lastPosition[2], publicStatsMaxReversals+1)
	if err != nil {
		return nil, err
	}
	const zero = "0x0000000000000000000000000000000000000000"
	deltas := map[string]*big.Int{}
	reversals := 0
	for rows.Next() {
		var from, to, amount string
		if err = rows.Scan(&from, &to, &amount); err != nil {
			rows.Close()
			return nil, err
		}
		value, e := Uint(amount)
		if e != nil {
			rows.Close()
			return nil, ErrIntegrity
		}
		from, to = strings.ToLower(from), strings.ToLower(to)
		// Reversing a post-anchor transfer gives the sender back and takes it
		// from the recipient; reversing a mint (burn) removes (restores) supply.
		if from != zero {
			if deltas[from] == nil {
				deltas[from] = new(big.Int)
			}
			deltas[from].Add(deltas[from], value)
		} else {
			supply.Sub(supply, value)
		}
		if to != zero {
			if deltas[to] == nil {
				deltas[to] = new(big.Int)
			}
			deltas[to].Sub(deltas[to], value)
		} else {
			supply.Add(supply, value)
		}
		reversals++
	}
	rows.Close()
	if err = rows.Err(); err != nil {
		return nil, err
	}
	if reversals > publicStatsMaxReversals {
		return nil, nil
	}
	if supply.Sign() < 0 || supply.BitLen() > 256 {
		return nil, ErrIntegrity
	}
	out := &anchorHoldings{decimals: decimals, supply: supply, poolBalance: new(big.Int), creator: new(big.Int), top10: new(big.Int)}
	if err = tx.QueryRow(ctx, "SELECT count(*) FROM "+p.table(p.holders, "balances")+" WHERE token=$1 AND balance>0", token).Scan(&out.count); err != nil {
		return nil, err
	}
	// Fetch only the addresses needed to reverse post-anchor changes.
	wallets := make([]string, 0, len(deltas)+2)
	wallets = append(wallets, pool, creator)
	for wallet := range deltas {
		wallets = append(wallets, wallet)
	}
	balances, err := tx.Query(ctx, "SELECT address,balance::text FROM "+p.table(p.holders, "balances")+" WHERE token=$1 AND address=ANY($2::text[])", token, wallets)
	if err != nil {
		return nil, err
	}
	byAddress, err := pgx.CollectRows(balances, pgx.RowToStructByPos[struct{ Address, Balance string }])
	if err != nil {
		return nil, err
	}
	currentBalances := make(map[string]string, len(byAddress))
	for _, b := range byAddress {
		currentBalances[b.Address] = b.Balance
	}
	current := func(wallet string) (*big.Int, error) {
		raw, ok := currentBalances[wallet]
		if !ok {
			return new(big.Int), nil
		}
		v, e := Uint(raw)
		if e != nil {
			return nil, ErrIntegrity
		}
		return v, nil
	}
	// Balances at the anchor of every wallet a post-anchor transfer touched.
	historical := map[string]*big.Int{}
	for wallet, delta := range deltas {
		now, err := current(wallet)
		if err != nil {
			return nil, err
		}
		then := new(big.Int).Add(now, delta)
		if then.Sign() < 0 {
			return nil, ErrIntegrity
		}
		historical[wallet] = then
		if now.Sign() > 0 && then.Sign() == 0 {
			out.count--
		}
		if now.Sign() == 0 && then.Sign() > 0 {
			out.count++
		}
	}
	if out.count < 0 {
		return nil, ErrIntegrity
	}
	at := func(wallet string) (*big.Int, error) {
		if v, ok := historical[wallet]; ok {
			return new(big.Int).Set(v), nil
		}
		return current(wallet)
	}
	if out.poolBalance, err = at(pool); err != nil {
		return nil, err
	}
	if creator != pool {
		if out.creator, err = at(creator); err != nil {
			return nil, err
		}
	}
	// The ten largest non-pool balances at the anchor: wallets untouched after
	// the anchor keep their current balance, so they are among the current
	// top 10+len(deltas); touched wallets use their reconstructed balance.
	candidates := []*big.Int{}
	for wallet, v := range historical {
		if wallet != pool && v.Sign() > 0 {
			candidates = append(candidates, v)
		}
	}
	top, err := tx.Query(ctx, "SELECT address,balance::text FROM "+p.table(p.holders, "balances")+" b WHERE token=$1 AND balance>0 AND address<>$2 ORDER BY b.balance DESC,address ASC LIMIT $3", token, pool, 10+len(historical))
	if err != nil {
		return nil, err
	}
	for top.Next() {
		var wallet, raw string
		if err = top.Scan(&wallet, &raw); err != nil {
			top.Close()
			return nil, err
		}
		if _, touched := historical[wallet]; touched {
			continue
		}
		value, e := Uint(raw)
		if e != nil {
			top.Close()
			return nil, ErrIntegrity
		}
		candidates = append(candidates, value)
	}
	top.Close()
	if err = top.Err(); err != nil {
		return nil, err
	}
	sort.Slice(candidates, func(i, j int) bool { return candidates[i].Cmp(candidates[j]) > 0 })
	for i := 0; i < len(candidates) && i < 10; i++ {
		out.top10.Add(out.top10, candidates[i])
	}
	if out.poolBalance.Cmp(out.supply) > 0 || new(big.Int).Add(out.poolBalance, out.top10).Cmp(out.supply) > 0 {
		return nil, ErrIntegrity
	}
	return out, nil
}

// priceChangeBps is the signed basis-point change truncated toward zero.
func priceChangeBps(base, current *big.Int) (*string, bool) {
	if base == nil || current == nil || base.Sign() <= 0 {
		return nil, false
	}
	change := new(big.Int).Sub(current, base)
	change.Mul(change, big.NewInt(10000))
	change.Quo(change, base)
	value := change.String()
	return &value, true
}

func latestOf(events ...*priceEvent) *priceEvent {
	var out *priceEvent
	for _, e := range events {
		if e != nil && e.after(out) {
			out = e
		}
	}
	return out
}

// shareBps is floor(10000*part/whole), or nil when whole is zero.
func shareBps(part, whole *big.Int) (*int64, error) {
	if whole.Sign() <= 0 {
		return nil, nil
	}
	v := new(big.Int).Mul(part, big.NewInt(10000))
	v.Quo(v, whole)
	if v.Sign() < 0 || v.Cmp(big.NewInt(10000)) > 0 {
		return nil, ErrIntegrity
	}
	n := v.Int64()
	return &n, nil
}

// wadValue is floor(amount*priceWad/10^18): the USDL raw value of a raw token
// amount at a pool getPrice() mark.
func wadValue(amount, priceWad *big.Int) *string {
	v := accounting.WadValue(amount, priceWad)
	s := v.String()
	return &s
}

var publicWad = new(big.Int).Exp(big.NewInt(10), big.NewInt(18), nil)

// publicChangeWindows are the shorter rolling price-change windows; each ends
// at windowEnd like the 24h window.
var publicChangeWindows = []int64{300, 3600, 21600}

// circulationModel names the circulating supply rule of the valuation fields.
const circulationModel = "supply_minus_pool_reserve_v1"

// windowChange applies the priceChangeBps24h rule to the window starting at
// start: compare the latest price event at the anchor with the latest price
// event strictly before start.
func (p *PublicStatsProjector) windowChange(ctx context.Context, tx pgx.Tx, anchor publicAnchor, pool string, syncs []syncEvent, current *priceEvent, opening *big.Int, created, start int64) (*string, *string, string, error) {
	var baseline *priceEvent
	for i := range syncs {
		if syncs[i].timestamp < start {
			baseline = &syncs[i].priceEvent
		}
	}
	before, err := p.latestFillTx(ctx, tx, anchor, pool, start)
	if err != nil {
		return nil, nil, "", err
	}
	if before != nil {
		e, err := p.swapPriceTx(ctx, tx, before.fill, before.timestamp)
		if err != nil {
			return nil, nil, "", err
		}
		baseline = latestOf(baseline, &e)
	}
	// The creation reserve ratio is the first mark even when the pool
	// has not existed for the whole window. Never infer a mark from a fill amount.
	base, mark := opening, opening
	if baseline != nil {
		base = baseline.price
	}
	if current != nil {
		mark = current.price
	}
	if base == nil || mark == nil {
		return nil, nil, valueInsufficientHistory, nil
	}
	change, ok := priceChangeBps(base, mark)
	if !ok {
		return nil, nil, valueUnavailable, nil
	}
	baseRaw := base.String()
	return change, &baseRaw, valueComplete, nil
}

func (p *PublicStatsProjector) poolStatsTx(ctx context.Context, tx pgx.Tx, anchor publicAnchor, emitters []string, pool, token, creator string, created, end int64) (PublicPoolStats, *committedFill, error) {
	start := end - publicStatsWindowSeconds
	doc := PublicPoolStats{PoolAddress: pool, WindowStart: publicTime(start), WindowEnd: publicTime(end), SourceUpperPosition: anchor.Position, SupplyValuationQuality: valueUnavailable}
	schema := p.reads.repository.schema
	err := tx.QueryRow(ctx, fmt.Sprintf(`SELECT COALESCE(SUM(t.volume),0)::text,COUNT(*) FILTER(WHERE t.side='buy')::text,COUNT(*) FILTER(WHERE t.side='sell')::text,COUNT(DISTINCT t.actor)::text,COUNT(*)::text,
 GREATEST(0,
   MAX(t.block_timestamp) FILTER (WHERE t.block_timestamp < $7 - $8::bigint) + $8,
   MAX(t.block_timestamp) FILTER (WHERE t.block_timestamp < $7 - $9::bigint) + $9,
   MAX(t.block_timestamp) FILTER (WHERE t.block_timestamp < $7 - $10::bigint) + $10)
 FROM %[1]s.trade_facts t JOIN %[1]s.accounting_market_commits c ON c.projection_version=t.projection_version AND c.pool=t.pool AND c.fill->'position'->>'transactionHash'=t.payload->'position'->>'transactionHash' AND (c.fill->'position'->>'logIndex')::numeric=t.log_index WHERE t.projection_version=$1 AND t.pool=$2 AND (t.height,t.transaction_index,t.log_index)<=($3::numeric,$4::numeric,$5::numeric) AND t.block_timestamp>=$6 AND t.block_timestamp<$7`, schema), p.reads.config.ProjectionVersion, pool, anchor.Height, anchor.TransactionIndex, anchor.LogIndex, start, end, publicChangeWindows[0], publicChangeWindows[1], publicChangeWindows[2]).Scan(&doc.Volume24hRaw, &doc.Buys24h, &doc.Sells24h, &doc.UniqueTraders24h, &doc.TxCount24h, &doc.lastActivityExpiry)
	if err != nil {
		return doc, nil, err
	}
	syncs, err := p.syncEventsTx(ctx, tx, anchor, emitters, pool, end)
	if err != nil {
		return doc, nil, err
	}
	var lastSync *syncEvent
	for i := range syncs {
		lastSync = &syncs[i]
	}
	if doc.RealUsdlBalanceRaw, err = p.realUsdlTx(ctx, tx, anchor, pool, lastSync); err != nil {
		return doc, nil, err
	}
	var current *priceEvent
	if lastSync != nil {
		current = &lastSync.priceEvent
	}
	last, err := p.latestFillTx(ctx, tx, anchor, pool, -1)
	if err != nil {
		return doc, nil, err
	}
	if last != nil {
		e, err := p.swapPriceTx(ctx, tx, last.fill, last.timestamp)
		if err != nil {
			return doc, nil, err
		}
		current = latestOf(current, &e)
	}
	opening, err := p.openingPriceTx(ctx, tx, pool)
	if err != nil {
		return doc, nil, err
	}
	if doc.PriceChangeBps24h, doc.PriceChangeBaseWad24h, doc.ChangeBaselineQuality, err = p.windowChange(ctx, tx, anchor, pool, syncs, current, opening, created, start); err != nil {
		return doc, nil, err
	}
	changes := []**string{&doc.PriceChangeBps5m, &doc.PriceChangeBps1h, &doc.PriceChangeBps6h}
	qualities := []*string{&doc.ChangeBaselineQuality5m, &doc.ChangeBaselineQuality1h, &doc.ChangeBaselineQuality6h}
	bases := []**string{&doc.PriceChangeBaseWad5m, &doc.PriceChangeBaseWad1h, &doc.PriceChangeBaseWad6h}
	for i, seconds := range publicChangeWindows {
		if *changes[i], *bases[i], *qualities[i], err = p.windowChange(ctx, tx, anchor, pool, syncs, current, opening, created, end-seconds); err != nil {
			return doc, nil, err
		}
	}
	holdings, err := p.holdingsAtAnchorTx(ctx, tx, anchor, token, pool, creator)
	pendingTransfer := errors.Is(err, errPendingTransfer)
	if err != nil && !pendingTransfer {
		return doc, last, err
	}
	// Keep computing the market mark while holder coverage catches up. The
	// pending error is returned after price and valuation fields are populated.
	err = nil
	decimals := -1
	if holdings != nil {
		count := strconv.FormatInt(holdings.count, 10)
		doc.HolderCount = &count
		decimals = holdings.decimals
		supply := holdings.supply.String()
		doc.TotalSupplyRaw = &supply
		circulating := new(big.Int).Sub(holdings.supply, holdings.poolBalance)
		circulatingRaw := circulating.String()
		doc.CirculatingSupplyRaw = &circulatingRaw
		model := circulationModel
		doc.CirculationModel = &model
		if doc.Top10HolderShareBps, err = shareBps(holdings.top10, circulating); err != nil {
			return doc, nil, err
		}
		if doc.CreatorHoldingShareBps, err = shareBps(holdings.creator, circulating); err != nil {
			return doc, nil, err
		}
	} else if last != nil {
		decimals = int(last.fill.Token.Decimals)
	}
	mark := opening
	if current != nil {
		mark = current.price
	}
	if mark != nil {
		wad := mark.String()
		doc.SpotPriceWad = &wad
		if decimals >= 0 && decimals <= 18 {
			// floor(floor(E*10^18/T)*10^d/10^18) == floor(E*10^d/T) for d<=18.
			v := new(big.Int).Mul(mark, new(big.Int).Exp(big.NewInt(10), big.NewInt(int64(decimals)), nil))
			v.Quo(v, publicWad)
			raw := v.String()
			doc.SpotPriceUsdlRaw = &raw
		}
		if holdings != nil {
			doc.TotalSupplyValuationUsdlRaw = wadValue(holdings.supply, mark)
			doc.CirculatingMarketCapUsdlRaw = wadValue(new(big.Int).Sub(holdings.supply, holdings.poolBalance), mark)
			doc.SupplyValuationQuality = "verified"
		}
	}
	if pendingTransfer {
		return doc, last, errPendingTransfer
	}
	return doc, last, nil
}

type publicStatsFrame struct {
	EventID             string          `json:"eventId"`
	Topic               string          `json:"topic"`
	Sequence            string          `json:"sequence"`
	Revision            string          `json:"revision"`
	OccurredAt          string          `json:"occurredAt"`
	Watermark           PublicWatermark `json:"watermark"`
	Payload             PublicPoolStats `json:"payload"`
	Coalesced           bool            `json:"coalesced"`
	SourceSequenceFirst *string         `json:"sourceSequenceFirst"`
	SourceSequenceLast  *string         `json:"sourceSequenceLast"`
}

// statsContent is the document identity used for change detection: everything
// except the window, source position and watermark.
func statsContent(doc PublicPoolStats) ([]byte, error) {
	doc.WindowStart, doc.WindowEnd = "", ""
	doc.SourceUpperPosition = Position{}
	doc.Watermark = PublicWatermark{}
	return json.Marshal(doc)
}

// ValidatePublicStatsFrame applies the frozen StatsEvent schema plus the
// cross-field bindings core-api enforces before serving a market.stats topic.
func ValidatePublicStatsFrame(wire []byte) error {
	if len(wire) == 0 || len(wire) > 256*1024 || interfaces.ValidateJSON("StatsEvent", wire) != nil {
		return ErrIntegrity
	}
	var f publicStatsFrame
	decoder := json.NewDecoder(bytes.NewReader(wire))
	decoder.DisallowUnknownFields()
	if decoder.Decode(&f) != nil {
		return ErrIntegrity
	}
	start, err := time.Parse("2006-01-02T15:04:05.000Z", f.Payload.WindowStart)
	if err != nil {
		return ErrIntegrity
	}
	end, err := time.Parse("2006-01-02T15:04:05.000Z", f.Payload.WindowEnd)
	if err != nil || end.Sub(start) != publicStatsWindowSeconds*time.Second {
		return ErrIntegrity
	}
	if f.Topic != publicStatsTopicPrefix+f.Payload.PoolAddress || f.Watermark != f.Payload.Watermark || f.Watermark.Integrity != valueHealthy || f.Revision != f.Watermark.ProjectionRevision || f.Payload.SourceUpperPosition.Height != f.Watermark.Height || f.Payload.SourceUpperPosition.BlockHash != f.Watermark.BlockHash || f.Coalesced || f.SourceSequenceFirst != nil || f.SourceSequenceLast != nil {
		return ErrIntegrity
	}
	return nil
}

// appendTx appends a market.stats frame when the pool's document differs from
// the topic's current frame. The frame is committed through
// api_stream.append_market_stats, which re-derives the window aggregates from
// the committed fills and owns the topic sequence.
func (p *PublicStatsProjector) appendTx(ctx context.Context, tx pgx.Tx, anchor publicAnchor, doc PublicPoolStats, observedAt time.Time) (bool, error) {
	topic := publicStatsTopicPrefix + doc.PoolAddress
	writer := delivery.StreamWriter{Schema: p.stream}
	prior, err := writer.MarketProjectionHeadTx(ctx, tx, topic)
	if err != nil {
		return false, err
	}
	revision := new(big.Int).SetInt64(1)
	if len(prior) > 0 {
		var previous publicStatsFrame
		if ValidatePublicStatsFrame(prior) != nil || json.Unmarshal(prior, &previous) != nil || previous.Topic != topic {
			return false, ErrIntegrity
		}
		previousRevision, err := Uint(previous.Revision)
		if err != nil {
			return false, ErrIntegrity
		}
		// A frame anchored at an older chain position never replaces a newer one.
		ph, pt, pl, err := positionInts(previous.Payload.SourceUpperPosition.Height, previous.Payload.SourceUpperPosition.TransactionIndex, previous.Payload.SourceUpperPosition.LogIndex)
		if err != nil {
			return false, err
		}
		ah, at, al, err := positionInts(anchor.Height, anchor.TransactionIndex, anchor.LogIndex)
		if err != nil {
			return false, err
		}
		if (priceEvent{height: ph, transactionIndex: pt, logIndex: pl}).after(&priceEvent{height: ah, transactionIndex: at, logIndex: al}) {
			return false, nil
		}
		start, err := time.Parse("2006-01-02T15:04:05.000Z", doc.WindowStart)
		if err != nil {
			return false, ErrIntegrity
		}
		end, err := time.Parse("2006-01-02T15:04:05.000Z", doc.WindowEnd)
		if err != nil || end.Sub(start) != publicStatsWindowSeconds*time.Second {
			return false, ErrIntegrity
		}
		was, err := statsContent(previous.Payload)
		if err != nil {
			return false, err
		}
		doc.Watermark = PublicWatermark{ChainID: "125", Height: anchor.Height, BlockHash: anchor.BlockHash}
		next, err := statsContent(doc)
		if err != nil {
			return false, err
		}
		// Activity uses [end-duration, end). At equality a fill still counts.
		// Publish once when the lower bound passes it, even if the stats
		// payload is unchanged, so /activity moves to the new window.
		previousEnd, err := time.Parse(time.RFC3339Nano, previous.Payload.WindowEnd)
		if err != nil {
			return false, ErrIntegrity
		}
		if bytes.Equal(was, next) && doc.lastActivityExpiry < previousEnd.Unix() {
			return false, nil
		}
		revision.Add(previousRevision, big.NewInt(1))
	}
	doc.Watermark = PublicWatermark{ChainID: "125", Height: anchor.Height, BlockHash: anchor.BlockHash, ProjectionRevision: revision.String(), ObservedAt: observedAt.UTC().Format("2006-01-02T15:04:05.000Z"), Integrity: valueHealthy}
	frame := publicStatsFrame{EventID: "stats:" + doc.PoolAddress + ":" + revision.String(), Topic: topic, Sequence: "1", Revision: revision.String(), OccurredAt: publicTime(anchor.timestamp), Watermark: doc.Watermark, Payload: doc}
	wire, err := json.Marshal(frame)
	if err != nil {
		return false, err
	}
	if err = ValidatePublicStatsFrame(wire); err != nil {
		return false, err
	}
	watermark, err := json.Marshal(doc.Watermark)
	if err != nil {
		return false, err
	}
	payload, err := json.Marshal(doc)
	if err != nil {
		return false, err
	}
	update := delivery.StreamUpdate{EventID: frame.EventID, Topic: topic, Revision: frame.Revision, OccurredAt: frame.OccurredAt, Watermark: watermark, Payload: payload,
		Source: delivery.StreamSourceProof{Kind: "stats_commit", Pool: doc.PoolAddress, ProjectionVersion: p.reads.config.ProjectionVersion}}
	if err = writer.AppendTx(ctx, tx, update); err != nil {
		return false, err
	}
	return true, nil
}

// PublicPrice is the frozen IF Price document (gross execution of the latest
// committed fill: paid USDL input / token output for buys, USDL output / token
// input for sells, in human units).
type PublicPrice struct {
	Numerator   string            `json:"numerator"`
	Denominator string            `json:"denominator"`
	BaseAsset   publicAsset       `json:"baseAsset"`
	QuoteAsset  publicAsset       `json:"quoteAsset"`
	Source      publicPriceSource `json:"source"`
}

type publicAsset struct {
	Kind         string  `json:"kind"`
	ChainID      string  `json:"chainId"`
	Address      string  `json:"address"`
	CurrencyCode *string `json:"currencyCode"`
	Decimals     int     `json:"decimals"`
}

type publicPriceSource struct {
	Kind            string   `json:"kind"`
	AmountBasis     string   `json:"amountBasis"`
	SourceEventID   string   `json:"sourceEventId"`
	Position        Position `json:"position"`
	ProviderID      *string  `json:"providerId"`
	ObservedAt      string   `json:"observedAt"`
	SourceReference *string  `json:"sourceReference"`
}

type publicPriceFrame struct {
	EventID             string          `json:"eventId"`
	Topic               string          `json:"topic"`
	Sequence            string          `json:"sequence"`
	Revision            string          `json:"revision"`
	OccurredAt          string          `json:"occurredAt"`
	Watermark           PublicWatermark `json:"watermark"`
	Payload             PublicPrice     `json:"payload"`
	Coalesced           bool            `json:"coalesced"`
	SourceSequenceFirst *string         `json:"sourceSequenceFirst"`
	SourceSequenceLast  *string         `json:"sourceSequenceLast"`
}

// PublicPriceOf renders the gross-execution price of a committed fill.
func PublicPriceOf(fill accounting.FillV1) (PublicPrice, error) {
	token, err := Uint(fill.TokenAmountRaw)
	if err != nil || token.Sign() == 0 {
		return PublicPrice{}, ErrIntegrity
	}
	usdl, err := Uint(fill.USDLAmountRaw)
	if err != nil {
		return PublicPrice{}, ErrIntegrity
	}
	scale := func(decimals uint8) *big.Int {
		return new(big.Int).Exp(big.NewInt(10), big.NewInt(int64(decimals)), nil)
	}
	ratio := new(big.Rat).SetFrac(new(big.Int).Mul(usdl, scale(fill.Token.Decimals)), new(big.Int).Mul(token, scale(fill.Settlement.Decimals)))
	occurred, err := strconv.ParseInt(fill.BlockTimestampSeconds, 10, 64)
	if err != nil {
		return PublicPrice{}, ErrIntegrity
	}
	return PublicPrice{Numerator: ratio.Num().String(), Denominator: ratio.Denom().String(),
		BaseAsset:  publicAsset{Kind: "erc20", ChainID: "125", Address: fill.Token.Address, Decimals: int(fill.Token.Decimals)},
		QuoteAsset: publicAsset{Kind: "erc20", ChainID: "125", Address: fill.Settlement.Address, Decimals: int(fill.Settlement.Decimals)},
		Source: publicPriceSource{Kind: "gross_execution", AmountBasis: "paid_input", SourceEventID: "125:" + fill.Position.TransactionHash + ":" + fill.Position.LogIndex,
			Position: Position(fill.Position), ObservedAt: publicTime(occurred)}}, nil
}

// ValidatePublicPriceFrame applies the frozen MarketPriceEvent schema plus the
// topic and watermark bindings.
func ValidatePublicPriceFrame(wire []byte) error {
	if len(wire) == 0 || len(wire) > 256*1024 || interfaces.ValidateJSON("MarketPriceEvent", wire) != nil {
		return ErrIntegrity
	}
	var f publicPriceFrame
	decoder := json.NewDecoder(bytes.NewReader(wire))
	decoder.DisallowUnknownFields()
	if decoder.Decode(&f) != nil {
		return ErrIntegrity
	}
	if !strings.HasPrefix(f.Topic, "market.price.0x") || f.Watermark.Integrity != valueHealthy || f.Revision != f.Watermark.ProjectionRevision || f.Payload.Source.Position.Height != f.Watermark.Height || f.Payload.Source.Position.BlockHash != f.Watermark.BlockHash || f.Coalesced || f.SourceSequenceFirst != nil || f.SourceSequenceLast != nil {
		return ErrIntegrity
	}
	return nil
}

// appendPriceTx appends the market.price frame of the pool's latest committed
// fill; the revision is the fill's market partition sequence, so a fill is
// published at most once and never behind a newer one.
func (p *PublicStatsProjector) appendPriceTx(ctx context.Context, tx pgx.Tx, last committedFill, observedAt time.Time) (bool, error) {
	topic := "market.price." + last.fill.PoolAddress
	writer := delivery.StreamWriter{Schema: p.stream}
	prior, err := writer.MarketProjectionHeadTx(ctx, tx, topic)
	if err != nil {
		return false, err
	}
	if len(prior) > 0 {
		var previous publicPriceFrame
		if ValidatePublicPriceFrame(prior) != nil || json.Unmarshal(prior, &previous) != nil || previous.Topic != topic {
			return false, ErrIntegrity
		}
		revision, err := strconv.ParseInt(previous.Revision, 10, 64)
		if err != nil {
			return false, ErrIntegrity
		}
		if revision >= last.sequence {
			return false, nil
		}
	}
	price, err := PublicPriceOf(last.fill)
	if err != nil {
		return false, err
	}
	revision := strconv.FormatInt(last.sequence, 10)
	watermark := PublicWatermark{ChainID: "125", Height: last.fill.Position.Height, BlockHash: last.fill.Position.BlockHash, ProjectionRevision: revision, ObservedAt: observedAt.UTC().Format("2006-01-02T15:04:05.000Z"), Integrity: valueHealthy}
	frame := publicPriceFrame{EventID: "price:" + price.Source.SourceEventID, Topic: topic, Sequence: "1", Revision: revision, OccurredAt: price.Source.ObservedAt, Watermark: watermark, Payload: price}
	wire, err := json.Marshal(frame)
	if err != nil {
		return false, err
	}
	if err = ValidatePublicPriceFrame(wire); err != nil {
		return false, err
	}
	watermarkRaw, err := json.Marshal(watermark)
	if err != nil {
		return false, err
	}
	payload, err := json.Marshal(price)
	if err != nil {
		return false, err
	}
	update := delivery.StreamUpdate{EventID: frame.EventID, Topic: topic, Revision: revision, OccurredAt: frame.OccurredAt, Watermark: watermarkRaw, Payload: payload,
		Source: delivery.StreamSourceProof{Kind: "price_commit", Pool: last.fill.PoolAddress, ProjectionVersion: p.reads.config.ProjectionVersion, Sequence: revision, SourceFillID: last.fill.SourceFillID, SourceFactDigest: last.digest}}
	if err = writer.AppendTx(ctx, tx, update); err != nil {
		return false, err
	}
	return true, nil
}

// PoolTopicID is the EventEmitter poolId topic of a pool (its left-padded
// address, as SidioraPool derives it).
func PoolTopicID(pool string) string { return poolTopic(pool) }

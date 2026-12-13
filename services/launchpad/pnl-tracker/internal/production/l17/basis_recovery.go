package l17

import (
	"context"
	"log/slog"
	"sync"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/core/pnl-tracker/internal/production/settlement"
	"github.com/jackc/pgx/v5/pgxpool"
)

// A repair is an overlay for one immutable snapshot row. Never change
// published accounting, stream offsets or owner export identities on a read.
type recoveryKey struct {
	snapshot, wallet, token, pool, height, block, balance string
}
type recoveryResult struct {
	position Position
	expires  time.Time
}

// BasisRecovery memoizes reconciled prefixes by immutable snapshot and
// watermark. Two concurrent replays leave the read pool available to serve.
type BasisRecovery struct {
	ctx     context.Context
	pool    *pgxpool.Pool
	mu      sync.Mutex
	pending map[recoveryKey]bool
	results map[recoveryKey]recoveryResult
}

func NewBasisRecovery(ctx context.Context, pool *pgxpool.Pool) *BasisRecovery {
	return &BasisRecovery{ctx: ctx, pool: pool, pending: make(map[recoveryKey]bool), results: make(map[recoveryKey]recoveryResult)}
}

func (r *BasisRecovery) lookup(k recoveryKey, saved Position) Position {
	if r == nil {
		return saved
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	if result, ok := r.results[k]; ok && (result.expires.IsZero() || time.Now().Before(result.expires)) {
		p := result.position
		if p.RealizedBasisQuality == statusComplete {
			saved.KnownRealizedSubtotalUsdlRaw = p.KnownRealizedSubtotalUsdlRaw
			saved.RealizedBasisQuality = statusComplete
		}
		saved.basisReason = p.basisReason
		return saved
	}
	saved.basisReason = "history_recovery_pending"
	if len(r.pending) < 2 && !r.pending[k] && r.ctx.Err() == nil {
		r.pending[k] = true
		go r.run(k, saved)
	}
	return saved
}

func (r *BasisRecovery) run(k recoveryKey, saved Position) {
	start := time.Now()
	p, pages, err := r.replay(k)
	if err != nil {
		r.mu.Lock()
		delete(r.pending, k)
		r.mu.Unlock()
		slog.WarnContext(r.ctx, "portfolio history replay deferred", "pages", pages)
		return
	}
	// A missing prefix, an unresolved sale, or a different residual cost
	// cannot justify replacing even one amount in a saved position.
	if p.RealizedBasisQuality != statusComplete || p.basisReason != "" || p.BalanceRaw != k.balance || p.KnownQuantityRaw != saved.KnownQuantityRaw || p.KnownRemainingCostUsdlRaw != saved.KnownRemainingCostUsdlRaw {
		p.RealizedBasisQuality = statusPartial
		if p.basisReason == "" {
			p.basisReason = missingHistory
		}
	}
	result := recoveryResult{position: p}
	if p.RealizedBasisQuality != statusComplete {
		// Missing evidence may arrive on the next indexed block.
		result.expires = time.Now().Add(time.Second)
	}
	r.mu.Lock()
	delete(r.pending, k)
	if len(r.results) >= 4096 {
		for key := range r.results {
			delete(r.results, key)
			break
		}
	}
	r.results[k] = result
	r.mu.Unlock()
	slog.InfoContext(r.ctx, "portfolio history replay finished", "pages", pages, "quality", p.RealizedBasisQuality, "duration_ms", time.Since(start).Milliseconds())
}

func (r *BasisRecovery) replay(k recoveryKey) (Position, int, error) {
	var p Position
	var height, txIndex, logIndex int64 = -1, -1, -1
	var sold bool
	for pages := 1; ; pages++ {
		ctx, cancel := context.WithTimeout(r.ctx, time.Second)
		var moves []byte
		var n int
		var sale bool
		var delta string
		err := r.pool.QueryRow(ctx, recoveryPage, k.wallet, k.token, settlement.NativeExecution, settlement.Module, k.pool, k.height, height, txIndex, logIndex).Scan(&moves, &n, &height, &txIndex, &logIndex, &sale, &delta)
		cancel()
		if err != nil {
			return p, pages, err
		}
		sold = sold || sale
		if n > 0 {
			balance, err := number(delta, true, 156)
			if err != nil {
				return p, pages, err
			}
			if p.PositionID != "" {
				before, err := uint256(p.BalanceRaw)
				if err != nil {
					return p, pages, err
				}
				balance.Add(balance, before)
			}
			if balance.Sign() < 0 {
				return Position{}, pages, nil
			}
			p, err = readTransferBasis(Holding{Token: k.token, Balance: balance.String()}, k.wallet, p, moves)
			if err != nil {
				return p, pages, err
			}
			if p.RealizedBasisQuality == statusPartial {
				return p, pages, nil
			}
		}
		if n < 64 {
			if !sold {
				return Position{}, pages, nil
			}
			return p, pages, nil
		}
	}
}

// Keyset pages use independent read-only statements. Test uniqueness
// against the entire transaction even at a page boundary.
const recoveryPage = `WITH positions AS (SELECT $5::text pool), page AS MATERIALIZED (
 SELECT m.*,(SELECT count(*) FROM indexer.indexer_token_transfers_v1 d
 WHERE d.chain_id=m.chain_id AND d.transaction_hash=m.transaction_hash AND d.token=m.token
 AND d.from_address=m.from_address AND d.to_address=m.to_address AND d.amount_raw=m.amount_raw) copies
 FROM indexer.indexer_token_transfers_v1 m
 WHERE chain_id=125 AND token=$2 AND (to_address=$1 OR from_address=$1)
 AND from_address<>to_address AND height<=$6::text::bigint
 AND (height,transaction_index,log_index)>($7,$8,$9)
 ORDER BY height,transaction_index,log_index LIMIT 64
 )
 SELECT jsonb_agg(jsonb_build_object('quantity',t.amount_raw::text,'incoming',t.to_address=$1,
 'quote',matched.amount,'ambiguous',matched.amount IS NULL AND
 (t.to_address=positions.pool OR t.from_address=positions.pool OR EXISTS (
 SELECT 1 FROM indexer.indexer_accounting_fills_v1 a
 WHERE a.chain_id=t.chain_id AND a.transaction_hash=t.transaction_hash AND a.pool_address=positions.pool OFFSET 0
 ))) ORDER BY height,transaction_index,log_index),
 count(*),coalesce(max(height),0),coalesce((array_agg(transaction_index ORDER BY height DESC,transaction_index DESC,log_index DESC))[1],0),
 coalesce((array_agg(log_index ORDER BY height DESC,transaction_index DESC,log_index DESC))[1],0),
 coalesce(bool_or(t.from_address=$1 AND matched.amount IS NOT NULL),false),
 coalesce(sum(CASE WHEN t.to_address=$1 THEN t.amount_raw::numeric ELSE -t.amount_raw::numeric END),0)::text
 FROM page t CROSS JOIN positions ` + settlementJoin

const (
	missingHistory   = "source_history_unavailable"
	externalTransfer = "external_transfer_basis_unknown"
)

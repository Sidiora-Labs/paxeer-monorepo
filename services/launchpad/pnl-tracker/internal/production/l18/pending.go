package l18

import (
	"context"
	"strconv"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"
)

const rewardWalkPace = 5 * time.Second

// ReconcileRewardsPaced is the background-worker entry point. Direct callers
// keep using ReconcileRewards so bootstrap and focused reconciliation remain
// eager. Once a program is ready, idle ticks perform only a lock-free read.
func (l *Ledger) ReconcileRewardsPaced(ctx context.Context, p Program) (installed, ready bool, err error) {
	key := rewardPaceKey{program: p.ID, version: p.Version}
	now := time.Now()
	pacer := l.rewardPace
	if pacer == nil {
		return l.ReconcileRewards(ctx, p)
	}
	pacer.mu.Lock()
	lock := pacer.locks[key]
	if lock == nil {
		lock = new(sync.Mutex)
		pacer.locks[key] = lock
	}
	next, paced := pacer.pace[key]
	pacer.mu.Unlock()
	lock.Lock()
	defer lock.Unlock()

	// Another caller may have completed the pass while this call waited.
	pacer.mu.Lock()
	next, paced = pacer.pace[key]
	pacer.mu.Unlock()
	now = time.Now()

	if !paced || !now.Before(next) {
		installed, ready, err = l.ReconcileRewards(ctx, p)
		if err == nil && installed && ready {
			pacer.mu.Lock()
			pacer.pace[key] = time.Now().Add(rewardWalkPace)
			pacer.mu.Unlock()
		}
		return installed, ready, err
	}

	// A fill staged by the realtime consumer must bypass the five-second walk
	// pace so it can be consumed on the next background tick.
	var queued bool
	err = l.pool.QueryRow(ctx, `SELECT EXISTS(
 SELECT 1 FROM pnl.l18_reward_pending
 WHERE program=$1 AND version=$2 AND kind='fill'
)`, p.ID, p.Version).Scan(&queued)
	if err != nil {
		return false, false, err
	}
	if !queued {
		return true, true, nil
	}
	installed, ready, err = l.ReconcileRewards(ctx, p)
	if err == nil && installed && ready {
		pacer.mu.Lock()
		pacer.pace[key] = time.Now().Add(rewardWalkPace)
		pacer.mu.Unlock()
	}
	return installed, ready, err
}

// Migration and role grants may arrive after the binary, in separate commits.
func pendingInstalled(ctx context.Context, tx pgx.Tx) (bool, error) {
	var installed bool
	err := tx.QueryRow(ctx, `SELECT coalesce(has_table_privilege(to_regclass('pnl.l18_reward_pending'),'DELETE')
 AND has_table_privilege(to_regclass('pnl.l18_reward_cursor'),'UPDATE'),false)`).Scan(&installed)
	return installed, err
}

// ReconcileRewards advances one page in the same transaction as the work it
// creates. Source IDs are immutable but not chronological. Wrap even after
// bootstrap to discover late inserts, missing publications and late bindings.
// Keep a separate retry position so pricing repairs need not wait for a wrap.
// Realtime inventory delivery stages a fill row before this walk, so unpriced
// buys are discovered from that queue instead of rescanning fill JSON.
func (l *Ledger) ReconcileRewards(ctx context.Context, p Program) (installed, ready bool, err error) {
	tx, err := l.begin(ctx)
	if err != nil {
		return false, false, err
	}
	defer tx.Rollback(ctx)
	installed, err = pendingInstalled(ctx, tx)
	if err != nil || !installed {
		return installed, false, err
	}
	_, err = tx.Exec(ctx, `INSERT INTO pnl.l18_reward_cursor(program,version) VALUES($1,$2) ON CONFLICT DO NOTHING`, p.ID, p.Version)
	if err != nil {
		return true, false, err
	}
	var last, retry string
	err = tx.QueryRow(ctx, `SELECT last_source,last_deferred,ready FROM pnl.l18_reward_cursor
 WHERE program=$1 AND version=$2 FOR UPDATE`, p.ID, p.Version).Scan(&last, &retry, &ready)
	if err != nil {
		return true, false, err
	}
	size := 2000
	if ready {
		size = 128
	}
	var ids, deferred []string
	err = tx.QueryRow(ctx, `SELECT ARRAY(SELECT source_fill_id FROM indexer.indexer_accounting_fills_v1
 WHERE source_fill_id>$1 ORDER BY source_fill_id LIMIT $2),
 ARRAY(SELECT source_id FROM pnl.l18_reward_pending WHERE program=$3 AND version=$4
 AND kind='cashback' AND unpriced AND source_id>$5 ORDER BY source_id LIMIT 128)`, last, size, p.ID, p.Version, retry).Scan(&ids, &deferred)
	if err != nil {
		return true, false, err
	}
	last, retry = "", ""
	if len(ids) == size {
		last = ids[size-1]
	} else {
		ready = true
	}
	if len(deferred) == 128 {
		retry = deferred[127]
	}
	// The cursor row serializes workers. A failed projection rolls back
	// this dequeue along with the page advance.
	var incoming []string
	err = tx.QueryRow(ctx, `WITH live AS (
 DELETE FROM pnl.l18_reward_pending WHERE program=$1 AND version=$2 AND kind='fill'
 AND work_key IN (SELECT work_key FROM pnl.l18_reward_pending
 WHERE program=$1 AND version=$2 AND kind='fill' ORDER BY work_key LIMIT 512)
 RETURNING source_id
 ) SELECT ARRAY(SELECT source_id FROM live)`, p.ID, p.Version).Scan(&incoming)
	if err != nil {
		return true, false, err
	}
	ids = append(ids, incoming...)
	if len(ids)+len(deferred) > 0 {
		if err = projectRewards(ctx, tx, p, append(ids, deferred...)); err != nil {
			return true, false, err
		}
	}
	_, err = tx.Exec(ctx, `UPDATE pnl.l18_reward_cursor SET last_source=$3,last_deferred=$4,ready=$5
 WHERE program=$1 AND version=$2
 AND (last_source,last_deferred,ready) IS DISTINCT FROM ($3,$4,$5)`, p.ID, p.Version, last, retry, ready)
	if err != nil {
		return true, false, err
	}
	return true, ready, tx.Commit(ctx)
}

func projectRewards(ctx context.Context, tx pgx.Tx, p Program, ids []string) error {
	start, end := p.ReferralWindow()
	// A disabled or unconfigured cashback window is empty.
	low, high := p.CashbackStartHeight, p.CashbackEndHeight
	if high == "" {
		high = "9223372036854775807"
	}
	if p.CashbackBPS == 0 || low == "" {
		low, high = "1", "0"
	}
	_, err := tx.Exec(ctx, `WITH fills AS MATERIALIZED (
 SELECT source_fill_id, payload->'attribution'->>'trader' trader,
 (payload->'position'->>'height')::numeric height,
 (payload->'position'->>'transactionIndex')::bigint tx_index,
 transaction_hash,log_index,(payload->>'blockTimestampSeconds')::bigint stamp,
 (payload->>'side'='buy' AND payload->>'inputDerivationQuality' IN ('receipt_incomplete','abi_unqualified','legacy_unavailable')
 AND payload->>'pricedInputRaw' IS NULL AND payload->>'ammInputAfterFeeRaw' IS NULL) IS TRUE unpriced
 FROM indexer.indexer_accounting_fills_v1 WHERE source_fill_id=ANY($1::text[])
 AND payload->'provenance'->>'deploymentId'=$2
 AND payload->'attribution'->>'trader' IS NOT NULL
 AND payload->'attribution'->>'quality' IN ('exact_receipt','qualified_calldata')
), first_trade AS (
 SELECT DISTINCT ON (f.trader) f.* FROM fills f
 JOIN pnl.l18_bindings b ON b.campaign=$3 AND b.policy_version=$4 AND b.beneficiary=f.trader
 AND b.attribution='referred' AND f.stamp>=b.consent_at
 WHERE f.height BETWEEN $5::numeric AND $6::numeric
 ORDER BY f.trader,f.height,f.tx_index,f.log_index
)
INSERT INTO pnl.l18_reward_pending AS q
 (program,version,kind,work_key,source_id,trader,height,tx_index,tx_hash,log_index,unpriced)
 SELECT $3,$4,'cashback','125:'||transaction_hash||':'||log_index,source_fill_id,trader,height,tx_index,transaction_hash,log_index,unpriced
 FROM fills f WHERE height BETWEEN $7::numeric AND $8::numeric
 AND NOT EXISTS (SELECT FROM pnl.l18_awards a WHERE a.program=$3 AND a.version=$4 AND a.kind='cashback'
 AND a.provenance='125:'||f.transaction_hash||':'||f.log_index)
 UNION ALL
 SELECT $3,$4,'referral',trader,source_fill_id,trader,height,tx_index,transaction_hash,log_index,false
 FROM first_trade f WHERE NOT EXISTS (SELECT FROM pnl.l18_awards a WHERE a.program=$3 AND a.version=$4
 AND a.kind='referral' AND a.referred=f.trader)
 ON CONFLICT (program,version,kind,work_key) DO UPDATE SET
 (source_id,height,tx_index,tx_hash,log_index,unpriced)=
 (excluded.source_id,excluded.height,excluded.tx_index,excluded.tx_hash,excluded.log_index,excluded.unpriced)
 WHERE q.unpriced<>excluded.unpriced OR
 (excluded.height,excluded.tx_index,excluded.log_index)<(q.height,q.tx_index,q.log_index)`,
		ids, p.DeploymentID, p.ID, p.Version, strconv.FormatUint(start, 10), strconv.FormatUint(end, 10), low, high)
	return err
}

func finishReward(ctx context.Context, tx pgx.Tx, a Award) error {
	installed, err := pendingInstalled(ctx, tx)
	if err != nil || !installed {
		return err
	}
	key := a.Provenance
	if a.Kind == sourceReferral {
		key = a.Referred
	}
	_, err = tx.Exec(ctx, `DELETE FROM pnl.l18_reward_pending WHERE program=$1 AND version=$2 AND kind=$3 AND work_key=$4`, a.Program, a.Version, a.Kind, key)
	return err
}

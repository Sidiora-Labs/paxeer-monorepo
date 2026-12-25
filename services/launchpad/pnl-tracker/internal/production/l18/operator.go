package l18

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math/big"
	"os"
	"path/filepath"
	"sync"
	"sync/atomic"
	"syscall"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
)

// OperatorBatch is an operator-owned, read-only document. Only hashes cross this
// boundary. The custody signer retains the signed transactions and keys.
type OperatorBatch struct {
	Reserves []Reserve `json:"reserves,omitempty"`
	Funding  []Funding `json:"funding"`
	Intents  []struct {
		Request string `json:"request"`
		Award   string `json:"award"`
		TxHash  string `json:"txHash"`
		Reason  string `json:"reason"`
	} `json:"intents"`
}

type OperatorFeed struct {
	mu       sync.Mutex
	now      func() time.Time
	state    atomic.Pointer[reserveState]
	reserves []Reserve
	path     string
	document []byte
	actor    Actor
	applied  [32]byte
	previous os.FileInfo
	service  *SettlementService
}

func (s *SettlementService) OperatorFeed(path, operator, retryOperator string) (*OperatorFeed, error) {
	if !filepath.IsAbs(path) {
		return nil, ErrInvalid
	}
	feed, err := s.newFeed(path, operator, retryOperator)
	if err == nil {
		s.ledger.operator = feed
	}
	return feed, err
}

func (s *SettlementService) DocumentFeed(raw []byte, operator, retryOperator string) (*OperatorFeed, error) {
	batch, err := decodeBatch(raw)
	if err != nil {
		return nil, err
	}
	feed, err := s.newFeed("", operator, retryOperator)
	if err != nil {
		return nil, err
	}
	feed.document = bytes.Clone(raw)
	s.ledger.operator = nil
	if len(batch.Reserves) > 0 {
		s.ledger.operator = feed
	}
	return feed, nil
}

func (s *SettlementService) newFeed(path, operator, retryOperator string) (*OperatorFeed, error) {
	who, e := wallet(operator)
	if e != nil || (retryOperator != "" && retryOperator != who) {
		return nil, ErrInvalid
	}
	return &OperatorFeed{now: time.Now, path: path, actor: Actor{Wallet: who, Roles: map[string]bool{"reward-settlement": true, "reward-retry": retryOperator == who}}, service: s}, nil
}

func (f *OperatorFeed) RunOnce(ctx context.Context) (err error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	defer func() {
		if err != nil {
			f.state.Store(nil)
			f.applied = [32]byte{}
			f.previous = nil
			f.service.ledger.admitted.Store(nil)
		}
	}()

	if f.document != nil {
		if f.applied != ([32]byte{}) {
			return f.rollover(ctx)
		}
		return f.apply(ctx, f.document)
	}
	// A FIFO must never block settlement of earlier attempts.
	file, e := os.OpenFile(f.path, os.O_RDONLY|syscall.O_NONBLOCK, 0)
	if e != nil {
		return e
	}
	defer file.Close()
	info, e := file.Stat()
	if e != nil {
		return e
	}
	if !info.Mode().IsRegular() || info.Mode().Perm()&0022 != 0 {
		return ErrUnauthorized
	}

	if info.Size() > limit {
		return ErrInvalid
	}
	if last := f.previous; last != nil && os.SameFile(last, info) && last.Size() == info.Size() && last.ModTime() == info.ModTime() && f.applied != ([32]byte{}) {
		return f.rollover(ctx)
	}
	raw, e := io.ReadAll(io.LimitReader(file, limit+1))
	if e != nil {
		return e
	}
	f.previous = info
	return f.apply(ctx, raw)
}

const limit = 1 << 20

// Keep even a draw with 78-digit contributions from every source within
// the PostgreSQL unique index tuple limit on l18_funding.proof.
const maxReserves = 16

func decodeBatch(raw []byte) (*OperatorBatch, error) {
	var batch *OperatorBatch
	d := json.NewDecoder(bytes.NewReader(raw))
	d.DisallowUnknownFields()
	if len(raw) > limit || !utf8.Valid(raw) || d.Decode(&batch) != nil || batch == nil || d.Decode(new(any)) != io.EOF || len(batch.Funding)+len(batch.Intents)+len(batch.Reserves) > 64 || len(batch.Reserves) > maxReserves {
		return nil, ErrInvalid
	}
	return batch, nil
}

// A split reserves the original proof in the inbox and stores one distinct
// allocation per programme. Only the aggregate can match the chain receipt.
func (f *OperatorFeed) verifySplit(ctx context.Context, group []Funding) error {
	transfer := group[0]
	first, err := f.service.authority.Program(transfer.Program, transfer.Version)
	if err != nil {
		return err
	}
	total := new(big.Int)
	seen := make(map[[2]string]bool, len(group))
	for _, part := range group {
		id := [2]string{part.Program, part.Version}
		n, err := amount(part.FundedRaw)
		if err != nil || n.Sign() == 0 || seen[id] {
			return ErrInvalid
		}
		seen[id] = true
		p, err := f.service.authority.Program(part.Program, part.Version)
		if err != nil {
			return err
		}
		if part.Day != transfer.Day || part.Treasury != transfer.Treasury || part.Asset != transfer.Asset || part.Adapter != transfer.Adapter ||
			p.Custody != first.Custody || p.AdapterCodeHash != first.AdapterCodeHash || !p.matchesFunding(part) {
			return ErrConflict
		}
		total.Add(total, n)
	}
	transfer.FundedRaw = total.String()
	return f.service.ledger.verifyFunding(ctx, &transfer)
}

func (f *OperatorFeed) apply(ctx context.Context, raw []byte) error {
	digest := sha256.Sum256(raw)
	if digest == f.applied {
		return f.rollover(ctx)
	}
	batch, e := decodeBatch(raw)
	if e != nil {
		return e
	}
	// Verify dated proofs before taking locks. Commit the whole file together so
	// an invalid later record can never leave a prepared payout behind.
	active := make(map[string]bool)
	verified := make(map[Funding]bool, len(batch.Funding))
	groups := map[string][]Funding{}
	for _, v := range batch.Funding {
		groups[v.Proof] = append(groups[v.Proof], v)
	}
	seen := make(map[string]bool)
	for _, r := range batch.Reserves {
		if seen[r.Proof] || groups[r.Proof] != nil {
			return ErrConflict
		}
		seen[r.Proof] = true
	}
	for _, group := range groups {
		if len(group) > 1 {
			if err := f.verifySplit(ctx, group); err != nil {
				return fmt.Errorf("split funding: %w", err)
			}
		}
	}
	for i := range batch.Funding {
		proof := &batch.Funding[i]
		if len(groups[proof.Proof]) > 1 {
			proof.Proof += ":" + fingerprint([]string{proof.Program, proof.Version})
		} else if e = f.service.ledger.verifyFunding(ctx, proof); e != nil {
			return fmt.Errorf("funding %d: %w", i, e)
		}
		program, err := f.service.authority.Program(proof.Program, proof.Version)
		if err != nil {
			return err
		}
		verified[*proof] = true
		active[proof.Program] = true
		if program.CashbackBPS > 0 && program.CashbackStartHeight != "" {
			active[""] = true
		}
	}
	for i, v := range batch.Intents {
		if e = validateIntent(f.actor, v.Request, v.Award, v.TxHash, v.Reason); e != nil {
			return fmt.Errorf("intent %d: %w", i, e)
		}
	}
	tx, e := f.service.ledger.begin(ctx)
	if e != nil {
		return e
	}
	defer tx.Rollback(ctx)
	// Keep the transaction private to this pass. Readers share only the admission pointer.
	ledger := *f.service.ledger
	ledger.batch = &payoutBatch{tx: tx, verified: verified}
	service := *f.service
	service.ledger = &ledger
	for proof, group := range groups {
		if len(group) > 1 {
			if _, e = inbox(ctx, tx, "fund:"+proof, group); e != nil {
				return e
			}
		}
	}
	for i, v := range batch.Funding {
		if e = ledger.Fund(ctx, v); e != nil {
			return fmt.Errorf("funding %d: %w", i, e)
		}
	}
	state, e := f.allocate(ctx, &ledger, batch.Reserves, active)
	if e != nil {
		return fmt.Errorf("reserve: %w", e)
	}
	for i, v := range batch.Intents {
		if e = service.RegisterIntent(ctx, f.actor, v.Request, v.Award, v.TxHash, v.Reason); e != nil {
			return fmt.Errorf("intent %d: %w", i, e)
		}
	}
	if e = tx.Commit(ctx); e != nil {
		return e
	}
	f.service.ledger.admitted.Store(&active)
	f.applied = digest
	f.reserves = batch.Reserves
	f.publish(ctx, state)
	return nil
}

// ReconcilePage rotates past unresolved attempts so one missing receipt cannot
// starve later awards. Each award has its own transaction and timeout.
func (s *SettlementService) ReconcilePage(ctx context.Context, after string) (string, error) {
	// The legacy path trusts a direct transfer. RewardPayout also requires Paid.
	if s.ledger.contractLane {
		return after, nil
	}
	tx, e := s.ledger.begin(ctx)
	if e != nil {
		return after, e
	}
	defer tx.Rollback(ctx)
	// Fetch the immutable evidence for a bounded page in one guarded read.
	// The attempt primary key orders the cursor, including on a deep page.
	rows, e := tx.Query(ctx, `SELECT page.award_id,a.program,a.version,p.beneficiary,p.raw::text,p.tx_hash,p.state,p.attempt
 FROM (SELECT DISTINCT award_id FROM l18_payout_attempts
       WHERE state IN ('prepared','pending_investigation') AND award_id>$1
       ORDER BY award_id LIMIT 32) page
 JOIN l18_awards a ON a.identity=page.award_id
 CROSS JOIN LATERAL (SELECT beneficiary,raw,tx_hash,state,attempt FROM l18_payout_attempts
       WHERE award_id=page.award_id ORDER BY attempt DESC LIMIT 1) p
 ORDER BY page.award_id`, after)
	if e != nil {
		return after, e
	}
	attempts, e := pgx.CollectRows(rows, pgx.RowToStructByPos[payoutAttempt])
	if e != nil {
		return after, e
	}
	if e = tx.Commit(ctx); e != nil {
		return after, e
	}
	var result error
	for _, a := range attempts {
		if ctx.Err() != nil {
			return after, ctx.Err()
		}
		bounded, cancel := context.WithTimeout(ctx, 3*time.Second)
		worker := *s
		worker.prefetched = &a
		state, err := worker.Reconcile(bounded, a.ID)
		cancel()
		after = a.ID
		if err != nil && !(state == statusPendingInvestigation && errors.Is(err, ErrUnavailable)) {
			result = errors.Join(result, fmt.Errorf("reconcile %s: %w", a.ID, err))
		}
	}
	if len(attempts) < 32 {
		after = ""
	}
	return after, result
}

type PayoutSummary struct {
	PayoutDueAt      int64      `json:"payoutDueAt,omitempty"`
	AccruedRaw       string     `json:"accruedRaw"`
	LastPaidTx       string     `json:"lastPaidTx,omitempty"`
	FundedRaw        string     `json:"fundedRaw"`
	PendingReviewRaw string     `json:"pendingReviewRaw"`
	PaidRaw          string     `json:"paidRaw"`
	LastPaidRaw      *string    `json:"lastPaidRaw"`
	Settlement       Capability `json:"settlement"`
}

// Use posting sequence, never award ID or intent creation time, for the
// most recent ledger payout. The scope includes all pages for this wallet.
func (l *Ledger) summary(ctx context.Context, tx pgx.Tx, who, kind, campaign string) (PayoutSummary, error) {
	v := PayoutSummary{Settlement: RewardSettlementCapability()}
	e := tx.QueryRow(ctx, `WITH wallet AS MATERIALIZED (
 SELECT a.status,a.eligible,a.payable,a.day,e.sequence,e.provenance
 FROM l18_awards a LEFT JOIN l18_entries e ON e.identity=a.identity AND e.credit_account='settled:'||a.beneficiary
 WHERE a.beneficiary=$1 AND a.kind=$2 AND ($3='' OR a.program=$3) AND a.asset=$4
 ), last_payment AS (
 SELECT sum(payable)::text AS raw,split_part(provenance,':',2) AS hash FROM wallet
 WHERE sequence IS NOT NULL AND status='paid' GROUP BY provenance ORDER BY max(sequence) DESC LIMIT 1
 )
 SELECT COALESCE(sum(eligible),0)::text,
 COALESCE(sum(payable) FILTER (WHERE status='funded'),0)::text,
 COALESCE(sum(payable) FILTER (WHERE status IN ('pending_review','pending_investigation')),0)::text,
 COALESCE(sum(payable) FILTER (WHERE status='paid'),0)::text,
 (SELECT raw FROM last_payment), COALESCE((SELECT hash FROM last_payment),''),
 COALESCE((min(day) FILTER (WHERE status='funded' AND payable>0) - date '1970-01-01' + 1)::bigint * 86400,0)
 FROM wallet`, who, kind, campaign, USDL).Scan(&v.AccruedRaw, &v.FundedRaw, &v.PendingReviewRaw, &v.PaidRaw, &v.LastPaidRaw, &v.LastPaidTx, &v.PayoutDueAt)
	if e != nil {
		return v, e
	}
	if !l.dispatch {
		v.PayoutDueAt = 0
	}
	if l.contractLane && !l.dispatch {
		v.Settlement = Capability{Reason: payoutPaused, Strategy: payoutAdapter, DeploymentVersion: ManifestDigest}
		return v, nil
	}
	if l.dispatch {
		// The dispatcher has no reason to report while nothing is payable, so a day
		// without a reserve is read here. Cashback is asked for without a campaign.
		program := campaign
		if program == "" {
			program = kind
		}
		var reason string
		var reserved bool
		if e = tx.QueryRow(ctx, `SELECT reason, EXISTS(SELECT 1 FROM l18_funding
 WHERE program=$1 AND asset=$2 AND day=(now() AT TIME ZONE 'UTC')::date AND funded>0)
 FROM l18_dispatch WHERE singleton`, program, USDL).Scan(&reason, &reserved); e != nil {
			return v, e
		}
		if reason != "" && reason != payoutEmpty && reason != payoutLimited {
			reason = payoutPaused
		}
		if reason == "" && !reserved {
			reason = payoutEmpty
		}
		v.Settlement = Capability{Available: reason == "", Strategy: payoutAdapter, Reason: reason, DeploymentVersion: ManifestDigest}
		return v, nil
	}
	if active := l.admitted.Load(); active != nil && (*active)[campaign] {
		v.Settlement = Capability{Available: true, Strategy: "operator", DeploymentVersion: ManifestDigest}
	}
	return v, e
}

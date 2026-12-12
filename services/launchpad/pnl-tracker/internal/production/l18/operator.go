package l18

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"time"

	"github.com/jackc/pgx/v5"
)

// OperatorBatch is an operator-owned, read-only mount. Only hashes cross this
// boundary. The custody signer retains the signed transactions and keys.
type OperatorBatch struct {
	Funding []Funding `json:"funding"`
	Intents []struct {
		Request string `json:"request"`
		Award   string `json:"award"`
		TxHash  string `json:"txHash"`
		Reason  string `json:"reason"`
	} `json:"intents"`
}

type OperatorFeed struct {
	path    string
	actor   Actor
	applied [32]byte
	service *SettlementService
}

func (s *SettlementService) OperatorFeed(path, operator, retryOperator string) (*OperatorFeed, error) {
	who, e := wallet(operator)
	if e != nil || !filepath.IsAbs(path) || (retryOperator != "" && retryOperator != who) {
		return nil, ErrInvalid
	}
	return &OperatorFeed{path: path, actor: Actor{Wallet: who, Roles: map[string]bool{"reward-settlement": true, "reward-retry": retryOperator == who}}, service: s}, nil
}

func (f *OperatorFeed) RunOnce(ctx context.Context) (err error) {
	defer func() {
		if err != nil {
			f.applied = [32]byte{}
			f.service.ledger.admitted.Store(nil)
		}
	}()

	file, e := os.Open(f.path)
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
	const limit = 1 << 20
	raw, e := io.ReadAll(io.LimitReader(file, limit+1))
	if e != nil {
		return e
	}
	digest := sha256.Sum256(raw)
	if digest == f.applied {
		return nil
	}
	var batch OperatorBatch
	d := json.NewDecoder(bytes.NewReader(raw))
	d.DisallowUnknownFields()
	if len(raw) > limit || d.Decode(&batch) != nil || d.Decode(new(any)) != io.EOF || len(batch.Funding)+len(batch.Intents) > 64 {
		return ErrInvalid
	}
	var result error
	for i, v := range batch.Funding {
		if e = f.service.ledger.Fund(ctx, v); e != nil {
			result = errors.Join(result, fmt.Errorf("funding %d: %w", i, e))
		}
	}
	for i, v := range batch.Intents {
		if e = f.service.RegisterIntent(ctx, f.actor, v.Request, v.Award, v.TxHash, v.Reason); e != nil {
			result = errors.Join(result, fmt.Errorf("intent %d: %w", i, e))
		}
	}
	if result == nil {
		active := make(map[string]bool)
		for _, proof := range batch.Funding {
			active[proof.Program] = true
			program, _ := f.service.authority.Program(proof.Program, proof.Version)
			if program.CashbackBPS > 0 && program.CashbackStartHeight != "" {
				active[""] = true // The cashback dashboard combines campaigns.
			}
		}
		f.service.ledger.admitted.Store(&active)
		f.applied = digest
	}
	return result
}

// ReconcilePage rotates past unresolved attempts so one missing receipt cannot
// starve later awards. Each award has its own transaction and timeout.
func (s *SettlementService) ReconcilePage(ctx context.Context, after string) (string, error) {
	tx, e := s.ledger.begin(ctx)
	if e != nil {
		return after, e
	}
	defer tx.Rollback(ctx)
	rows, e := tx.Query(ctx, `SELECT DISTINCT award_id FROM l18_payout_attempts WHERE state IN ('prepared','pending_investigation') AND award_id>$1 ORDER BY award_id LIMIT 32`, after)
	if e != nil {
		return after, e
	}
	ids, e := pgx.CollectRows(rows, pgx.RowTo[string])
	if e != nil {
		return after, e
	}
	if e = tx.Commit(ctx); e != nil {
		return after, e
	}
	var result error
	for _, id := range ids {
		if ctx.Err() != nil {
			return after, ctx.Err()
		}
		bounded, cancel := context.WithTimeout(ctx, 3*time.Second)
		state, err := s.Reconcile(bounded, id)
		cancel()
		after = id
		if err != nil && !(state == statusPendingInvestigation && errors.Is(err, ErrUnavailable)) {
			result = errors.Join(result, fmt.Errorf("reconcile %s: %w", id, err))
		}
	}
	if len(ids) < 32 {
		after = ""
	}
	return after, result
}

type PayoutSummary struct {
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
	e := tx.QueryRow(ctx, `SELECT
 COALESCE(sum(a.payable) FILTER (WHERE a.status='funded'),0)::text,
 COALESCE(sum(a.payable) FILTER (WHERE a.status IN ('pending_review','pending_investigation')),0)::text,
 COALESCE(sum(a.payable) FILTER (WHERE a.status='paid'),0)::text,
 (array_agg(a.payable::text ORDER BY e.sequence DESC) FILTER (WHERE e.sequence IS NOT NULL AND a.status='paid'))[1]
 FROM l18_awards a LEFT JOIN l18_entries e ON e.identity=a.identity AND e.credit_account='settled:'||a.beneficiary
 WHERE a.beneficiary=$1 AND a.kind=$2 AND ($3='' OR a.program=$3) AND a.asset=$4`, who, kind, campaign, USDL).Scan(&v.FundedRaw, &v.PendingReviewRaw, &v.PaidRaw, &v.LastPaidRaw)
	if active := l.admitted.Load(); active != nil && (*active)[campaign] {
		v.Settlement = Capability{Available: true, Strategy: "operator", DeploymentVersion: ManifestDigest}
	}
	return v, e
}

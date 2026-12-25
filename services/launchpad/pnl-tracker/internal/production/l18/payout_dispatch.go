package l18

import (
	"context"
	"errors"
	"math/big"
	"strings"
	"time"

	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/common/hexutil"
	"github.com/ethereum/go-ethereum/crypto"
	"github.com/jackc/pgx/v5"
)

type candidateKey struct {
	day          uint32
	kind, wallet string
}

type payoutMember struct{ id, raw string }
type payoutGroup struct {
	instruction
	members []payoutMember
	frozen  bool
}
type frozenBatch struct {
	digest string
	groups []payoutGroup
}

func (b frozenBatch) calldata() ([]byte, error) {
	items := make([]instruction, len(b.groups))
	for k, g := range b.groups {
		items[k] = g.instruction
	}
	return payABI.Pack("pay", items)
}

// Limit groups, never members. One item spans all programme versions and
// campaigns for the same wallet, kind and UTC earning day.
const candidatesSQL = `WITH candidates AS MATERIALIZED (
 SELECT day,kind,beneficiary FROM l18_awards
 WHERE status='funded' AND day<date '1970-01-01'+$1::integer AND day>date '1970-01-01'
 AND (day,kind,beneficiary)>(date '1970-01-01'+$4::integer,$5,$6)
 AND asset=$2 AND payable>0 AND kind IN ('cashback','referral')
 GROUP BY day,kind,beneficiary ORDER BY day,kind,beneficiary LIMIT 1000
)
SELECT a.day-date '1970-01-01',a.kind,a.beneficiary,a.identity,a.payable::text,
 EXISTS(SELECT 1 FROM l18_batch_items i WHERE i.programme=CASE a.kind WHEN 'cashback' THEN 0 ELSE 1 END AND i.period=a.day-date '1970-01-01' AND i.wallet=a.beneficiary),
 f.adapter=$3 AND NOT EXISTS(SELECT 1 FROM l18_payout_attempts p WHERE p.award_id=a.identity AND p.state<>'included_reverted')
 FROM candidates c JOIN l18_awards a USING(day,kind,beneficiary)
 LEFT JOIN l18_funding f ON (f.program,f.version,f.day,f.asset)=(a.program,a.version,a.day,a.asset)
 WHERE a.status='funded' AND a.asset=$2 AND a.payable>0
 ORDER BY a.day,a.kind,a.beneficiary,a.identity FOR UPDATE OF a`

func (d *Dispatcher) candidates(ctx context.Context, tx pgx.Tx, day uint32) ([]payoutGroup, error) {
	rows, err := tx.Query(ctx, candidatesSQL, day, USDL, payoutAdapter, d.cursor.day, d.cursor.kind, d.cursor.wallet)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var groups []payoutGroup
	for rows.Next() {
		var period uint32
		var kind, wallet string
		var m payoutMember
		var frozen bool
		var valid *bool
		if err = rows.Scan(&period, &kind, &wallet, &m.id, &m.raw, &frozen, &valid); err != nil {
			return nil, err
		}
		if valid == nil || !*valid || !address.MatchString(wallet) || wallet == d.contract || wallet == USDL || common.HexToAddress(wallet) == (common.Address{}) {
			return nil, ErrConflict
		}
		programme := uint8(0)
		if kind == "referral" {
			programme = 1
		}
		target := common.HexToAddress(wallet)
		n := len(groups)
		if n == 0 || groups[n-1].Programme != programme || groups[n-1].Period != period || groups[n-1].Wallet != target {
			groups = append(groups, payoutGroup{instruction: instruction{programme, period, target, new(big.Int)}})
		}
		g := &groups[len(groups)-1]
		value, ok := new(big.Int).SetString(m.raw, 10)
		if !ok || value.Sign() <= 0 {
			return nil, ErrConflict
		}
		g.frozen = frozen
		g.Amount.Add(g.Amount, value)
		g.members = append(g.members, m)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	// Rotate past an entire page of over-cap or already frozen groups.
	// Reset on a short page or process restart, never split a group.
	d.cursor = candidateKey{}
	if len(groups) == 1000 {
		last := groups[len(groups)-1]
		kind := "cashback"
		if last.Programme == 1 {
			kind = "referral"
		}
		d.cursor = candidateKey{last.Period, kind, strings.ToLower(last.Wallet.Hex())}
	}
	return groups, nil
}

func (d *Dispatcher) freeze(ctx context.Context, tx pgx.Tx, state chainState) (frozenBatch, string, int, error) {
	var batch frozenBatch
	groups, err := d.candidates(ctx, tx, state.day)
	if err != nil {
		return batch, "", 0, err
	}
	var reason string
	// Keep a single execution-day allowance even when a batch crosses
	// programme or period boundaries. Read each distinct period just once.
	limits, err := d.budgets(ctx, groups, state.balance)
	if err != nil {
		return batch, "", 0, err
	}
	deferred := 0
	for _, g := range groups {
		if len(batch.groups) == 200 {
			d.cursor = candidateKey{}
			break
		}
		if g.frozen {
			deferred++
			reason = "late award"
			continue
		}
		if why := limits[g.scope()].take(g.Amount); why != "" {
			reason = why
			deferred++
			continue
		}
		batch.groups = append(batch.groups, g)
	}
	if len(batch.groups) == 0 {
		return batch, reason, deferred, nil
	}
	data, err := batch.calldata()
	if err != nil {
		return batch, "", 0, err
	}
	batch.digest = crypto.Keccak256Hash(data).Hex()
	if _, err = tx.Exec(ctx, "INSERT INTO l18_batches(digest,contract,signer,chain_id) VALUES($1,$2,$3,$4)", batch.digest, d.contract, d.signer, d.chain); err != nil {
		return batch, "", 0, err
	}
	var writes pgx.Batch
	for k, g := range batch.groups {
		writes.Queue("INSERT INTO l18_batch_items(item_id,batch,position,programme,period,wallet,raw) VALUES($1,$2,$3,$4,$5,$6,$7)", g.id(), batch.digest, k, g.Programme, g.Period, strings.ToLower(g.Wallet.Hex()), g.Amount.String())
		for _, m := range g.members {
			writes.Queue("INSERT INTO l18_batch_members(award_id,item_id,raw) VALUES($1,$2,$3)", m.id, g.id(), m.raw)
		}
	}
	return batch, reason, deferred, tx.SendBatch(ctx, &writes).Close()
}

func (d *Dispatcher) load(ctx context.Context, tx pgx.Tx) (frozenBatch, error) {
	var b frozenBatch
	var contract, signer string
	var chain uint64
	err := tx.QueryRow(ctx, "SELECT digest,contract,signer,chain_id FROM l18_batches WHERE settled_at IS NULL ORDER BY created_at LIMIT 1 FOR UPDATE").Scan(&b.digest, &contract, &signer, &chain)
	if errors.Is(err, pgx.ErrNoRows) {
		return b, nil
	}
	if err != nil {
		return b, err
	}
	if contract != d.contract || signer != d.signer || chain != d.chain {
		return b, ErrConflict
	}
	rows, err := tx.Query(ctx, `SELECT item_id,programme,period,wallet,raw::text FROM l18_batch_items WHERE batch=$1 ORDER BY position`, b.digest)
	if err != nil {
		return b, err
	}
	defer rows.Close()
	for rows.Next() {
		var g payoutGroup
		var id, wallet, raw string
		if err = rows.Scan(&id, &g.Programme, &g.Period, &wallet, &raw); err != nil {
			return b, err
		}
		g.Wallet = common.HexToAddress(wallet)
		g.Amount, _ = new(big.Int).SetString(raw, 10)
		if id != g.id() || g.Amount == nil {
			return b, ErrConflict
		}
		b.groups = append(b.groups, g)
	}
	if err = rows.Err(); err != nil {
		return b, err
	}
	data, err := b.calldata()
	if err != nil || len(b.groups) == 0 || crypto.Keccak256Hash(data).Hex() != b.digest {
		return b, ErrConflict
	}
	return b, nil
}

func recordDispatch(ctx context.Context, tx pgx.Tx, batch, reason string, deferred int, delay time.Duration) error {
	if batch != "" {
		if _, err := tx.Exec(ctx, "UPDATE l18_batches SET reason=$2 WHERE digest=$1", batch, reason); err != nil {
			return err
		}
	}
	_, err := tx.Exec(ctx, `UPDATE l18_dispatch SET reason=$1,deferred=$2,retry_at=clock_timestamp()+$3::bigint*interval '1 millisecond' WHERE singleton`, reason, deferred, delay.Milliseconds())
	if err != nil {
		return err
	}
	return tx.Commit(ctx)
}

// sendRaw retries the immutable signed transaction only for the node's brief
// block-boundary refusal. Provider error text is inspected locally and never
// returned or persisted.
func (d *Dispatcher) sendRaw(ctx context.Context, raw []byte, id string) string {
	encoded := hexutil.Encode(raw)
	waits := [...]time.Duration{300 * time.Millisecond, 600 * time.Millisecond, time.Second}
	for attempt := 0; attempt < 4; attempt++ {
		var sent string
		err := d.client.CallContext(ctx, &sent, "eth_sendRawTransaction", encoded)
		if err == nil && sent == id {
			return "sent"
		}
		if err == nil || !strings.Contains(strings.ToLower(err.Error()), "no block is open") || attempt == len(waits) {
			return "transaction refused"
		}
		timer := time.NewTimer(waits[attempt])
		select {
		case <-ctx.Done():
			if !timer.Stop() {
				select {
				case <-timer.C:
				default:
				}
			}
			return "transaction refused"
		case <-timer.C:
		}
	}
	return "transaction refused"
}

// One outstanding nonce across replicas. Commit the immutable batch, members
// and signed hash before handing bytes to the node. The durable retry time
// covers both ambiguous sends and death immediately before broadcast.
func (d *Dispatcher) RunOnce(ctx context.Context) error {
	ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	tx, err := d.ledger.begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	var deferred int
	err = tx.QueryRow(ctx, "SELECT deferred FROM l18_dispatch WHERE singleton AND retry_at<=clock_timestamp() FOR UPDATE SKIP LOCKED").Scan(&deferred)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil
	}
	if err != nil {
		return err
	}
	batch, err := d.load(ctx, tx)
	if err != nil {
		return err
	}
	stop := func(reason string) error {
		return recordDispatch(ctx, tx, batch.digest, reason, deferred, 30*time.Second)
	}
	var last, priorResult string
	var previous uint64
	if batch.digest != "" {
		var recent bool
		err = tx.QueryRow(ctx, `SELECT tx_hash,nonce,result,submitted_at>clock_timestamp()-interval '15 seconds' FROM l18_batch_sends WHERE batch=$1 ORDER BY submitted_at DESC LIMIT 1`, batch.digest).Scan(&last, &previous, &priorResult, &recent)
		if err != nil && !errors.Is(err, pgx.ErrNoRows) {
			return err
		}
		// A mined payment needs no remaining balance, active signer or new nonce.
		settled, issue, err := d.reconcile(ctx, tx, batch, last)
		if err != nil {
			return err
		}
		if settled {
			return recordDispatch(ctx, tx, batch.digest, "", deferred, 0)
		}
		switch issue {
		case blockIncomplete:
			return recordDispatch(ctx, tx, batch.digest, issue, deferred, 500*time.Millisecond)
		case transactionReverted:
			if priorResult != "reverted" {
				if _, err = tx.Exec(ctx, "UPDATE l18_batch_sends SET result='reverted' WHERE tx_hash=$1", last); err != nil {
					return err
				}
				return stop(issue)
			}
		case "":
			if recent {
				return nil
			}
		default:
			return stop(issue)
		}
	}
	state, err := d.snapshot(ctx)
	if err != nil {
		return stop("deployment unavailable")
	}
	if state.paused {
		return stop(payoutPaused)
	}
	if state.balance.Sign() == 0 {
		return stop(payoutEmpty)
	}
	reason := ""
	if batch.digest == "" {
		batch, reason, deferred, err = d.freeze(ctx, tx, state)
		if err != nil {
			return err
		}
		if batch.digest == "" {
			if reason != "" {
				if d.cursor.day != 0 {
					return recordDispatch(ctx, tx, "", reason, deferred, 0)
				}
				return stop(reason)
			}
			return recordDispatch(ctx, tx, "", "", 0, state.idle)
		}
	}
	var nonce hexutil.Uint64
	if d.client.CallContext(ctx, &nonce, "eth_getTransactionCount", d.signer, "latest") != nil {
		return stop("nonce unavailable")
	}
	if last != "" {
		if uint64(nonce) < previous {
			return stop("nonce behind")
		}
		if uint64(nonce) > previous && priorResult != "reverted" {
			return stop("receipt unavailable")
		}
	}
	data, err := batch.calldata()
	if err != nil {
		return err
	}
	signed, err := d.sign(ctx, data, uint64(nonce))
	if err != nil {
		return stop("transaction refused")
	}
	raw, err := signed.MarshalBinary()
	if err != nil {
		return stop("signing failed")
	}
	id := signed.Hash().Hex()
	if _, err = tx.Exec(ctx, `INSERT INTO l18_batch_sends(tx_hash,batch,nonce) VALUES($1,$2,$3) ON CONFLICT(tx_hash) DO UPDATE SET submitted_at=clock_timestamp(),result='prepared'`, id, batch.digest, uint64(nonce)); err != nil {
		return err
	}
	if err = recordDispatch(ctx, tx, batch.digest, reason, deferred, 0); err != nil {
		return err
	}
	result := d.sendRaw(ctx, raw, id)
	return d.ledger.payoutWrite(ctx, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, "UPDATE l18_batch_sends SET result=$2 WHERE tx_hash=$1", id, result); err != nil {
			return err
		}
		if result != "sent" {
			_, err := tx.Exec(ctx, `UPDATE l18_dispatch SET reason=$1,retry_at=clock_timestamp()+interval '30 seconds' WHERE singleton AND EXISTS(SELECT 1 FROM l18_batches WHERE digest=$2 AND settled_at IS NULL)`, result, batch.digest)
			return err
		}
		return nil
	})
}

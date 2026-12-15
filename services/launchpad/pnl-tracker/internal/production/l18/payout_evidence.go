package l18

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"math/big"
	"strings"

	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/common/hexutil"
	"github.com/ethereum/go-ethereum/core/types"
	"github.com/ethereum/go-ethereum/crypto"
	"github.com/jackc/pgx/v5"
)

var paidTopic = crypto.Keccak256Hash([]byte("Paid(bytes32,uint8,uint32,address,uint256)")).Hex()
var usdlTransferTopic = crypto.Keccak256Hash([]byte("Transfer(address,address,uint256)")).Hex()

// Search for the original Paid by wallet and permanent item identity, even
// when the latest transaction emitted Skipped. Bound each lookup to one
// wallet, one canonical block key and one transaction respectively.
const evidenceSQL = `SELECT i.item_id,p.transaction_hash,p.log_index,p.data,t.log_index,t.data
 FROM l18_batch_items i
 CROSS JOIN LATERAL (
 SELECT l.transaction_hash,l.log_index,l.data,l.height,l.block_hash,l.transaction_index
 FROM indexer.indexer_raw_logs_v1 l
 WHERE l.chain_id=$1 AND l.emitter=$2 AND l.topics->>0=$3
 AND l.topics->>3='0x000000000000000000000000'||substr(i.wallet,3)
 AND l.topics->>1=i.item_id AND l.topics->>2='0x'||lpad(to_hex(i.programme::int),64,'0')
 AND jsonb_array_length(l.topics)=4 LIMIT 2
 ) p
 CROSS JOIN LATERAL (
 SELECT 1 FROM indexer.indexer_block_completeness_v1 b
 WHERE b.chain_id=$1 AND b.stream_id=$4 AND b.height=p.height AND b.block_hash=p.block_hash
 AND b.fetch_complete AND b.required_decode_complete LIMIT 1
 ) canonical
 LEFT JOIN LATERAL (
 SELECT l.log_index,l.data FROM indexer.indexer_raw_logs_v1 l
 WHERE l.chain_id=$1 AND l.transaction_hash=p.transaction_hash AND l.height=p.height
 AND l.block_hash=p.block_hash AND l.transaction_index=p.transaction_index
 AND l.log_index<p.log_index AND l.emitter=$5 AND l.topics->>0=$6
 AND l.topics->>1=$7 AND l.topics->>2='0x000000000000000000000000'||substr(i.wallet,3)
 AND jsonb_array_length(l.topics)=3 ORDER BY l.log_index DESC LIMIT 1
 ) t ON true WHERE i.batch=$8`

type payment struct {
	tx, identity string
}

func (d *Dispatcher) reconcile(ctx context.Context, tx pgx.Tx, b frozenBatch, last string) (bool, string, error) {
	rows, err := tx.Query(ctx, evidenceSQL, d.chain, d.contract, paidTopic, d.stream, USDL, usdlTransferTopic, addressTopic(d.contract), b.digest)
	if err != nil {
		return false, "", err
	}
	defer rows.Close()
	items := make(map[string]instruction)
	for _, g := range b.groups {
		items[g.id()] = g.instruction
	}
	evidence := make(map[string]payment)
	used := make(map[string]bool)
	for rows.Next() {
		var id, hashValue string
		var log int64
		var transfer *int64
		var data, raw []byte
		if err = rows.Scan(&id, &hashValue, &log, &data, &transfer, &raw); err != nil {
			return false, "", err
		}
		item, ok := items[id]
		if !ok || !hash.MatchString(hashValue) || len(data) != 64 || hexutil.Encode(data[:32]) != hexutil.Encode(word(uint64(item.Period))) || new(big.Int).SetBytes(data[32:]).Cmp(item.Amount) != 0 || evidence[id].tx != "" {
			return false, "payment mismatch", nil
		}
		if transfer == nil || len(raw) != 32 || new(big.Int).SetBytes(raw).Cmp(item.Amount) != 0 {
			return false, "transfer mismatch", nil
		}
		transferID := fmt.Sprintf("%s:%d", hashValue, *transfer)
		if used[transferID] {
			return false, "transfer reused", nil
		}
		used[transferID] = true
		evidence[id] = payment{hashValue, fmt.Sprintf("%d:%s:%d", d.chain, hashValue, log)}
	}
	if err = rows.Err(); err != nil {
		return false, "", err
	}
	if len(evidence) != len(items) {
		if last == "" {
			return false, "", nil
		}
		payments, issue, err := d.receiptEvidence(ctx, tx, last, items)
		if err != nil || issue != "" || payments == nil {
			return false, issue, err
		}
		for id, indexed := range evidence {
			if payments[id] != indexed {
				return false, "conflicting payment evidence", nil
			}
		}
		evidence = payments
	}
	// Atomically post one debit per member and one notification per item.
	for id, p := range evidence {
		i := items[id]
		var posted string
		err = tx.QueryRow(ctx, `WITH changed AS (
 UPDATE l18_awards a SET status='paid' FROM l18_batch_members m
 WHERE m.item_id=$1 AND a.identity=m.award_id AND a.payable=m.raw AND a.asset=$2
 AND a.beneficiary=$3 AND a.status IN ('funded','pending_review','pending_investigation')
 RETURNING a.identity,a.asset,a.beneficiary,a.payable,a.version
 ), posted AS (
 INSERT INTO l18_entries(identity,asset,debit_account,credit_account,raw,rule_version,service_identity,provenance)
 SELECT identity,asset,'user_payable:'||beneficiary,'settled:'||beneficiary,payable,version,$4,$5 FROM changed
 RETURNING raw) SELECT COALESCE(sum(raw),0)::text FROM posted`, id, USDL, strings.ToLower(i.Wallet.Hex()), d.ledger.service, p.identity).Scan(&posted)
		if err != nil {
			return false, "", err
		}
		if posted != i.Amount.String() {
			return false, "", ErrConflict
		}
		if _, err = tx.Exec(ctx, "UPDATE l18_batch_items SET paid_tx=$2,receipt_identity=$3 WHERE item_id=$1", id, p.tx, p.identity); err != nil {
			return false, "", err
		}
		if err = emit(ctx, tx, "payout_receipt:"+p.identity, "reward.paid", map[string]string{"identity": p.identity, "txHash": p.tx, "raw": posted, "item": id, "to": strings.ToLower(i.Wallet.Hex())}); err != nil {
			return false, "", err
		}
	}
	_, err = tx.Exec(ctx, "UPDATE l18_batches SET settled_at=clock_timestamp() WHERE digest=$1", b.digest)
	return true, "", err
}

const (
	blockIncomplete     = "receipt block incomplete"
	transactionReverted = "transaction reverted"
)

// Decode only the RPC fields used for settlement. Missing status must not
// turn into a revert, which would authorize a later retry.
type payoutReceipt struct {
	Status           *hexutil.Uint64
	TransactionHash  common.Hash
	TransactionIndex hexutil.Uint64
	BlockNumber      *hexutil.Uint64
	BlockHash        common.Hash
	Logs             []*types.Log
}

func (d *Dispatcher) receiptEvidence(ctx context.Context, tx pgx.Tx, last string, items map[string]instruction) (map[string]payment, string, error) {
	var r *payoutReceipt
	if err := d.client.CallContext(ctx, &r, "eth_getTransactionReceipt", last); err != nil {
		return nil, "receipt unavailable", nil
	}
	if r == nil {
		return nil, "", nil
	}
	if r.TransactionHash.Hex() != last || r.BlockNumber == nil || r.BlockHash == (common.Hash{}) {
		return nil, "receipt identity mismatch", nil
	}
	if r.Status == nil || *r.Status > 1 {
		return nil, "invalid receipt status", nil
	}
	var canonical string
	var complete bool
	err := tx.QueryRow(ctx, `SELECT block_hash,fetch_complete AND required_decode_complete
 FROM indexer.indexer_block_completeness_v1
 WHERE chain_id=$1 AND stream_id=$2 AND height=$3`, d.chain, d.stream, uint64(*r.BlockNumber)).Scan(&canonical, &complete)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, blockIncomplete, nil
	}
	if err != nil {
		return nil, "", err
	}
	if canonical != r.BlockHash.Hex() {
		return nil, "receipt block hash mismatch", nil
	}
	if !complete {
		return nil, blockIncomplete, nil
	}
	if *r.Status == 0 {
		return nil, transactionReverted, nil
	}
	payments, issue := d.matchReceipt(r, items)
	return payments, issue, nil
}

func (d *Dispatcher) matchReceipt(r *payoutReceipt, items map[string]instruction) (map[string]payment, string) {
	payments := make(map[string]payment, len(items))
	for k, l := range r.Logs {
		if l == nil || l.Removed || l.TxHash != r.TransactionHash || l.BlockHash != r.BlockHash ||
			l.BlockNumber != uint64(*r.BlockNumber) || uint64(l.TxIndex) != uint64(r.TransactionIndex) {
			return nil, "receipt log identity mismatch"
		}
		// Strict ordering and immediate adjacency make each transfer single-use.
		if k > 0 && l.Index <= r.Logs[k-1].Index {
			return nil, "receipt log order mismatch"
		}
		if len(l.Topics) == 0 || l.Topics[0].Hex() != paidTopic {
			continue
		}
		if l.Address != common.HexToAddress(d.contract) {
			return nil, "Paid emitter mismatch"
		}
		if len(l.Topics) != 4 || len(l.Data) != 64 {
			return nil, "malformed Paid"
		}
		id := l.Topics[1].Hex()
		item, ok := items[id]
		if !ok || payments[id].tx != "" {
			return nil, "Paid item mismatch"
		}
		if l.Topics[2] != common.BytesToHash(word(uint64(item.Programme))) || l.Topics[3] != common.BytesToHash(item.Wallet.Bytes()) {
			return nil, "Paid programme or wallet mismatch"
		}
		if !bytes.Equal(l.Data[:32], word(uint64(item.Period))) {
			return nil, "Paid period mismatch"
		}
		if new(big.Int).SetBytes(l.Data[32:]).Cmp(item.Amount) != 0 {
			return nil, "Paid amount mismatch"
		}
		if k == 0 {
			return nil, "missing Transfer"
		}
		t := r.Logs[k-1]
		if t.Index+1 != l.Index || t.Address != common.HexToAddress(USDL) || len(t.Topics) != 3 ||
			t.Topics[0].Hex() != usdlTransferTopic || t.Topics[1].Hex() != addressTopic(d.contract) {
			return nil, "preceding Transfer mismatch"
		}
		if t.Topics[2] != l.Topics[3] {
			return nil, "Transfer wallet mismatch"
		}
		if !bytes.Equal(t.Data, l.Data[32:]) {
			return nil, "Transfer amount mismatch"
		}
		hash := r.TransactionHash.Hex()
		payments[id] = payment{hash, fmt.Sprintf("%d:%s:%d", d.chain, hash, l.Index)}
	}
	if len(payments) != len(items) {
		return nil, "missing Paid"
	}
	return payments, ""
}

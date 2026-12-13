package l18

import (
	"context"
	"fmt"
	"math/big"
	"strings"

	"github.com/ethereum/go-ethereum/common/hexutil"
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

func (d *Dispatcher) reconcile(ctx context.Context, tx pgx.Tx, b frozenBatch) (bool, string, error) {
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
		return false, "", nil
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

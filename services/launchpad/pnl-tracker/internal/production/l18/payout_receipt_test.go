package l18

import (
	"context"
	"encoding/json"
	"fmt"
	"math/big"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/common/hexutil"
	"github.com/ethereum/go-ethereum/core/types"
	"github.com/ethereum/go-ethereum/crypto"
	"github.com/ethereum/go-ethereum/rpc"
)

type receiptNode struct {
	receipt      payoutReceipt
	reads, sends atomic.Int32
}

func (n *receiptNode) GetTransactionReceipt(hash common.Hash) (*payoutReceipt, error) {
	n.reads.Add(1)
	if hash != n.receipt.TransactionHash {
		return nil, fmt.Errorf("unexpected transaction")
	}
	return &n.receipt, nil
}

func (n *receiptNode) SendRawTransaction(hexutil.Bytes) common.Hash {
	n.sends.Add(1)
	return common.Hash{}
}

// Rebuild the anonymized receipt's item IDs from the replacement addresses.
// Wallet 5 earns both cashback and a referral on the same day.
func sentBatch(t *testing.T, f cashbackProgramFixture, d *Dispatcher) payoutReceipt {
	t.Helper()
	ctx := context.Background()
	check := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	const period = 20801
	day := time.Unix(period*86400, 0).UTC().Format("2006-01-02")
	check(f.ledger.Fund(ctx, Funding{"campaign", "v1", day, USDL, actorC, payoutAdapter, fmt.Sprintf("0x%064x", 1), "200000000", "200000000", "200000000"}))
	status, height := hexutil.Uint64(1), hexutil.Uint64(0x3222c95)
	r := payoutReceipt{Status: &status, BlockNumber: &height, BlockHash: common.HexToHash("0xb1"), TransactionHash: common.HexToHash("0xa1")}
	var b frozenBatch
	for k, raw := range []int64{11329443, 9700000, 6034709, 25000000, 19910, 4850000, 29825, 159289, 23614866, 1204800, 11696250, 1000000} {
		provenance := fmt.Sprintf("125:0x%064x:%d", 2, k)
		id, err := CashbackAwardIdentity("campaign", "v1", provenance)
		check(err)
		award := Award{Identity: id, Program: "campaign", Version: "v1", Day: day, Asset: USDL, Kind: "cashback", EligibleRaw: fmt.Sprint(raw), Provenance: provenance}
		wallet := k + 1
		var programme uint8
		if k == 11 {
			wallet, programme = 5, 1
			award.Kind, award.Referred = "referral", actorC
			award.Identity, err = ReferralAwardIdentity("campaign", "v1", actorC)
			check(err)
		}
		award.Beneficiary = fmt.Sprintf("0xfeed%036x", wallet)
		a, err := f.ledger.Accrue(ctx, award)
		check(err)
		if a.Status != "funded" {
			t.Fatal(a.Status)
		}
		g := payoutGroup{instruction: instruction{programme, period, common.HexToAddress(award.Beneficiary), big.NewInt(raw)}, members: []payoutMember{{award.Identity, award.EligibleRaw}}}
		b.groups = append(b.groups, g)
		to := common.BytesToHash(g.Wallet.Bytes())
		transfer := types.Log{Address: common.HexToAddress(USDL), Topics: []common.Hash{common.HexToHash(usdlTransferTopic), common.HexToHash(addressTopic(d.contract)), to}, Data: word(uint64(raw)), BlockNumber: uint64(height), BlockHash: r.BlockHash, TxHash: r.TransactionHash, Index: uint(k * 2)}
		paid := transfer
		paid.Address = common.HexToAddress(d.contract)
		paid.Topics = []common.Hash{common.HexToHash(paidTopic), common.HexToHash(g.id()), common.BytesToHash(word(uint64(programme))), to}
		paid.Data = append(word(period), transfer.Data...)
		paid.Index++
		r.Logs = append(r.Logs, &transfer, &paid)
	}
	data, err := b.calldata()
	check(err)
	b.digest = crypto.Keccak256Hash(data).Hex()
	exec := func(sql string, args ...any) { t.Helper(); _, err := f.admin.Exec(ctx, sql, args...); check(err) }
	exec("INSERT INTO pnl.l18_batches(digest,contract,signer,chain_id,reason) VALUES($1,$2,$3,125,'awaiting indexer')", b.digest, d.contract, d.signer)
	exec("INSERT INTO pnl.l18_batch_sends(tx_hash,batch,nonce,result,submitted_at) VALUES($1,$2,1,'sent',now()-interval '1 minute')", r.TransactionHash.Hex(), b.digest)
	for k, g := range b.groups {
		exec("INSERT INTO pnl.l18_batch_items(item_id,batch,position,programme,period,wallet,raw) VALUES($1,$2,$3,$4,$5,$6,$7)", g.id(), b.digest, k, g.Programme, g.Period, strings.ToLower(g.Wallet.Hex()), g.Amount.String())
		exec("INSERT INTO pnl.l18_batch_members(award_id,item_id,raw) VALUES($1,$2,$3)", g.members[0].id, g.id(), g.members[0].raw)
		l := r.Logs[k*2]
		topics, err := json.Marshal(l.Topics)
		check(err)
		exec("INSERT INTO indexer.indexer_raw_logs(chain_id,transaction_hash,log_index,height,transaction_index,block_hash,emitter,topics,data) VALUES(125,$1,$2,$3,0,$4,$5,$6,$7)", l.TxHash.Hex(), l.Index, l.BlockNumber, l.BlockHash.Hex(), USDL, topics, l.Data)
	}
	exec("INSERT INTO indexer.indexer_block_completeness(chain_id,stream_id,height,block_hash,raw_count,fetch_complete,required_decode_complete) VALUES(125,$1,$2,$3,12,true,true)", d.stream, uint64(height), r.BlockHash.Hex())
	return r
}

func TestPayoutStoredSend(t *testing.T) {
	ctx := context.Background()
	f := newCashbackProgramFixture(t)
	d := &Dispatcher{ledger: f.ledger, contract: actorA, signer: actorB, chain: 125, stream: "payout_test"}
	base := sentBatch(t, f, d)
	for _, tc := range []struct {
		name, reason string
		mutate       func(*payoutReceipt)
	}{
		{"missing", "missing Paid", func(r *payoutReceipt) { r.Logs = r.Logs[:23] }},
		{"amount", "Paid amount mismatch", func(r *payoutReceipt) { r.Logs[1].Data[63]++ }},
		{"recipient", "Transfer wallet mismatch", func(r *payoutReceipt) { r.Logs[0].Topics[2] = r.Logs[2].Topics[2] }},
		{"emitter", "Paid emitter mismatch", func(r *payoutReceipt) { r.Logs[1].Address = common.HexToAddress(actorB) }},
		{"programme", "Paid programme or wallet mismatch", func(r *payoutReceipt) { r.Logs[1].Topics[2] = r.Logs[23].Topics[2] }},
		{"item", "Paid item mismatch", func(r *payoutReceipt) { r.Logs[1].Topics[1] = common.Hash{} }},
		{"period", "Paid period mismatch", func(r *payoutReceipt) { r.Logs[1].Data[31]++ }},
		{"transfer amount", "Transfer amount mismatch", func(r *payoutReceipt) { r.Logs[0].Data[31]++ }},
		{"reuse", "receipt log order mismatch", func(r *payoutReceipt) { r.Logs[2].Index = r.Logs[0].Index }},
		{"other tx", "receipt log identity mismatch", func(r *payoutReceipt) { r.Logs[0].TxHash = common.Hash{} }},
		{"reverted", "transaction reverted", func(r *payoutReceipt) { *r.Status = 0 }},
		{"fetch", "receipt block incomplete", nil},
		{"decode", "receipt block incomplete", nil},
		{"replaced", "receipt block hash mismatch", nil},
		{"settle", "", nil},
	} {
		t.Run(tc.name, func(t *testing.T) {
			check := func(err error) {
				t.Helper()
				if err != nil {
					t.Fatal(err)
				}
			}
			exec := func(sql string, args ...any) { t.Helper(); _, err := f.admin.Exec(ctx, sql, args...); check(err) }
			exec("UPDATE pnl.l18_dispatch SET retry_at=now(),reason='awaiting indexer'")
			exec("UPDATE pnl.l18_batch_sends SET result='sent'")
			block := base.BlockHash
			if tc.name == "replaced" {
				block = common.HexToHash("0xb2")
			}
			exec("UPDATE indexer.indexer_block_completeness SET fetch_complete=$1,required_decode_complete=$2,block_hash=$3 WHERE stream_id=$4", tc.name != "fetch", tc.name != "decode", block.Hex(), d.stream)
			raw, err := json.Marshal(base)
			check(err)
			var node receiptNode
			check(json.Unmarshal(raw, &node.receipt))
			if tc.mutate != nil {
				tc.mutate(&node.receipt)
			}
			server := rpc.NewServer()
			defer server.Stop()
			check(server.RegisterName("eth", &node))
			d.client = rpc.DialInProc(server)
			defer d.client.Close()
			start := time.Now()
			check(d.RunOnce(ctx))
			elapsed := time.Since(start)
			why := query(t, f.ledger, "SELECT reason FROM l18_dispatch")
			if why != tc.reason {
				t.Fatalf("got %q want %q", why, tc.reason)
			}
			want := "1 0 12 0 0 0 0"
			if why == "" {
				want = "1 12 0 12 12 12 1"
				check(d.RunOnce(ctx))
			}
			got := query(t, f.ledger, `SELECT concat_ws(' ',
 (SELECT count(*) FROM l18_batch_sends),
 (SELECT count(*) FROM l18_batch_items WHERE paid_tx=$1),
 (SELECT count(*) FROM l18_awards WHERE status='funded'),
 (SELECT count(*) FROM l18_awards WHERE status='paid'),
 (SELECT count(*) FROM l18_entries WHERE credit_account LIKE 'settled:%'),
 (SELECT count(*) FROM l18_outbox WHERE topic='reward.paid'),
 (SELECT count(*) FROM l18_batches WHERE settled_at IS NOT NULL))`, base.TransactionHash.Hex())
			t.Logf("reason=%q sends=%d receipt reads=%d state=%s elapsed=%dms", why, node.sends.Load(), node.reads.Load(), got, elapsed.Milliseconds())
			if got != want || node.sends.Load() != 0 || node.reads.Load() != 1 {
				t.Fatal("unexpected settlement")
			}
		})
	}
}

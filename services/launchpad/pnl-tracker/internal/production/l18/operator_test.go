package l18

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/ethereum/go-ethereum/crypto"
	"github.com/google/uuid"
)

// Only the node is simulated. Receipts pass through the production verifier.
type operatorNode struct {
	block    string
	receipts map[string]any
}

func (n operatorNode) CallContext(_ context.Context, out any, method string, args ...any) error {
	var value any
	switch method {
	case "eth_getCode":
		value = "0x01"
	case "eth_getStorageAt":
		value = "0x" + strings.Repeat("0", 64)
	case "eth_getBlockByNumber":
		value = map[string]any{"hash": n.block, "timestamp": fmt.Sprintf("0x%x", time.Date(2026, 10, 10, 0, 0, 0, 0, time.UTC).Unix())}
	case "eth_getTransactionReceipt":
		value = n.receipts[args[0].(string)]
	default:
		return fmt.Errorf("unexpected %s", method)
	}
	b, e := json.Marshal(value)
	if e != nil {
		return e
	}
	return json.Unmarshal(b, out)
}
func (n operatorNode) transfer(hash, from, to string, raw int) {
	n.receipts[hash] = map[string]any{"status": "0x1", "transactionHash": hash, "blockNumber": "0x1", "blockHash": n.block, "logs": []any{map[string]any{
		"address": USDL, "topics": []string{crypto.Keccak256Hash([]byte("Transfer(address,address,uint256)")).Hex(), addressTopic(from), addressTopic(to)}, "data": fmt.Sprintf("0x%064x", raw), "logIndex": "0x0"}}}
}
func TestOperatorCashbackAndReferral(t *testing.T) {
	ctx := context.Background()
	fixture := newCashbackProgramFixture(t)
	l := fixture.ledger
	node := operatorNode{"0x" + strings.Repeat("1", 64), map[string]any{}}
	creator := &Creator{rpc: node, checked: &Checkpoint{1, node.block}, committed: func(context.Context) (Checkpoint, error) { return Checkpoint{1, node.block}, nil }}
	fund := funding()
	p := Program{ID: fund.Program, Version: fund.Version, DeploymentID: "test", Asset: USDL, Treasury: fund.Treasury, Custody: actorC, Adapter: fund.Adapter, AdapterCodeHash: crypto.Keccak256Hash([]byte{1}).Hex(), DailyCapRaw: fund.DailyCapRaw, BeneficiaryCapRaw: fund.BeneficiaryCapRaw, ReferralRaw: "135000", AwardCapRaw: "135000"}
	auth, e := NewCanonicalAuthority(l.pool, l.schema, creator, []Program{p})
	if e != nil {
		t.Fatal(e)
	}
	l.authority = auth
	service, e := NewSettlementService(l, auth)
	if e != nil {
		t.Fatal(e)
	}
	path := filepath.Join(t.TempDir(), "batch.json")
	feed, e := service.OperatorFeed(path, actorA, "")
	if e != nil {
		t.Fatal(e)
	}
	write := func(intents []map[string]string) {
		raw, err := json.Marshal(map[string]any{"funding": []Funding{fund}, "intents": intents})
		if err != nil {
			t.Fatal(err)
		}
		if err = os.WriteFile(path, raw, 0600); err != nil {
			t.Fatal(err)
		}
	}
	node.transfer(fund.Proof, actorA, actorC, 1000000)
	write(nil)
	if e = feed.RunOnce(ctx); e != nil {
		t.Fatal(e)
	}
	// Use the existing trade fixture for eligibility alone.
	l.authority = syntheticAuthority{}
	cash := fixture.accrue(t, p.ID, actorB, "cashback", "135000", 1)
	ref := fixture.accrue(t, p.ID, actorB, sourceReferral, "135000", 2)
	l.authority = auth
	intents := []map[string]string{}
	for i, a := range []Liability{cash, ref} {
		if a.Status != "funded" {
			t.Fatal(a.Status)
		}
		hash := fmt.Sprintf("0x%064x", i+11)
		intents = append(intents, map[string]string{"award": a.Identity, "txHash": hash, "request": uuid.NewString(), "reason": "payout"})
		if i == 1 {
			node.transfer(hash, actorC, actorB, 135000)
		}
	}
	write(intents)
	if e = feed.RunOnce(ctx); e != nil {
		t.Fatal(e)
	}
	run := func() {
		if _, err := service.ReconcilePage(ctx, ""); err != nil {
			t.Fatal(err)
		}
	}
	run()
	if got := query(t, l, "SELECT status FROM l18_awards WHERE identity=$1", cash.Identity); got != "pending_investigation" {
		t.Fatal(got)
	}
	if got := query(t, l, "SELECT status FROM l18_awards WHERE identity=$1", ref.Identity); got != "paid" {
		t.Fatal(got)
	}
	node.transfer(intents[0]["txHash"], actorC, actorB, 135001)
	if _, err := service.ReconcilePage(ctx, ""); err == nil {
		t.Fatal("wrong amount accepted")
	}
	node.transfer(intents[0]["txHash"], actorC, actorB, 135000)
	run()
	feed.applied = [32]byte{}
	if e = feed.RunOnce(ctx); e != nil {
		t.Fatal(e)
	}
	run()
	if got := query(t, l, "SELECT count(*)::text FROM l18_entries WHERE credit_account LIKE 'settled:%'"); got != "2" {
		t.Fatal(got)
	}
	code, raw := cashbackRequest(t, fixture.http(actorB), "programId=cashback&summary=1")
	var page struct{ Summary PayoutSummary }
	if code != 200 || json.Unmarshal(raw, &page) != nil || page.Summary.PaidRaw != "135000" || page.Summary.LastPaidRaw == nil || *page.Summary.LastPaidRaw != "135000" || page.Summary.FundedRaw != "0" {
		t.Fatalf("%d %s", code, raw)
	}
	tx, e := l.begin(ctx)
	if e != nil {
		t.Fatal(e)
	}
	defer tx.Rollback(ctx)
	summary, e := l.summary(ctx, tx, actorB, "referral", p.ID)
	if e != nil || summary.PaidRaw != "135000" || !summary.Settlement.Available {
		t.Fatal(summary, e)
	}
}

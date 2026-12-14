package l18

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"syscall"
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
func operatorFixture(t *testing.T) (cashbackProgramFixture, operatorNode, *SettlementService, *OperatorFeed) {
	t.Helper()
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
	return fixture, node, service, feed
}
func TestOperatorCashbackAndReferral(t *testing.T) {
	ctx := context.Background()
	fixture, node, service, feed := operatorFixture(t)
	path := feed.path
	l := fixture.ledger
	auth := service.authority
	fund := funding()
	p, e := auth.Program(fund.Program, fund.Version)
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

// Seed already prepared attempts without thousands of unrelated funding RPCs.
func seedAttempts(t *testing.T, f cashbackProgramFixture, count int) {
	t.Helper()
	ctx := context.Background()
	_, err := f.admin.Exec(ctx, `INSERT INTO pnl.l18_awards(identity,program,version,day,beneficiary,asset,kind,eligible,payable,status,provenance)
 SELECT 'cashback:'||lpad(i::text,6,'0'),'campaign','v1','2026-10-10',$1,$2,'cashback',1,1,'funded',i::text FROM generate_series(1,$3::int) i`, actorB, USDL, count)
	if err != nil {
		t.Fatal(err)
	}
	_, err = f.admin.Exec(ctx, `INSERT INTO pnl.l18_payout_attempts(award_id,attempt,tx_hash,state,raw,beneficiary,actor,reason)
 SELECT identity,1,'0x'||lpad(to_hex(provenance::int),64,'0'),'prepared',payable,beneficiary,$1,'test' FROM pnl.l18_awards`, actorA)
	if err != nil {
		t.Fatal(err)
	}
}

func TestOperatorRotation(t *testing.T) {
	f, node, s, _ := operatorFixture(t)
	seedAttempts(t, f, 200)
	for i := 1; i <= 200; i++ {
		raw := 1
		if i == 1 {
			raw = 2
		}
		node.transfer(fmt.Sprintf("0x%064x", i), actorC, actorB, raw)
	}
	cursor := ""
	for page := 0; page < 8; page++ {
		next, err := s.ReconcilePage(context.Background(), cursor)
		if (err != nil) != (page == 0 || page == 7) {
			t.Fatalf("page %d after %q: %v", page, cursor, err)
		}
		cursor = next
	}
	if got := query(t, f.ledger, "SELECT count(*)::text FROM l18_awards WHERE status='paid'"); got != "199" {
		t.Fatal(got)
	}
	if got := query(t, f.ledger, "SELECT count(*)::text FROM l18_entries WHERE credit_account LIKE 'settled:%'"); got != "199" {
		t.Fatal(got)
	}
}

func TestOperatorRejectsWholeBatchAndResumes(t *testing.T) {
	ctx := context.Background()
	f, node, s, feed := operatorFixture(t)
	seedAttempts(t, f, 2)
	if _, err := f.admin.Exec(ctx, "DELETE FROM pnl.l18_payout_attempts WHERE award_id='cashback:000002'"); err != nil {
		t.Fatal(err)
	}
	path := feed.path
	hash := fmt.Sprintf("0x%064x", 2)
	intent := fmt.Sprintf(`{"award":"cashback:000002","request":%q,"reason":"pay","txHash":%q}`, uuid.NewString(), hash)
	good := `{"intents":[` + intent + `]}`
	replace := func(content string, mode os.FileMode) {
		if err := os.WriteFile(path+".next", []byte(content), 0600); err != nil {
			t.Fatal(err)
		}
		if err := os.Chmod(path+".next", mode); err != nil {
			t.Fatal(err)
		}
		if err := os.Rename(path+".next", path); err != nil {
			t.Fatal(err)
		}
	}
	reject := func() {
		t.Helper()
		if err := feed.RunOnce(ctx); err == nil {
			t.Fatal("accepted invalid feed")
		}
		if got := query(t, f.ledger, "SELECT string_agg(award_id,',') FROM l18_payout_attempts"); got != "cashback:000001" {
			t.Fatal(got)
		}
	}
	if err := os.Mkdir(path, 0700); err != nil {
		t.Fatal(err)
	}
	reject()
	if err := os.Remove(path); err != nil {
		t.Fatal(err)
	}
	if err := syscall.Mkfifo(path, 0600); err != nil {
		t.Fatal(err)
	}
	// A blocking open would otherwise hang the worker indefinitely.
	unblock := time.AfterFunc(2*time.Second, func() {
		file, err := os.OpenFile(path, os.O_WRONLY|syscall.O_NONBLOCK, 0)
		if err == nil {
			file.Close()
		}
	})
	reject()
	if !unblock.Stop() {
		t.Fatal("blocked on FIFO")
	}
	for _, mode := range []os.FileMode{0620, 0602} {
		replace(good, mode)
		reject()
	}
	for _, raw := range []string{
		good + strings.Repeat(" ", (1<<20)+1-len(good)),
		`{"intents":[` + strings.Repeat(intent+",", 64) + intent + `]}`,
		good + "{}", "null", "{", `{"unknown":1}`,
		`{"intents":[` + intent + `,{}]}`,
		`{"intents":[` + intent + "," + strings.Replace(intent, "000002", "000003", 1) + `]}`,
	} {
		replace(raw, 0600)
		reject()
	}
	// A bad feed must not prevent settlement of work already in the database.
	node.transfer(fmt.Sprintf("0x%064x", 1), actorC, actorB, 1)
	if _, err := s.ReconcilePage(ctx, ""); err != nil {
		t.Fatal(err)
	}
	replace(good, 0600)
	if err := feed.RunOnce(ctx); err != nil {
		t.Fatal(err)
	}
	canceled, cancel := context.WithCancel(ctx)
	cancel()
	if err := feed.RunOnce(canceled); err != nil {
		t.Fatal("unchanged file reached database", err)
	}
	replace(good+" ", 0600)
	if err := feed.RunOnce(ctx); err != nil {
		t.Fatal(err)
	}
	if got := query(t, f.ledger, "SELECT count(*)::text FROM l18_payout_attempts WHERE state='prepared'"); got != "1" {
		t.Fatal(got)
	}

	// Reconstruct the service and its feed using only durable attempt state.
	restarted, err := NewSettlementService(f.ledger, s.authority)
	if err != nil {
		t.Fatal(err)
	}
	replay, err := restarted.OperatorFeed(path, actorA, "")
	if err != nil {
		t.Fatal(err)
	}
	if err = replay.RunOnce(ctx); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		to  string
		raw int
	}{{"", 0}, {actorA, 1}, {actorB, 2}, {actorB, 1}, {actorB, 1}} {
		if tc.to != "" {
			node.transfer(hash, actorC, tc.to, tc.raw)
		}
		_, err = restarted.ReconcilePage(ctx, "")
		want := "0"
		if tc.to == actorB && tc.raw == 1 {
			want = "1"
			if err != nil {
				t.Fatal(err)
			}
		}
		if got := query(t, f.ledger, "SELECT count(*)::text FROM l18_entries WHERE identity='cashback:000002' AND credit_account LIKE 'settled:%'"); got != want {
			t.Fatalf("%+v got %s", tc, got)
		}
	}
	if got := query(t, f.ledger, "SELECT count(*)::text FROM l18_payout_attempts"); got != "2" {
		t.Fatal(got)
	}
}

func TestDocumentFeedRestart(t *testing.T) {
	ctx := context.Background()
	fixture, node, service, _ := operatorFixture(t)
	for _, raw := range []string{"null", "{}{}", "{\"extra\":true}", string([]byte{255}), strings.Repeat(" ", 1<<20) + "{}", `{"funding":[` + strings.Repeat("{},", 64) + "{}]}"} {
		if _, err := service.DocumentFeed([]byte(raw), actorA, ""); err == nil {
			t.Fatal("invalid batch accepted")
		}
	}
	fund := funding()
	p, _ := service.authority.Program(fund.Program, fund.Version)
	p.ID = "second"
	service.authority.programs[fingerprint([]string{p.ID, p.Version})] = p
	node.transfer(fund.Proof, actorA, actorC, 1000000)
	other := fund
	other.Program = p.ID
	restart := func(records ...Funding) error {
		raw, err := json.Marshal(OperatorBatch{Funding: records})
		if err != nil {
			t.Fatal(err)
		}
		feed, err := service.DocumentFeed(raw, actorA, "")
		if err != nil {
			t.Fatal(err)
		}
		if err = feed.RunOnce(ctx); err != nil {
			return err
		}
		return feed.RunOnce(ctx)
	}
	if restart(fund, other) == nil {
		t.Fatal("double counted transfer")
	}
	fund.FundedRaw = "500000"
	if restart(fund, fund) == nil {
		t.Fatal("duplicate allocation accepted")
	}
	other.FundedRaw = "500000"
	other.DailyCapRaw = "1"
	if restart(fund, other) == nil {
		t.Fatal("invalid second allocation cap accepted")
	}
	other.DailyCapRaw = fund.DailyCapRaw
	fund.FundedRaw, other.FundedRaw = "600000", "400000"
	for i := 0; i < 2; i++ {
		if err := restart(fund, other); err != nil {
			t.Fatal(err)
		}
	}
	fund.FundedRaw, other.FundedRaw = "700000", "300000"
	if restart(fund, other) == nil {
		t.Fatal("changed allocation accepted")
	}
	fund.FundedRaw = "1000000"
	if restart(fund) == nil {
		t.Fatal("split proof reused")
	}
	fund.Day = "2026-10-11"
	fund.Proof = "0x" + strings.Repeat("b", 64)
	node.transfer(fund.Proof, actorA, actorC, 1000000)
	if restart(fund) == nil {
		t.Fatal("incorrect day accepted")
	}
	if got := query(t, fixture.ledger, "SELECT sum(funded)::text FROM l18_funding"); got != "1000000" {
		t.Fatal(got)
	}
	fund.Day = "2026-10-10"
	fund.Program = "third"
	p.ID = fund.Program
	service.authority.programs[fingerprint([]string{p.ID, p.Version})] = p
	if err := restart(fund); err != nil {
		t.Fatal(err)
	}
	if err := restart(); err != nil {
		t.Fatal(err)
	}
	if got := query(t, fixture.ledger, "SELECT count(*)::text FROM l18_funding"); got != "3" {
		t.Fatal(got)
	}
}

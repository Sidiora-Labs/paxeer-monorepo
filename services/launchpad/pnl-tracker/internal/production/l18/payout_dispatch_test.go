package l18

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"log"
	"math/big"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/shared/db/production/coordinatortest"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/queue"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/common/hexutil"
	"github.com/ethereum/go-ethereum/core/types"
	"github.com/ethereum/go-ethereum/crypto"
	"github.com/ethereum/go-ethereum/rpc"
	"github.com/jackc/pgx/v5/pgxpool"
)

func TestPayoutCapsAreWholeItems(t *testing.T) {
	b := budget{big.NewInt(50), big.NewInt(45), big.NewInt(44), big.NewInt(60)}
	for _, n := range []int64{51, 46, 45} {
		if b.take(big.NewInt(n)) != payoutLimited {
			t.Fatal(n)
		}
	}
	if b.take(big.NewInt(44)) != "" || b.day.Sign() != 0 || b.period.Int64() != 1 || b.balance.Int64() != 16 {
		t.Fatal(b)
	}
}

func TestPayoutSignerRedaction(t *testing.T) {
	var logs bytes.Buffer
	old := log.Writer()
	log.SetOutput(&logs)
	defer log.SetOutput(old)
	t.Setenv("PNL_PAYOUT_ENABLED", "true")
	secret := "invalid-" + fmt.Sprint(time.Now().UnixNano())
	t.Setenv("PNL_PAYOUT_KEY", secret)
	_, err := ConfigureDispatcher(context.Background(), nil, nil, "", nil)
	if err == nil || strings.Contains(err.Error()+logs.String(), secret) {
		t.Fatal("unsafe signer rejection")
	}
}

// Launch our own loopback node. The deploy tool requires 31337 for its local
// mode. Change only this private node's chain ID after deploying to exercise
// the production chain gate and the indexer's chain 125 keys.
func TestPayoutTwoDays(t *testing.T) {
	runPayoutRig(t, nil)
}

func runPayoutRig(t *testing.T, reserve func(context.Context, payoutRig)) {
	t.Helper()
	if os.Getenv("PAYOUT_TEST_CHILD") == "1" {
		// The parent only supplies the loopback port of its private test node.
		ctx := context.Background()
		pool, err := pgxpool.New(ctx, os.Getenv("PAYOUT_TEST_DB"))
		if err != nil {
			t.Fatal("child connection")
		}
		defer pool.Close()
		guard, err := queue.NewEpochGuard("recovery", coordinatortest.Epoch, coordinatortest.Region)
		if err != nil {
			t.Fatal(err)
		}
		ledger, err := NewRuntimeLedger(pool, "pnl", "payout-test", syntheticAuthority{}, guard.Assert)
		if err != nil {
			t.Fatal(err)
		}
		client, err := rpc.DialContext(ctx, "http://127.0.0.1:"+os.Getenv("PAYOUT_TEST_PORT"))
		if err != nil {
			t.Fatal("child node")
		}
		defer client.Close()
		d, err := ConfigureDispatcher(ctx, ledger, client, "payout_test", []Program{{Custody: os.Getenv("PNL_PAYOUT_ADDRESS"), AdapterCodeHash: os.Getenv("PNL_PAYOUT_CODE_HASH"), Adapter: payoutAdapter, Asset: USDL}})
		if err != nil {
			t.Fatal(err)
		}
		if err = d.RunOnce(ctx); err != nil {
			t.Fatal(err)
		}
		fmt.Println("submitted")
		time.Sleep(time.Minute)
		return
	}

	check := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	f := newCashbackProgramFixture(t)
	ctx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
	defer cancel()
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	check(err)
	endpoint := "http://" + ln.Addr().String()
	port := fmt.Sprint(ln.Addr().(*net.TCPAddr).Port)
	check(ln.Close())
	node := exec.CommandContext(ctx, "anvil", "--host", "127.0.0.1", "--port", port, "--silent", "--chain-id", "31337")
	check(node.Start())
	defer func() { _ = node.Process.Kill(); _ = node.Wait() }()
	c, err := rpc.DialContext(ctx, endpoint)
	check(err)
	defer c.Close()
	var accounts []string
	for k := 0; k < 100; k++ {
		if c.CallContext(ctx, &accounts, "eth_accounts") == nil && len(accounts) > 0 {
			break
		}
		time.Sleep(20 * time.Millisecond)
	}
	if len(accounts) == 0 {
		t.Fatal("local node unavailable")
	}
	call := func(out any, method string, args ...any) { t.Helper(); check(c.CallContext(ctx, out, method, args...)) }
	root := filepath.Join(fixtureRoot(), "contracts/launchpad")
	file, err := os.ReadFile(filepath.Join(root, "artifacts/contracts/test/MockERC20.sol/MockERC20.json"))
	check(err)
	var token struct{ DeployedBytecode string }
	check(json.Unmarshal(file, &token))
	call(nil, "anvil_setCode", USDL, token.DeployedBytecode)
	call(nil, "anvil_setStorageAt", USDL, "0x2", hexutil.Encode(word(6)))
	owner := actorC
	call(nil, "anvil_setBalance", owner, "0x1000000000000000000")
	call(nil, "anvil_impersonateAccount", owner)
	deployer, err := crypto.GenerateKey()
	check(err)
	payout, err := crypto.GenerateKey()
	check(err)
	signer := crypto.PubkeyToAddress(payout.PublicKey).Hex()
	for _, addr := range []string{signer, crypto.PubkeyToAddress(deployer.PublicKey).Hex()} {
		call(nil, "anvil_setBalance", addr, "0x1000000000000000000")
	}
	cmd := exec.CommandContext(ctx, "node", "scripts/deploy-reward-payout.js", USDL, owner, signer, "50000000", "500000000", "1000000000", "--deploy", "--local-test-chain")
	cmd.Dir = root
	cmd.Env = append(os.Environ(), "CHAIN_ID=31337", "RPC_URL="+endpoint, "PRIVATE_KEY="+hexutil.Encode(crypto.FromECDSA(deployer)))
	output, err := cmd.Output()
	check(err)
	contract := strings.ToLower(strings.Fields(string(output))[len(strings.Fields(string(output)))-1])
	if !address.MatchString(contract) {
		t.Fatal("local deploy failed")
	}
	call(nil, "anvil_setChainId", 125)
	var code hexutil.Bytes
	call(&code, "eth_getCode", contract, "latest")
	codeHash := crypto.Keccak256Hash(code).Hex()
	secret := hexutil.Encode(crypto.FromECDSA(payout))
	t.Setenv("PNL_PAYOUT_ENABLED", "true")
	t.Setenv("PNL_PAYOUT_ADDRESS", contract)
	t.Setenv("PNL_PAYOUT_CHAIN_ID", "125")
	t.Setenv("PNL_PAYOUT_CODE_HASH", codeHash)
	t.Setenv("PNL_PAYOUT_KEY", secret)
	var logs bytes.Buffer
	old := log.Writer()
	log.SetOutput(&logs)
	defer log.SetOutput(old)
	start := func() *Dispatcher {
		d, err := ConfigureDispatcher(ctx, f.ledger, c, "payout_test", []Program{{Custody: contract, AdapterCodeHash: codeHash, Adapter: payoutAdapter, Asset: USDL}})
		check(err)
		return d
	}
	d := start()
	receiptFor := func(hash string) types.Receipt {
		t.Helper()
		for k := 0; k < 200; k++ {
			var receipt *types.Receipt
			call(&receipt, "eth_getTransactionReceipt", hash)
			if receipt != nil {
				return *receipt
			}
			time.Sleep(10 * time.Millisecond)
		}
		t.Fatal("local receipt missing")
		return types.Receipt{}
	}
	sendLocal := func(to, signature string, words ...[]byte) types.Receipt {
		data := crypto.Keccak256([]byte(signature))[:4]
		for _, w := range words {
			data = append(data, w...)
		}
		var tx string
		call(&tx, "eth_sendTransaction", map[string]string{"from": owner, "to": to, "data": hexutil.Encode(data), "gas": "0x500000"})
		receipt := receiptFor(tx)
		if receipt.Status != 1 {
			t.Fatal(signature)
		}
		return receipt
	}
	advance := func() {
		_, err := f.admin.Exec(ctx, "UPDATE pnl.l18_dispatch SET retry_at=now()")
		check(err)
	}
	reason := func(want string) {
		t.Helper()
		check(d.RunOnce(ctx))
		if got := query(t, f.ledger, "SELECT reason FROM l18_dispatch"); got != want {
			t.Fatalf("got %q want %q", got, want)
		}
	}
	sendLocal(contract, "pause()")
	reason(payoutPaused)
	sendLocal(contract, "unpause()")
	advance()
	reason(payoutEmpty)
	if reserve == nil {
		sendLocal(USDL, "mint(address,uint256)", common.LeftPadBytes(common.HexToAddress(contract).Bytes(), 32), word(1000000000))
	}
	advance()
	var head struct{ Timestamp hexutil.Uint64 }
	call(&head, "eth_getBlockByNumber", "latest", false)
	day := uint64(head.Timestamp) / 86400
	balance := func(wallet string) uint64 {
		var result hexutil.Bytes
		call(&result, "eth_call", map[string]string{"to": USDL, "data": "0x70a08231" + addressTopic(wallet)[2:]}, "latest")
		return new(big.Int).SetBytes(result).Uint64()
	}
	read := func(wallet string) PayoutSummary {
		status, raw := cashbackRequest(t, f.http(wallet), "programId=cashback&summary=1")
		if status != 200 || bytes.Contains(raw, []byte(secret[2:])) {
			t.Fatal("unsafe or failed API response", status)
		}
		var p struct{ Summary PayoutSummary }
		check(json.Unmarshal(raw, &p))
		return p.Summary
	}
	index := func(receipt types.Receipt) {
		_, err := f.admin.Exec(ctx, `INSERT INTO indexer.indexer_block_completeness(chain_id,stream_id,height,block_hash,raw_count,fetch_complete,required_decode_complete) VALUES(125,'payout_test',$1,$2,$3,true,true)`, receipt.BlockNumber.Int64(), receipt.BlockHash.Hex(), len(receipt.Logs))
		check(err)
		for _, l := range receipt.Logs {
			topics, err := json.Marshal(l.Topics)
			check(err)
			_, err = f.admin.Exec(ctx, `INSERT INTO indexer.indexer_raw_logs(chain_id,transaction_hash,log_index,height,transaction_index,block_hash,emitter,topics,data) VALUES(125,$1,$2,$3,$4,$5,$6,$7,$8)`, l.TxHash.Hex(), l.Index, l.BlockNumber, l.TxIndex, l.BlockHash.Hex(), strings.ToLower(l.Address.Hex()), topics, l.Data)
			check(err)
		}
	}
	if reserve != nil {
		reserve(ctx, payoutRig{f, c, owner, contract, codeHash, accounts, sendLocal, receiptFor, index, advance})
		return
	}
	for n := 1; n <= 2; n++ {
		date := time.Unix(int64(day*86400), 0).UTC().Format("2006-01-02")
		check(f.ledger.Fund(ctx, Funding{"campaign", "v1", date, USDL, owner, payoutAdapter, fmt.Sprintf("0x%064x", n), "200000000", "200000000", "200000000"}))
		for k, who := range []string{actorA, actorA, actorB, actorB} {
			provenance := fmt.Sprintf("125:0x%064x:%d", n, k)
			identity, err := CashbackAwardIdentity("campaign", "v1", provenance)
			check(err)
			award := Award{Identity: identity, Program: "campaign", Version: "v1", Day: date, Asset: USDL, Beneficiary: who, Kind: "cashback", EligibleRaw: fmt.Sprint(1000001 + k), Provenance: provenance}
			if k == 3 {
				award.Kind = "referral"
				award.Referred = strings.ToLower(accounts[n])
				award.Identity, err = ReferralAwardIdentity("campaign", "v1", accounts[n])
				check(err)
			}
			liability, err := f.ledger.Accrue(ctx, award)
			check(err)
			if liability.Status != "funded" {
				t.Fatal(liability.Status)
			}
		}
		reason("")
		if got := read(actorA); got.FundedRaw != "2000003" || got.PayoutDueAt != int64((day+1)*86400) {
			t.Fatal(got)
		}
		day++
		call(nil, "evm_setNextBlockTimestamp", day*86400)
		call(nil, "evm_mine")
		// Simulate the scheduled wake-up when the chain clock jumps.
		advance()
		closed := time.Now()
		if n == 1 {
			child := exec.CommandContext(ctx, os.Args[0], "-test.run=^TestPayoutTwoDays$")
			child.Env = append(os.Environ(), "PAYOUT_TEST_CHILD=1", "PAYOUT_TEST_DB="+f.ledger.pool.Config().ConnString(), "PAYOUT_TEST_PORT="+port)
			out, err := child.StdoutPipe()
			check(err)
			check(child.Start())
			scanner := bufio.NewScanner(out)
			ready := false
			for scanner.Scan() {
				if strings.Contains(scanner.Text(), secret[2:]) {
					t.Fatal("child log disclosed signer")
				}
				if scanner.Text() == "submitted" {
					ready = true
					break
				}
			}
			if !ready {
				_ = child.Wait()
				t.Fatal("child did not submit")
			}
			check(child.Process.Kill())
			if child.Wait() == nil {
				t.Fatal("worker was not killed")
			}
		} else {
			reason("")
		}
		h := query(t, f.ledger, "SELECT tx_hash FROM l18_batch_sends ORDER BY submitted_at DESC LIMIT 1")
		receipt := receiptFor(h)
		if receipt.Status != 1 || len(receipt.Logs) != 6 {
			t.Fatal("expected three paid and three transfers")
		}
		if read(actorA).FundedRaw != "2000003" {
			t.Fatal("settled from send")
		}
		d = start()
		check(d.RunOnce(ctx))
		if read(actorA).FundedRaw != "2000003" {
			t.Fatal("settled without index")
		}
		if n == 1 {
			var sent struct{ Input string }
			call(&sent, "eth_getTransactionByHash", h)
			call(nil, "anvil_impersonateAccount", signer)
			var replay string
			call(&replay, "eth_sendTransaction", map[string]string{"from": signer, "to": contract, "data": sent.Input, "gas": "0x500000"})
			skipped := receiptFor(replay)
			if len(skipped.Logs) != 3 || skipped.Logs[0].Topics[0] != crypto.Keccak256Hash([]byte("Skipped(bytes32,uint8,uint32,address,uint256)")) {
				t.Fatal("expected skips")
			}
			index(skipped)
			reason("receipt block incomplete")
			if read(actorA).FundedRaw != "2000003" {
				t.Fatal("settled on skip")
			}
		}
		index(receipt)
		advance()
		if n == 1 {
			_, err = f.admin.Exec(ctx, "UPDATE indexer.indexer_raw_logs SET data=$1 WHERE transaction_hash=$2 AND log_index=$3", word(999), h, receipt.Logs[0].Index)
			check(err)
			reason("transfer mismatch")
			if read(actorA).FundedRaw != "2000003" {
				t.Fatal("settled bad transfer")
			}
			_, err = f.admin.Exec(ctx, "UPDATE indexer.indexer_raw_logs SET data=$1 WHERE transaction_hash=$2 AND log_index=$3", receipt.Logs[0].Data, h, receipt.Logs[0].Index)
			check(err)
			advance()
		}
		reason("")
		a, b := read(actorA), read(actorB)
		ref, err := NewAttribution(f.ledger, make([]byte, 32), time.Now, "campaign", "v1")
		check(err)
		dashboard, err := ref.Dashboard(ctx, actorB)
		check(err)
		body, err := json.Marshal(dashboard)
		check(err)
		if bytes.Contains(body, []byte(secret[2:])) || strings.Contains(logs.String(), secret[2:]) {
			t.Fatal("signer disclosure")
		}
		if a.PaidRaw != fmt.Sprint(n*2000003) || a.FundedRaw != "0" || a.LastPaidTx != h || *a.LastPaidRaw != "2000003" || b.PaidRaw != fmt.Sprint(n*1000003) || dashboard.PaidRaw != fmt.Sprint(n*1000004) || dashboard.LastPaidTx != h {
			t.Fatal(a, b, dashboard)
		}
		t.Logf("day %d close to HTTP and dashboard %d ms, cashback %s %s referral %s", n, time.Since(closed).Milliseconds(), a.PaidRaw, b.PaidRaw, dashboard.PaidRaw)
		d = start()
		reason("")
		if balance(actorA) != uint64(n*2000003) || balance(actorB) != uint64(n*2000007) || query(t, f.ledger, "SELECT count(*)::text FROM l18_entries WHERE credit_account LIKE 'settled:%'") != fmt.Sprint(n*4) {
			t.Fatal("unbalanced postings")
		}
	}

	// A cap smaller than a group of two awards must defer both. Then
	// simulate losing the send after the durable commit by reverting only
	// the private node to its pre-send snapshot. The database survives.
	date := time.Unix(int64(day*86400), 0).UTC().Format("2006-01-02")
	check(f.ledger.Fund(ctx, Funding{"campaign", "v1", date, USDL, owner, payoutAdapter, fmt.Sprintf("0x%064x", 3), "200000000", "200000000", "200000000"}))
	for k := 0; k < 2; k++ {
		provenance := fmt.Sprintf("125:0x%064x:%d", 3, k)
		identity, err := CashbackAwardIdentity("campaign", "v1", provenance)
		check(err)
		_, err = f.ledger.Accrue(ctx, Award{Identity: identity, Program: "campaign", Version: "v1", Day: date, Asset: USDL, Beneficiary: actorA, Kind: "cashback", EligibleRaw: "30000000", Provenance: provenance})
		check(err)
	}
	call(nil, "evm_setNextBlockTimestamp", (day+1)*86400)
	call(nil, "evm_mine")
	advance()
	reason(payoutLimited)
	if read(actorA).FundedRaw != "60000000" || query(t, f.ledger, "SELECT deferred::text FROM l18_dispatch") != "1" {
		t.Fatal("split capped group")
	}
	sendLocal(contract, "setCaps(uint256,uint256,uint256)", word(60000000), word(500000000), word(1000000000))
	advance()
	var snapshot string
	call(&snapshot, "evm_snapshot")
	reason("")
	var reverted bool
	call(&reverted, "evm_revert", snapshot)
	if !reverted {
		t.Fatal("local rollback")
	}
	_, err = f.admin.Exec(ctx, "UPDATE pnl.l18_batch_sends SET submitted_at=now()-interval '1 minute' WHERE batch IN (SELECT digest FROM pnl.l18_batches WHERE settled_at IS NULL)")
	check(err)
	d = start()
	reason("")
	h := query(t, f.ledger, "SELECT tx_hash FROM l18_batch_sends ORDER BY submitted_at DESC LIMIT 1")
	index(receiptFor(h))
	reason("")
	if read(actorA).PaidRaw != "64000006" || balance(actorA) != 64000006 {
		t.Fatal("nonce recovery failed")
	}

	// A signer with no gas cannot send. A refused batch stays frozen,
	// and the remaining wallet must wait for a second batch.
	_, err = f.admin.Exec(ctx, `INSERT INTO pnl.l18_awards
		(identity,program,version,day,asset,beneficiary,kind,eligible,payable,status,provenance)
		SELECT 'cashback:page:'||n,'campaign','v1',$1,$2,'0x'||lpad(to_hex(n),40,'0'),
		'cashback',1,1,'funded','page:'||n FROM generate_series(1,201) n`, date, USDL)
	check(err)
	call(nil, "anvil_stopImpersonatingAccount", signer)
	call(nil, "anvil_setBalance", signer, "0x0")
	reason("transaction refused")
	reason("transaction refused")
	if query(t, f.ledger, "SELECT count(*)::text FROM l18_batch_members WHERE award_id LIKE 'cashback:page:%'") != "200" ||
		query(t, f.ledger, "SELECT count(*)::text FROM l18_awards WHERE identity LIKE 'cashback:page:%' AND status='funded'") != "201" {
		t.Fatal("refused batch lost liabilities or exceeded 200 items")
	}
	if strings.Contains(logs.String(), secret[2:]) {
		t.Fatal("signer disclosure on refusal")
	}
}

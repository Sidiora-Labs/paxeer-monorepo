package l18

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http/httptest"
	"os"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/shared/accounting"
	sharedhttp "github.com/Sidiora-Technologies/KindleLaunch/shared/http"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/common/hexutil"
	"github.com/ethereum/go-ethereum/core/types"
	"github.com/ethereum/go-ethereum/rpc"
	"github.com/go-chi/chi/v5"
)

type payoutRig struct {
	cashbackProgramFixture
	client                    *rpc.Client
	owner, contract, codeHash string
	accounts                  []string
	send                      func(string, string, ...[]byte) types.Receipt
	receipt                   func(string) types.Receipt
	index                     func(types.Receipt)
	advance                   func()
}

type depositCounter struct {
	RPC
	reads atomic.Int32
}

func (c *depositCounter) CallContext(ctx context.Context, out any, method string, args ...any) error {
	if method == "eth_getTransactionReceipt" {
		c.reads.Add(1)
	}
	return c.RPC.CallContext(ctx, out, method, args...)
}

func TestReservePayout(t *testing.T) {
	reserveDays(t, false)
}

func TestReservePayoutRestart(t *testing.T) {
	reserveDays(t, true)
}

func reserveDays(t *testing.T, restart bool) {
	runPayoutRig(t, func(ctx context.Context, r payoutRig) {
		check := func(err error) {
			t.Helper()
			if err != nil {
				t.Fatal(err)
			}
		}
		call := func(out any, method string, args ...any) {
			t.Helper()
			check(r.client.CallContext(ctx, out, method, args...))
		}
		r.send(USDL, "mint(address,uint256)", common.LeftPadBytes(common.HexToAddress(r.owner).Bytes(), 32), word(600000000))
		deposit := r.send(USDL, "transfer(address,uint256)", common.LeftPadBytes(common.HexToAddress(r.contract).Bytes(), 32), word(600000000))
		var head struct {
			Timestamp hexutil.Uint64
			Number    hexutil.Uint64
			Hash      string
		}
		latest := func() { call(&head, "eth_getBlockByNumber", "latest", false) }
		latest()
		first := time.Unix(int64(head.Timestamp), 0).UTC().Truncate(24 * time.Hour).Add(24 * time.Hour)
		clock := first.Add(-time.Hour)
		counter := &depositCounter{RPC: r.client}
		creator := NewCreator(counter, func() time.Time { return clock })
		creator.committed = func(context.Context) (Checkpoint, error) { return Checkpoint{uint64(head.Number), head.Hash}, nil }

		// Use a recorded sell as the indexed fill fixture. Bind its source
		// position and trader to each new local block and consenting account.
		data, err := os.ReadFile("../l16/testdata/indexer_real_market/traded.json")
		check(err)
		var tables map[string][]struct {
			Payload json.RawMessage `json:"payload"`
		}
		check(json.Unmarshal(data, &tables))
		fill, err := accounting.DecodeFillV1(bytes.ReplaceAll(tables["indexer.indexer_accounting_fills"][1].Payload, []byte(`"feeBps":`), []byte(`"feeBPS":`)))
		check(err)
		cash := Program{ID: "cashback", Version: "v1", DeploymentID: fill.Provenance.DeploymentID, Asset: USDL, Treasury: r.owner, Custody: r.contract, Adapter: payoutAdapter, AdapterCodeHash: r.codeHash, DailyCapRaw: "500000000", BeneficiaryCapRaw: "25000000", CashbackBPS: 100, CashbackStartHeight: "1", AwardCapRaw: "25000000", ReferralRaw: "0"}
		ref := cash
		ref.ID, ref.CashbackBPS, ref.ReferralRaw = "referral", 0, "1000000"
		programs := []Program{cash, ref}
		reserve := Reserve{Proof: deposit.TxHash.Hex(), Asset: USDL, FundedRaw: "600000000", FirstDay: first.Format(time.DateOnly), Allocations: []Allocation{{cash.ID, "v1", "100000000"}, {ref.ID, "v1", "100000000"}}}
		doc, err := json.Marshal(OperatorBatch{Reserves: []Reserve{reserve}})
		check(err)
		instance := func() (*Ledger, *OperatorFeed, *Dispatcher) {
			auth, err := NewCanonicalAuthority(r.ledger.pool, "pnl", creator, programs)
			check(err)
			l, err := NewRuntimeLedger(r.ledger.pool, "pnl", "payout-test", auth, r.ledger.epochGuard)
			check(err)
			d, err := ConfigureDispatcher(ctx, l, r.client, "payout_test", programs)
			check(err)
			service, err := NewSettlementService(l, auth)
			check(err)
			feed, err := service.DocumentFeed(doc, r.owner, "")
			check(err)
			feed.now = func() time.Time { return clock }
			return l, feed, d
		}
		l, feed, d := instance()
		_, peer, _ := instance()
		done := make(chan error, 2)
		start := make(chan struct{})
		for _, worker := range []*OperatorFeed{feed, peer} {
			go func(f *OperatorFeed) { <-start; done <- f.RunOnce(ctx) }(worker)
		}
		close(start)
		check(<-done)
		check(<-done)
		expect := func(want, sql string, args ...any) {
			t.Helper()
			if got := query(t, l, sql, args...); got != want {
				t.Fatalf("%s got %s want %s", sql, got, want)
			}
		}
		expect("2", "SELECT count(*)::text FROM l18_funding")
		t.Log("concurrent instances before first midnight: two rows")
		for n := 1; n <= 4; n++ {
			midnight := first.AddDate(0, 0, n-1)
			date := midnight.Format(time.DateOnly)
			clock = midnight.Add(time.Millisecond)
			if n == 1 {
				call(nil, "evm_setNextBlockTimestamp", midnight.Unix())
				call(nil, "evm_mine")
			}
			latest()
			rows := "2"
			status := "funded"
			if n == 4 {
				rows = "0"
				status = "unfunded"
			}
			expect(rows, "SELECT count(*)::text FROM l18_funding WHERE day=$1 AND funded=100000000 AND reserved=0", date)
			expect("0", "SELECT count(*)::text FROM l18_awards WHERE day=$1", date)
			who := strings.ToLower(r.accounts[n])
			fill.Attribution.Trader = &who
			fill.Position.Height = fmt.Sprint(uint64(head.Number))
			fill.Position.BlockHash = head.Hash
			fill.Position.TransactionHash = fmt.Sprintf("0x%064x", n)
			fill.BlockTimestampSeconds = fmt.Sprint(uint64(head.Timestamp))
			fill.SourceFillID = accounting.SourceFillIdentity(fill.Position, fill.Provenance.DeploymentID)
			digest, err := accounting.FillDigest(fill)
			check(err)
			_, err = r.admin.Exec(ctx, `INSERT INTO indexer.indexer_raw_logs(chain_id,transaction_hash,log_index,height,transaction_index,block_hash,emitter,topics,data) VALUES(125,$1,$2,$3,$4,$5,$6,'[]','')`, fill.Position.TransactionHash, fill.Position.LogIndex, fill.Position.Height, fill.Position.TransactionIndex, fill.Position.BlockHash, fill.ActualEmitter)
			check(err)
			raw, err := json.Marshal(fill)
			check(err)
			_, err = r.admin.Exec(ctx, `INSERT INTO indexer.indexer_accounting_fills(source_fill_id,source_fact_digest,chain_id,transaction_hash,log_index,pool_address,payload) VALUES($1,$2,125,$3,$4,$5,$6)`, fill.SourceFillID, string(digest), fill.Position.TransactionHash, fill.Position.LogIndex, fill.PoolAddress, raw)
			check(err)
			_, err = r.admin.Exec(ctx, `INSERT INTO pnl.l18_bindings(campaign,beneficiary,policy_version,referrer,attribution,issued_at,consent_at,token_nonce) VALUES('referral',$1,'v1',$2,'referred',1,1,$1)`, who, actorB)
			check(err)
			_, err = r.admin.Exec(ctx, `INSERT INTO pnl.l18_referral_consents(campaign,beneficiary,consent,recorded_at,request_id) VALUES('referral',$1,true,1,$1)`, who)
			check(err)
			provenance := "125:" + fill.Position.TransactionHash + ":" + fill.Position.LogIndex
			id, err := CashbackAwardIdentity(cash.ID, "v1", fill.SourceFillID)
			check(err)
			eligible, err := Cashback(fill.USDLAmountRaw, 100, cash.AwardCapRaw)
			check(err)
			rid, err := ReferralAwardIdentity(ref.ID, "v1", who)
			check(err)
			awards := []Award{
				{Identity: id, Program: cash.ID, Version: "v1", Day: date, Asset: USDL, Beneficiary: who, Kind: "cashback", EligibleRaw: eligible, Provenance: provenance},
				{Identity: rid, Program: ref.ID, Version: "v1", Day: date, Asset: USDL, Beneficiary: actorB, Kind: "referral", EligibleRaw: ref.ReferralRaw, Provenance: provenance, Referred: who},
			}
			for _, a := range awards {
				liability, err := l.Accrue(ctx, a)
				check(err)
				if liability.Status != status || (n < 4 && liability.PayableRaw != a.EligibleRaw) {
					t.Fatal(liability)
				}
			}
			t.Logf("day %d %s rows before awards=%s awards=2 %s", n, clock.Format(time.RFC3339Nano), rows, status)
			check(feed.RunOnce(ctx))
			if (feed.ReserveCheck(true)(ctx) != nil) != (n >= 3) || (feed.ReserveCheck(false)(ctx) != nil) != (n == 4) {
				t.Fatal("incorrect reserve advisory")
			}
			if n == 4 {
				break
			}
			if n == 3 {
				router := chi.NewRouter()
				ok := func(context.Context) error { return nil }
				sharedhttp.RegisterHealth(router, sharedhttp.HealthDeps{DB: ok, Redis: ok, Advisory: map[string]sharedhttp.Check{
					"reward_funding_today":    feed.ReserveCheck(false),
					"reward_funding_tomorrow": feed.ReserveCheck(true),
				}})
				w := httptest.NewRecorder()
				router.ServeHTTP(w, httptest.NewRequest("GET", "/health/ready", nil))
				if w.Code != 200 || !strings.Contains(w.Body.String(), "reward_funding_tomorrow") || strings.Contains(w.Body.String(), "reward_funding_today") {
					t.Fatal(w.Body)
				}
				t.Logf("day three ready %d %s", w.Code, w.Body)
			}
			if n == 2 && restart {
				clock = midnight.Add(12 * time.Hour)
				snapshot := "SELECT jsonb_agg(to_jsonb(f) ORDER BY day,program)::text FROM l18_funding f"
				before := query(t, l, snapshot)
				restarted, other, dispatcher := instance()
				check(other.RunOnce(ctx))
				if query(t, restarted, snapshot) != before {
					t.Fatal("restart changed draws")
				}
				for _, a := range awards {
					_, err = restarted.Accrue(ctx, a)
					check(err)
				}
				expect(before, snapshot)
				l, feed, d = restarted, other, dispatcher
				t.Log("day two noon restart and replay unchanged, restarted instance continues")
			}
			call(nil, "evm_setNextBlockTimestamp", midnight.Add(24*time.Hour).Unix())
			call(nil, "evm_mine")
			r.advance()
			closed := time.Now()
			check(d.RunOnce(ctx))
			receipt := r.receipt(query(t, l, "SELECT tx_hash FROM l18_batch_sends ORDER BY submitted_at DESC LIMIT 1"))
			if receipt.Status != 1 || len(receipt.Logs) != 4 {
				t.Fatal("expected two payments")
			}
			r.index(receipt)
			check(d.RunOnce(ctx))
			expect("2", "SELECT count(*)::text FROM l18_awards WHERE day=$1 AND status='paid'", date)
			expect(fmt.Sprint(n), "SELECT count(*)::text FROM l18_batches WHERE settled_at IS NOT NULL")
			t.Logf("day %d two paid and batch settled in %d ms", n, time.Since(closed).Milliseconds())
		}
		expect("600000000", "SELECT sum(funded)::text FROM l18_funding")
		expect("3", "SELECT count(*)::text FROM l18_batch_sends")
		expect("6", "SELECT count(*)::text FROM l18_entries WHERE credit_account LIKE 'settled:%'")
		if counter.reads.Load() != 1 {
			t.Fatal("deposit reads", counter.reads.Load())
		}
		t.Log("one deposit receipt read, six settlements, three sends")
	})
}

func TestReserveProofAndRemainder(t *testing.T) {
	ctx := context.Background()
	fixture, node, s, _ := operatorFixture(t)
	day := time.Date(2026, 10, 10, 0, 0, 0, 1000000, time.UTC)
	daily := funding()
	base := Reserve{Proof: daily.Proof, Asset: USDL, FundedRaw: "1250000", FirstDay: daily.Day, Allocations: []Allocation{{daily.Program, daily.Version, "2000000"}}}
	node.transfer(base.Proof, actorA, actorC, 1250000)
	run := func(batch OperatorBatch) (*OperatorFeed, error) {
		raw, err := json.Marshal(batch)
		if err != nil {
			t.Fatal(err)
		}
		feed, err := s.DocumentFeed(raw, actorA, "")
		if err != nil {
			t.Fatal(err)
		}
		feed.now = func() time.Time { return day }
		return feed, feed.RunOnce(ctx)
	}
	check := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	reject := func(label string, batch OperatorBatch) {
		t.Helper()
		if _, err := run(batch); err == nil {
			t.Fatal("accepted", label)
		} else {
			t.Log(label, "refused", err)
		}
	}
	reject("duplicate", OperatorBatch{Reserves: []Reserve{base, base}})
	wrong := base
	wrong.FundedRaw = "1250001"
	reject("wrong amount", OperatorBatch{Reserves: []Reserve{wrong}})
	wrong = base
	wrong.FirstDay = "2026-10-09"
	reject("late transfer", OperatorBatch{Reserves: []Reserve{wrong}})
	top := base
	top.Proof = fmt.Sprintf("0x%064x", 2)
	top.FundedRaw = "800000"
	top.FirstDay = "2026-10-11"
	top.LastDay = "2026-10-12"
	reject("missing top-up", OperatorBatch{Reserves: []Reserve{base, top}})
	l := fixture.ledger
	if query(t, l, "SELECT count(*)::text FROM l18_inbox") != "0" {
		t.Fatal("partial commit")
	}
	daily.Proof = fmt.Sprintf("0x%064x", 3)
	node.transfer(daily.Proof, actorA, actorC, 1000000)
	_, err := run(OperatorBatch{Funding: []Funding{daily}, Reserves: []Reserve{base}})
	check(err)
	const originalDigest = "ee74b273e4bf0be4033aa3a2166bfa19c61b7363ca282e961ceb2fb33e795e8f"
	if got := query(t, l, "SELECT digest FROM l18_inbox WHERE identity=$1", "fund:"+base.Proof); got != originalDigest {
		t.Fatalf("Treasury reserve digest changed: %s", got)
	}
	if query(t, l, "SELECT proof FROM l18_funding WHERE day=$1", daily.Day) != daily.Proof {
		t.Fatal("dated proof displaced")
	}
	wrong = base
	wrong.LastDay = "2026-10-20"
	reject("altered schedule", OperatorBatch{Reserves: []Reserve{wrong}})
	// Ending a version later leaves its deposit valid; other terms do not.
	for key, p := range s.authority.programs {
		changed := p
		changed.CashbackStartHeight, changed.CashbackEndHeight = "1", ""
		s.authority.programs[key] = changed
		reject("altered terms", OperatorBatch{Reserves: []Reserve{base}})
		changed = p
		changed.CashbackEndHeight = "99"
		s.authority.programs[key] = changed
		_, err := run(OperatorBatch{Reserves: []Reserve{base}})
		check(err)
		s.authority.programs[key] = p
	}
	reused := daily
	reused.Proof = base.Proof
	reused.FundedRaw = base.FundedRaw
	reject("reserve as daily", OperatorBatch{Funding: []Funding{reused}})
	reusedReserve := base
	reusedReserve.Proof = daily.Proof
	reusedReserve.FundedRaw = daily.FundedRaw
	reject("daily as reserve", OperatorBatch{Reserves: []Reserve{reusedReserve}})
	node.transfer(top.Proof, actorA, actorC, 800000)
	day = day.AddDate(0, 0, 1)
	feed, err := run(OperatorBatch{Reserves: []Reserve{base, top}})
	check(err)
	check(feed.ReserveCheck(true)(ctx))
	if query(t, l, "SELECT string_agg(funded::text,',' ORDER BY day) FROM l18_funding") != "1000000,1000000,1000000" {
		t.Fatal("daily cap or top-up")
	}
	day = day.AddDate(0, 0, 1)
	check(feed.RunOnce(ctx))
	if feed.ReserveCheck(true)(ctx) == nil {
		t.Fatal("expired reserve")
	}
	// A fresh partial reserve cannot refill an already allocated day.
	partial := base
	partial.FirstDay = "2026-10-13"
	partial.Proof = fmt.Sprintf("0x%064x", 4)
	partial.FundedRaw = "25"
	node.transfer(partial.Proof, actorA, actorC, 25)
	feed, err = run(OperatorBatch{Reserves: []Reserve{base, top, partial}})
	check(err)
	if feed.ReserveCheck(true)(ctx) == nil || query(t, l, "SELECT funded::text FROM l18_funding WHERE day=$1", partial.FirstDay) != "25" {
		t.Fatal("partial day")
	}
	l.authority = syntheticAuthority{}
	a := award("cashback:partial", actorB)
	a.Day = partial.FirstDay
	day = day.AddDate(0, 0, 1)
	liability, err := l.Accrue(ctx, a)
	check(err)
	if liability.PayableRaw != "25" {
		t.Fatal(liability)
	}
	a.Identity = "cashback:next"
	a.Provenance = strings.TrimSuffix(a.Provenance, ":0") + ":1"
	liability, err = l.Accrue(ctx, a)
	check(err)
	if liability.Status != "unfunded" {
		t.Fatal(liability)
	}
}

// Pin the approved address independently of the implementation.
const testOperationsWallet = "0x12598f221f1e645322c7665537d4ab130281f51d"

func reserveFeed(t *testing.T, s *SettlementService, batch OperatorBatch, day *time.Time) *OperatorFeed {
	t.Helper()
	raw, err := json.Marshal(batch)
	if err != nil {
		t.Fatal(err)
	}
	feed, err := s.DocumentFeed(raw, actorA, "")
	if err != nil {
		t.Fatal(err)
	}
	feed.now = func() time.Time { return *day }
	return feed
}

func TestReserveSenderRestrictions(t *testing.T) {
	ctx := context.Background()
	fixture, node, s, _ := operatorFixture(t)
	day := time.Date(2026, 10, 10, 0, 0, 0, 0, time.UTC)
	daily := funding()
	base := Reserve{Proof: daily.Proof, Asset: USDL, FundedRaw: daily.FundedRaw, FirstDay: daily.Day, Allocations: []Allocation{{daily.Program, daily.Version, daily.FundedRaw}}}
	empty := func(t *testing.T) {
		t.Helper()
		if got := query(t, fixture.ledger, "SELECT ((SELECT count(*) FROM l18_inbox) + (SELECT count(*) FROM l18_funding))::text"); got != "0" {
			t.Fatalf("rejected document left %s rows", got)
		}
	}
	for _, tc := range []struct {
		name, from, to, second, firstDay string
		raw                              int
		want                             error
	}{
		{"third wallet", actorB, actorC, "", daily.Day, 1000000, ErrUnavailable},
		{"wrong receiver", testOperationsWallet, actorB, "", daily.Day, 1000000, ErrUnavailable},
		{"wrong amount", testOperationsWallet, actorC, "", daily.Day, 999999, ErrConflict},
		{"late", testOperationsWallet, actorC, "", "2026-10-09", 1000000, ErrConflict},
		{"two operations", testOperationsWallet, actorC, testOperationsWallet, daily.Day, 1000000, ErrConflict},
		{"two Treasury", actorA, actorC, actorA, daily.Day, 1000000, ErrConflict},
		{"both senders", actorA, actorC, testOperationsWallet, daily.Day, 1000000, ErrConflict},
	} {
		t.Run(tc.name, func(t *testing.T) {
			r := base
			r.FirstDay = tc.firstDay
			node.transfer(r.Proof, tc.from, tc.to, tc.raw)
			if tc.second != "" {
				receipt := node.receipts[r.Proof].(map[string]any)
				node.transfer(r.Proof, tc.second, tc.to, tc.raw)
				second := node.receipts[r.Proof].(map[string]any)["logs"].([]any)[0].(map[string]any)
				second["logIndex"] = "0x1"
				receipt["logs"] = append(receipt["logs"].([]any), second)
				node.receipts[r.Proof] = receipt
			}
			feed := reserveFeed(t, s, OperatorBatch{Reserves: []Reserve{r}}, &day)
			if err := feed.RunOnce(ctx); !errors.Is(err, tc.want) {
				t.Fatalf("got %v, want %v", err, tc.want)
			}
			empty(t)
		})
	}
	t.Run("dated funding", func(t *testing.T) {
		node.transfer(daily.Proof, testOperationsWallet, actorC, 1000000)
		feed := reserveFeed(t, s, OperatorBatch{Funding: []Funding{daily}}, &day)
		if err := feed.RunOnce(ctx); !errors.Is(err, ErrUnavailable) {
			t.Fatal("dated funding from operations", err)
		}
		empty(t)
	})
	t.Run("unknown payer", func(t *testing.T) {
		raw, err := json.Marshal(OperatorBatch{Reserves: []Reserve{base}})
		if err != nil {
			t.Fatal(err)
		}
		raw = bytes.Replace(raw, []byte(`"proof":`), []byte(`"payer":"`+actorB+`","proof":`), 1)
		if _, err = s.DocumentFeed(raw, actorA, ""); !errors.Is(err, ErrInvalid) {
			t.Fatal("payer field", err)
		}
		empty(t)
	})
}

func TestReserveOperationsTopUp(t *testing.T) {
	ctx := context.Background()
	fixture, node, s, _ := operatorFixture(t)
	counter := &depositCounter{RPC: node}
	s.authority.creator.rpc = counter
	day := time.Date(2026, 10, 10, 0, 0, 0, 0, time.UTC)
	daily := funding()
	old := Reserve{Proof: daily.Proof, Asset: USDL, FundedRaw: daily.FundedRaw, FirstDay: daily.Day, Allocations: []Allocation{{daily.Program, daily.Version, daily.FundedRaw}}}
	node.transfer(old.Proof, actorA, actorC, 1000000)
	batch := OperatorBatch{Reserves: []Reserve{old}}
	if err := reserveFeed(t, s, batch, &day).RunOnce(ctx); err != nil || counter.reads.Load() != 1 {
		t.Fatal("Treasury deposit", err, counter.reads.Load())
	}
	// The first application already checked tomorrow. Advance to open a fresh day.
	day = day.AddDate(0, 0, 1)
	top := old
	top.Proof = fmt.Sprintf("0x%064x", 2)
	top.FirstDay = day.Format(time.DateOnly)
	top.LastDay = top.FirstDay
	node.transfer(top.Proof, testOperationsWallet, actorC, 1000000)
	batch.Reserves = append(batch.Reserves, top)
	if err := reserveFeed(t, s, batch, &day).RunOnce(ctx); err != nil || counter.reads.Load() != 2 {
		t.Fatal("operations top-up", err, counter.reads.Load())
	}
	l := fixture.ledger
	snapshot := "SELECT jsonb_agg(to_jsonb(f) ORDER BY day)::text FROM l18_funding f"
	before := query(t, l, snapshot)
	if got := query(t, l, "SELECT count(*)::text FROM l18_funding WHERE funded=1000000 AND treasury=$1", daily.Treasury); got != "2" || !strings.Contains(before, top.Proof) {
		t.Fatal("missing draw or changed Treasury", before)
	}
	restarted, err := NewRuntimeLedger(l.pool, l.schema, l.service, s.authority, l.epochGuard)
	if err != nil {
		t.Fatal(err)
	}
	s, err = NewSettlementService(restarted, s.authority)
	if err != nil {
		t.Fatal(err)
	}
	if err = reserveFeed(t, s, batch, &day).RunOnce(ctx); err != nil || counter.reads.Load() != 2 || query(t, restarted, snapshot) != before {
		t.Fatal("restart changed draws or reread receipt", err, counter.reads.Load())
	}
	batch.Reserves[1].LastDay = "2026-10-12"
	if err = reserveFeed(t, s, batch, &day).RunOnce(ctx); !errors.Is(err, ErrConflict) || counter.reads.Load() != 2 {
		t.Fatal("changed last day", err, counter.reads.Load())
	}
}

func TestReserveOperationsNineDays(t *testing.T) {
	ctx := context.Background()
	fixture, node, s, _ := operatorFixture(t)
	daily := funding()
	cash, err := s.authority.Program(daily.Program, daily.Version)
	if err != nil {
		t.Fatal(err)
	}
	cash.ID, cash.DailyCapRaw, cash.CashbackBPS, cash.CashbackStartHeight = "cashback", "100000000", 100, "1"
	ref := cash
	ref.ID, ref.CashbackBPS = "referral", 0
	for _, p := range []Program{cash, ref} {
		s.authority.programs[fingerprint([]string{p.ID, p.Version})] = p
	}
	day := time.Date(2026, 12, 26, 0, 0, 0, 0, time.UTC)
	r := Reserve{Proof: daily.Proof, Asset: USDL, FundedRaw: "1800000000", FirstDay: "2026-12-26", LastDay: "2027-01-03",
		Allocations: []Allocation{{cash.ID, cash.Version, "100000000"}, {ref.ID, ref.Version, "100000000"}}}
	node.transfer(r.Proof, testOperationsWallet, actorC, 1800000000)
	feed := reserveFeed(t, s, OperatorBatch{Reserves: []Reserve{r}}, &day)
	for n := 1; n <= 9; n++ {
		if err = feed.RunOnce(ctx); err != nil {
			t.Fatal(err)
		}
		if err = feed.ReserveCheck(false)(ctx); err != nil {
			t.Fatal(err)
		}
		if got := query(t, fixture.ledger, "SELECT string_agg(program || '=' || funded::text, ',' ORDER BY program) FROM l18_funding WHERE day=$1 AND treasury=$2", day.Format(time.DateOnly), cash.Treasury); got != "cashback=100000000,referral=100000000" {
			t.Fatalf("day %d draws: %s", n, got)
		}
		err = feed.ReserveCheck(true)(ctx)
		if n < 9 && err != nil || n == 9 && (err == nil || !strings.Contains(err.Error(), "2027-01-04")) {
			t.Fatalf("day %d tomorrow check: %v", n, err)
		}
		day = day.AddDate(0, 0, 1)
	}
	if got := query(t, fixture.ledger, "SELECT sum(funded)::text FROM l18_funding"); got != r.FundedRaw {
		t.Fatal("total draws", got)
	}
	if err = feed.RunOnce(ctx); err != nil || feed.ReserveCheck(false)(ctx) == nil || query(t, fixture.ledger, "SELECT count(*)::text FROM l18_funding") != "18" {
		t.Fatal("day ten must remain unfunded", err)
	}
}

func versionedReserveFeed(t *testing.T, day *time.Time, reserves ...Reserve) (*OperatorFeed, *Ledger) {
	t.Helper()
	fixture, node, s, _ := operatorFixture(t)
	daily := funding()
	cash, err := s.authority.Program(daily.Program, daily.Version)
	if err != nil {
		t.Fatal(err)
	}
	cash.ID, cash.CashbackBPS, cash.CashbackStartHeight = "cashback", 100, "1"
	next, ref := cash, cash
	next.Version = "v2"
	ref.ID, ref.CashbackBPS = "referral", 0
	for _, p := range []Program{cash, next, ref} {
		s.authority.programs[fingerprint([]string{p.ID, p.Version})] = p
	}
	for i := range reserves {
		r := &reserves[i]
		r.Proof, r.Asset = fmt.Sprintf("0x%064x", i+1), USDL
		raw, err := strconv.Atoi(r.FundedRaw)
		if err != nil {
			t.Fatal(err)
		}
		node.transfer(r.Proof, testOperationsWallet, actorC, raw)
	}
	return reserveFeed(t, s, OperatorBatch{Reserves: reserves}, day), fixture.ledger
}

func TestReserveVersionRollover(t *testing.T) {
	ctx := context.Background()
	day := time.Date(2026, 12, 26, 0, 0, 0, 0, time.UTC)
	ref := Allocation{"referral", "v1", "1000000"}
	feed, ledger := versionedReserveFeed(t, &day,
		Reserve{FirstDay: "2026-12-16", LastDay: "2026-12-20", FundedRaw: "10000000",
			Allocations: []Allocation{{"cashback", "v1", "1000000"}, ref}},
		Reserve{FirstDay: "2026-12-26", LastDay: "2027-01-03", FundedRaw: "18000000",
			Allocations: []Allocation{{"cashback", "v2", "1000000"}, ref}},
	)
	for n := 0; n < 10; n++ {
		if err := feed.RunOnce(ctx); err != nil {
			t.Fatal(err)
		}
		for offset := 0; offset <= 1; offset++ {
			date := day.AddDate(0, 0, offset).Format(time.DateOnly)
			err := feed.ReserveCheck(offset == 1)(ctx)
			if date <= "2027-01-03" {
				if err != nil {
					t.Fatalf("%s should be funded: %v", date, err)
				}
				continue
			}
			want := fmt.Sprintf("reward funding shortfall: %s referral/v1 fundedRaw=0 targetRaw=1000000 %s cashback/v2 fundedRaw=0 targetRaw=1000000 ", date, date)
			if err == nil || err.Error() != want {
				t.Fatalf("%s shortfall: got %v, want %q", date, err, want)
			}
		}
		day = day.AddDate(0, 0, 1)
	}
	if got := query(t, ledger, "SELECT count(*)::text FROM l18_funding WHERE funded=1000000"); got != "18" {
		t.Fatal("expected nine days of both draws, got", got)
	}
}

func TestReserveVersionShortfall(t *testing.T) {
	ctx := context.Background()
	for _, tc := range []struct {
		name, last, replacement string
	}{
		{"gap", "2026-12-05", "2026-12-08"},
		{"exhausted overlap", "2026-12-07", "2026-12-06"},
		{"single version", "2026-12-05", ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			day := time.Date(2026, 12, 5, 0, 0, 0, 0, time.UTC)
			reserves := []Reserve{{FirstDay: "2026-12-01", LastDay: tc.last, FundedRaw: "1000000",
				Allocations: []Allocation{{"cashback", "v1", "1000000"}}}}
			if tc.replacement != "" {
				reserves = append(reserves, Reserve{FirstDay: tc.replacement, FundedRaw: "2000000",
					Allocations: []Allocation{{"cashback", "v2", "1000000"}}})
			}
			feed, _ := versionedReserveFeed(t, &day, reserves...)
			// Use the last of v1's balance on the 5th.
			if err := feed.RunOnce(ctx); err != nil {
				t.Fatal(err)
			}
			day = day.AddDate(0, 0, 1)
			if err := feed.RunOnce(ctx); err != nil {
				t.Fatal(err)
			}
			for offset := 0; offset <= 1; offset++ {
				date := day.AddDate(0, 0, offset).Format(time.DateOnly)
				if err := feed.ReserveCheck(offset == 1)(ctx); err == nil || !strings.Contains(err.Error(), date+" cashback/v1 fundedRaw=0") {
					t.Fatalf("%s missing v1 shortfall: %v", date, err)
				}
			}
		})
	}
}

func TestReserveTreasuryEqualOperationsWallet(t *testing.T) {
	ctx := context.Background()
	_, node, s, _ := operatorFixture(t)
	daily := funding()
	program, err := s.authority.Program(daily.Program, daily.Version)
	if err != nil {
		t.Fatal(err)
	}
	program.Treasury = testOperationsWallet
	s.authority.programs[fingerprint([]string{program.ID, program.Version})] = program
	reserve := Reserve{Proof: daily.Proof, Asset: USDL, FundedRaw: daily.FundedRaw, FirstDay: daily.Day, Allocations: []Allocation{{daily.Program, daily.Version, daily.FundedRaw}}}
	node.transfer(reserve.Proof, testOperationsWallet, program.Custody, 1000000)
	day := time.Date(2026, 10, 10, 0, 0, 0, 0, time.UTC)
	if err = reserveFeed(t, s, OperatorBatch{Reserves: []Reserve{reserve}}, &day).RunOnce(ctx); err != nil {
		t.Fatal(err)
	}
}

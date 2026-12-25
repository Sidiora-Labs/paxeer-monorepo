package l18

import (
	"context"
	"encoding/json"
	"errors"
	"math/big"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"reflect"
	"sort"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/shared/db/production/coordinatortest"
	iface "github.com/Sidiora-Technologies/KindleLaunch/shared/interfaces/v2"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/queue"
	"github.com/jackc/pgx/v5/pgxpool"
)

// cashbackRefusingNode fails every node read and counts it: the cashback page
// is read from the reward ledger alone.
type cashbackRefusingNode struct {
	mu    sync.Mutex
	calls int
}

func (n *cashbackRefusingNode) CallContext(context.Context, any, string, ...any) error {
	n.mu.Lock()
	defer n.mu.Unlock()
	n.calls++
	return errors.New("cashback rewards must not read the node")
}

func (n *cashbackRefusingNode) count() int {
	n.mu.Lock()
	defer n.mu.Unlock()
	return n.calls
}

type cashbackProgramFixture struct {
	service *JourneyService
	ledger  *Ledger
	admin   *pgxpool.Pool
	node    *cashbackRefusingNode
	owner   string
}

func newCashbackProgramFixture(t *testing.T) cashbackProgramFixture {
	t.Helper()
	ctx := context.Background()
	database := coordinatortest.Bootstrap(t, os.Getenv("PNL_TEST_POSTGRES_DSN"), "pnl_runtime")
	admin, err := pgxpool.New(ctx, database.AdminDSN)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(admin.Close)
	pool, err := pgxpool.New(ctx, database.Runtimes["pnl_runtime"].DSN)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	guard, err := queue.NewEpochGuard("recovery", coordinatortest.Epoch, coordinatortest.Region)
	if err != nil {
		t.Fatal(err)
	}
	ledger, err := NewRuntimeLedger(pool, "pnl", "cashback-program", syntheticAuthority{}, guard.Assert)
	if err != nil {
		t.Fatal(err)
	}
	node := &cashbackRefusingNode{}
	creator := NewCreator(node, time.Now)
	creator.committed = func(context.Context) (Checkpoint, error) { return Checkpoint{}, ErrUnavailable }
	service, err := NewJourneyService(ledger, creator, []byte(strings.Repeat("c", 32)), time.Now, strings.Repeat("a", 64), strings.Repeat("b", 64))
	if err != nil {
		t.Fatal(err)
	}
	if service, err = service.WithSourceStream("cashback_program"); err != nil {
		t.Fatal(err)
	}
	return cashbackProgramFixture{service: service, ledger: ledger, admin: admin, node: node, owner: actorA}
}

func (f cashbackProgramFixture) http(wallet string) HTTP {
	return HTTP{Service: f.service, Authenticate: func(*http.Request) (Actor, error) { return Actor{Wallet: wallet}, nil }}
}

// accrue books one cashback award through the same ledger call the referral
// campaign's cashback accrual makes.
func (f cashbackProgramFixture) accrue(t *testing.T, campaign, beneficiary, kind, eligible string, log int) Liability {
	t.Helper()
	provenance := "125:0x" + strings.Repeat("d", 64) + ":" + strconv.Itoa(log)
	identity, err := CashbackAwardIdentity(campaign, "v1", provenance)
	if err != nil {
		t.Fatal(err)
	}
	a := Award{Identity: identity, Program: campaign, Version: "v1", Day: "2026-10-10", Asset: USDL, Beneficiary: beneficiary, Kind: kind, EligibleRaw: eligible, Provenance: provenance}
	if kind == sourceReferral {
		a.Referred = actorC
		if a.Identity, err = ReferralAwardIdentity(campaign, "v1", actorC); err != nil {
			t.Fatal(err)
		}
	}
	out, err := f.ledger.Accrue(context.Background(), a)
	if err != nil {
		t.Fatal(err)
	}
	return out
}

func (f cashbackProgramFixture) fund(t *testing.T, campaign, raw string) {
	t.Helper()
	if _, err := f.admin.Exec(context.Background(), `INSERT INTO pnl.l18_funding(program,version,day,asset,treasury,adapter,proof,funded,daily_cap,beneficiary_cap) VALUES($1,'v1','2026-10-10',$2,$3,'synthetic-fixture-authority',$4,$5,$5,$5)`, campaign, USDL, actorB, "0x"+strings.Repeat("f", 63)+strconv.Itoa(len(campaign)%10), raw); err != nil {
		t.Fatal(err)
	}
}

func cashbackRequest(t *testing.T, h HTTP, query string) (int, []byte) {
	t.Helper()
	response := httptest.NewRecorder()
	h.Rewards(response, httptest.NewRequest(http.MethodGet, "/v2/me/rewards?"+query, nil))
	return response.Code, response.Body.Bytes()
}

func decodeCashbackPage(t *testing.T, h HTTP, query string) iface.RewardsResponse {
	t.Helper()
	status, raw := cashbackRequest(t, h, query)
	if status != http.StatusOK {
		t.Fatalf("cashback rewards status=%d body=%s", status, raw)
	}
	if err := iface.ValidateJSON("RewardsResponse", raw); err != nil {
		t.Fatalf("cashback rewards contract: %v body=%s", err, raw)
	}
	var page iface.RewardsResponse
	if err := json.Unmarshal(raw, &page); err != nil {
		t.Fatal(err)
	}
	return page
}

func TestRewardsCashbackProgramAnswersFromLedger(t *testing.T) {
	f := newCashbackProgramFixture(t)
	ctx := context.Background()
	f.fund(t, "spring", "1000000")
	funded := f.accrue(t, "spring", f.owner, "cashback", "700000", 1)
	paid := f.accrue(t, "spring", f.owner, "cashback", "200000", 2)
	unfunded := f.accrue(t, "autumn", f.owner, "cashback", "50000", 3)
	f.accrue(t, "spring", f.owner, sourceReferral, "90000", 4)
	f.accrue(t, "spring", actorB, "cashback", "10000", 5)
	if funded.Status != "funded" || paid.Status != "funded" || unfunded.Status != "unfunded" {
		t.Fatalf("fixture awards funded=%+v paid=%+v unfunded=%+v", funded, paid, unfunded)
	}
	if _, err := f.admin.Exec(ctx, `UPDATE pnl.l18_awards SET status='paid' WHERE identity=$1`, paid.Identity); err != nil {
		t.Fatal(err)
	}
	expected := []iface.Reward{
		{AssetAddress: USDL, ClaimableRaw: "700000", ClaimedRaw: "0", EarnedRaw: "700000", ProgramId: "cashback", RewardId: funded.Identity, Wallet: f.owner},
		{AssetAddress: USDL, ClaimableRaw: "0", ClaimedRaw: "200000", EarnedRaw: "200000", ProgramId: "cashback", RewardId: paid.Identity, Wallet: f.owner},
		{AssetAddress: USDL, ClaimableRaw: "0", ClaimedRaw: "0", EarnedRaw: "0", ProgramId: "cashback", RewardId: unfunded.Identity, Wallet: f.owner},
	}
	sort.Slice(expected, func(i, j int) bool { return expected[i].RewardId < expected[j].RewardId })

	page := decodeCashbackPage(t, f.http(f.owner), "programId=cashback&limit=50")
	if !reflect.DeepEqual(page.Data.Items, expected) || page.NextCursor != nil || page.Quality != "complete" {
		t.Fatalf("cashback page=%+v expected=%+v", page, expected)
	}
	if calls := f.node.count(); calls != 0 {
		t.Fatalf("cashback rewards read the node %d times", calls)
	}

	other := decodeCashbackPage(t, f.http(actorC), "programId=cashback&limit=50")
	if len(other.Data.Items) != 0 || other.NextCursor != nil {
		t.Fatalf("a wallet without cashback sees rows: %+v", other)
	}

	if status, raw := cashbackRequest(t, f.http(f.owner), "programId=other&limit=50"); status != http.StatusUnprocessableEntity {
		t.Fatalf("unknown program status=%d body=%s", status, raw)
	}
	unauthenticated := HTTP{Service: f.service, Authenticate: func(*http.Request) (Actor, error) { return Actor{}, ErrUnauthorized }}
	if status, raw := cashbackRequest(t, unauthenticated, "programId=cashback&limit=50"); status != http.StatusUnauthorized {
		t.Fatalf("signed-out cashback status=%d body=%s", status, raw)
	}
}

func TestRewardsCashbackProgramPagesWithBoundCursor(t *testing.T) {
	f := newCashbackProgramFixture(t)
	ids := []string{}
	for i := 1; i <= 3; i++ {
		ids = append(ids, f.accrue(t, "spring", f.owner, "cashback", strconv.Itoa(i*1000), i).Identity)
	}
	sort.Strings(ids)
	h := f.http(f.owner)
	first := decodeCashbackPage(t, h, "programId=cashback&limit=2")
	if len(first.Data.Items) != 2 || first.Data.Items[0].RewardId != ids[0] || first.Data.Items[1].RewardId != ids[1] || first.NextCursor == nil {
		t.Fatalf("first cashback page=%+v ids=%v", first, ids)
	}
	cursor := url.QueryEscape(*first.NextCursor)
	second := decodeCashbackPage(t, h, "programId=cashback&limit=2&cursor="+cursor)
	if len(second.Data.Items) != 1 || second.Data.Items[0].RewardId != ids[2] || second.NextCursor != nil {
		t.Fatalf("second cashback page=%+v ids=%v", second, ids)
	}
	creatorCursor := f.service.cursor(rewardCursor{Wallet: f.owner, Program: "creator_fees", After: "1", Block: Checkpoint{1, "0x" + strings.Repeat("e", 64)}, Expires: time.Now().Add(time.Minute).Unix(), Resource: "rewards", SchemaMajor: 2, Interface: f.service.interfaceDigest})
	for name, attempt := range map[string]struct {
		h     HTTP
		query string
	}{
		"creator fee cursor": {h, "programId=cashback&limit=2&cursor=" + url.QueryEscape(creatorCursor)},
		"other wallet":       {f.http(actorB), "programId=cashback&limit=2&cursor=" + cursor},
		"altered cursor":     {h, "programId=cashback&limit=2&cursor=" + url.QueryEscape("x"+*first.NextCursor)},
	} {
		if status, raw := cashbackRequest(t, attempt.h, attempt.query); status != http.StatusUnprocessableEntity {
			t.Fatalf("%s: status=%d body=%s", name, status, raw)
		}
	}
	if calls := f.node.count(); calls != 0 {
		t.Fatalf("cashback rewards read the node %d times", calls)
	}
}

func TestCashbackSummaryAcrossPages(t *testing.T) {
	f := newCashbackProgramFixture(t)
	f.fund(t, "spring", "1000000000000000000000")
	f.fund(t, "fall", "1000000000000000000000")
	f.accrue(t, "spring", actorB, "cashback", "10", 901)
	h := f.http(f.owner)
	var last string
	for n := 0; n <= 70; n++ {
		if n > 0 {
			a := f.accrue(t, []string{"spring", "fall"}[n%2], f.owner, "cashback", strconv.FormatInt(9007199254740992+int64(n), 10), n)
			status := []string{"pending_review", "funded", "paid", "pending_investigation"}[n%4]
			if _, err := f.admin.Exec(context.Background(), "UPDATE pnl.l18_awards SET status=$2 WHERE identity=$1", a.Identity, status); err != nil {
				t.Fatal(err)
			}
			if status == "paid" {
				last = a.PayableRaw
				if _, err := f.admin.Exec(context.Background(), `INSERT INTO pnl.l18_entries(identity,asset,debit_account,credit_account,raw,rule_version,service_identity,provenance)
    SELECT identity,asset,'user_payable:'||beneficiary,'settled:'||beneficiary,payable,version,'fixture',provenance FROM pnl.l18_awards WHERE identity=$1`, a.Identity); err != nil {
					t.Fatal(err)
				}
			}
		}
		if n != 0 && n != 1 && n != 70 {
			continue
		}
		var funded, paid, earned big.Int
		count := 0
		q := "programId=cashback&limit=17"
		cursor := ""
		var summary PayoutSummary
		for {
			page := decodeCashbackPage(t, h, q+cursor)
			code, body := cashbackRequest(t, h, q+cursor+"&summary=1")
			var out struct{ Summary PayoutSummary }
			if code != 200 || json.Unmarshal(body, &out) != nil {
				t.Fatalf("%d %s", code, body)
			}
			if cursor != "" && !reflect.DeepEqual(summary, out.Summary) {
				t.Fatal("summary changed with cursor")
			}
			summary = out.Summary
			for _, row := range page.Data.Items {
				count++
				if count > n {
					t.Fatal("extra award")
				}
				for sum, raw := range map[*big.Int]string{&funded: string(row.ClaimableRaw), &paid: string(row.ClaimedRaw), &earned: string(row.EarnedRaw)} {
					value, ok := new(big.Int).SetString(raw, 10)
					if !ok {
						t.Fatal(raw)
					}
					sum.Add(sum, value)
				}
			}
			if page.NextCursor == nil {
				break
			}
			cursor = "&cursor=" + url.QueryEscape(*page.NextCursor)
		}
		review := new(big.Int).Sub(&earned, &funded)
		review.Sub(review, &paid)
		if count != n || summary.FundedRaw != funded.String() || summary.PaidRaw != paid.String() || summary.PendingReviewRaw != review.String() || summary.Settlement.Available || (last == "") != (summary.LastPaidRaw == nil) || last != "" && *summary.LastPaidRaw != last {
			t.Fatalf("%d awards: %+v", count, summary)
		}
		t.Logf("%d awards funded=%s paid=%s review=%s last=%s", count, &funded, &paid, review, last)
	}
}

func TestSummarySaysWhenTheDayHasNoReserve(t *testing.T) {
	f := newCashbackProgramFixture(t)
	f.ledger.dispatch = true
	f.ledger.contractLane = true
	ctx := context.Background()
	fund := func(program, day, raw, proof string) {
		t.Helper()
		if _, err := f.admin.Exec(ctx, `INSERT INTO pnl.l18_funding(program,version,day,asset,treasury,adapter,proof,funded,daily_cap,beneficiary_cap)
 VALUES($1,'v1',(now() AT TIME ZONE 'UTC')::date+$2::int,$3,$4,'RewardPayout',$5,$6,$6,$6)`, program, day, USDL, actorB, proof, raw); err != nil {
			t.Fatal(err)
		}
	}
	expect := func(kind, campaign, reason string) {
		t.Helper()
		tx, err := f.ledger.begin(ctx)
		if err != nil {
			t.Fatal(err)
		}
		defer func() { _ = tx.Rollback(ctx) }()
		got, err := f.ledger.summary(ctx, tx, f.owner, kind, campaign)
		if err != nil || got.Settlement.Reason != reason || got.Settlement.Available != (reason == "") {
			t.Fatalf("%s %s: %+v %v, want reason %q", kind, campaign, got.Settlement, err, reason)
		}
	}
	if _, err := f.admin.Exec(ctx, "UPDATE pnl.l18_dispatch SET reason=''"); err != nil {
		t.Fatal(err)
	}
	expect("cashback", "", payoutEmpty)
	fund("cashback", "-1", "100", "yesterday")
	fund("cashback", "1", "100", "tomorrow")
	fund("spring", "0", "0", "empty")
	expect("cashback", "", payoutEmpty)
	expect("referral", "spring", payoutEmpty)
	fund("cashback", "0", "100", "today")
	expect("cashback", "", "")
	expect("referral", "spring", payoutEmpty)
	if _, err := f.admin.Exec(ctx, "UPDATE pnl.l18_dispatch SET reason='deployment unavailable'"); err != nil {
		t.Fatal(err)
	}
	expect("cashback", "", payoutPaused)
	expect("referral", "spring", payoutPaused)
}

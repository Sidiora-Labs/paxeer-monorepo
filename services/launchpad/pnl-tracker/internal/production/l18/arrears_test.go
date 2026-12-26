package l18

import (
	"context"
	"crypto/sha256"
	"fmt"
	"os"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/ethereum/go-ethereum/common"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type arrear struct{ day, wallet, raw string }

// postArrears runs the operation the way an operator does: the approved list
// and the posting in one transaction.
func postArrears(ctx context.Context, pool *pgxpool.Pool, list ...arrear) error {
	return postNamed(ctx, pool, arrearSum(list), list...)
}

// postNamed posts a list under a checksum of the caller's choice.
func postNamed(ctx context.Context, pool *pgxpool.Pool, sum string, list ...arrear) error {
	posting, err := os.ReadFile("../../../operations/arrears.sql")
	if err != nil {
		return err
	}
	return pgx.BeginFunc(ctx, pool, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, `SET LOCAL search_path=pnl,pg_catalog; CREATE TEMP TABLE arrears_approved(day date, wallet text, raw numeric) ON COMMIT DROP`); err != nil {
			return err
		}
		for _, a := range list {
			if _, err := tx.Exec(ctx, `INSERT INTO arrears_approved VALUES($1::text::date,$2,$3::text::numeric)`, a.day, a.wallet, a.raw); err != nil {
				return err
			}
		}
		if _, err := tx.Exec(ctx, `SELECT set_config('arrears.list_sha256',$1,true)`, sum); err != nil {
			return err
		}
		_, err := tx.Exec(ctx, string(posting))
		return err
	})
}

// arrearSum names a list the way the migration does.
func arrearSum(list []arrear) string {
	lines := make([]string, len(list))
	for i, a := range list {
		lines[i] = a.day + " " + a.wallet + " " + a.raw
	}
	slices.Sort(lines)
	return fmt.Sprintf("%x", sha256.Sum256([]byte(strings.Join(lines, "\n"))))
}

func undoArrears(ctx context.Context, pool *pgxpool.Pool, first, last string) error {
	undo, err := os.ReadFile("../../../operations/arrears-undo.sql")
	if err != nil {
		return err
	}
	return pgx.BeginFunc(ctx, pool, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, `SELECT set_config('search_path','pnl,pg_catalog',true),set_config('arrears.first',$1,true),set_config('arrears.last',$2,true)`, first, last); err != nil {
			return err
		}
		_, err := tx.Exec(ctx, string(undo))
		return err
	})
}

func arrearAward(t *testing.T, l *Ledger, day, who, raw string, n int) string {
	t.Helper()
	return arrearVersion(t, l, "v1", day, who, raw, n)
}

func arrearVersion(t *testing.T, l *Ledger, version, day, who, raw string, n int) string {
	t.Helper()
	provenance := fmt.Sprintf("125:0x%064x:%d", 0xa11, n)
	id, err := CashbackAwardIdentity("cashback", version, provenance)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = l.Accrue(context.Background(), Award{Identity: id, Program: "cashback", Version: version, Day: day, Asset: USDL, Beneficiary: who, Kind: "cashback", EligibleRaw: raw, Provenance: provenance}); err != nil {
		t.Fatal(err)
	}
	return id
}

func arrearFund(t *testing.T, l *Ledger, day, treasury, raw string) {
	t.Helper()
	if err := l.Fund(context.Background(), Funding{"cashback", "v1", day, USDL, treasury, payoutAdapter, "0x" + strings.Repeat("0", 54) + strings.ReplaceAll(day, "-", "") + "00", raw, "500000000", "25000000"}); err != nil {
		t.Fatal(err)
	}
}

func TestArrearsPosting(t *testing.T) {
	f := newCashbackProgramFixture(t)
	ctx := context.Background()
	// A new database, where every migration runs: nothing owed, nothing written.
	for _, err := range []error{postArrears(ctx, f.admin, arrear{"2026-12-21", actorA, "1"}), undoArrears(ctx, f.admin, "2026-12-21", "2026-12-21")} {
		if err != nil || query(t, f.ledger, "SELECT ((SELECT count(*) FROM l18_inbox)+(SELECT count(*) FROM l18_funding))::text") != "0" {
			t.Fatalf("a database without awards: %v", err)
		}
	}
	date := func(back int) string { return time.Now().UTC().AddDate(0, 0, -back).Format(time.DateOnly) }
	state := func() string {
		return query(t, f.ledger, `SELECT (SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.day),'[]') FROM l18_funding x)::text||(SELECT jsonb_agg(to_jsonb(x) ORDER BY x.identity) FROM l18_awards x)::text||(SELECT count(*) FROM l18_entries)::text||(SELECT count(*) FROM l18_outbox)::text||(SELECT count(*) FROM l18_inbox)::text`)
	}
	refuse := func(want string, list ...arrear) {
		t.Helper()
		before := state()
		err := postArrears(ctx, f.admin, list...)
		if err == nil || !strings.Contains(err.Error(), want) {
			t.Fatalf("got %v want %s", err, want)
		}
		if state() != before {
			t.Fatal("a refused posting wrote")
		}
	}
	arrearAward(t, f.ledger, date(5), actorA, "1", 900)
	refuse("no paid day", arrear{date(5), actorA, "1"})
	arrearFund(t, f.ledger, date(6), actorC, "100000000")

	// Four days back: 25 a person, first posted first.
	first := arrearAward(t, f.ledger, date(4), actorA, "20000000", 1)
	second := arrearAward(t, f.ledger, date(4), actorA, "9000000", 2)
	third := arrearAward(t, f.ledger, date(4), actorA, "4000000", 3)
	arrearAward(t, f.ledger, date(4), actorB, "300", 4)
	// Three days back: 100 a day, the fifth person gets what is left.
	var crowd []string
	for n := 0; n < 5; n++ {
		who := fmt.Sprintf("0x%040x", 0xc0+n)
		crowd = append(crowd, who)
		arrearAward(t, f.ledger, date(3), who, []string{"25000000", "25000000", "24000000", "25000000", "25000000"}[n], 10+n)
	}
	// Two days back: a day that has its own row gives only what it has left.
	arrearAward(t, f.ledger, date(2), actorB, "7000000", 20)
	arrearFund(t, f.ledger, date(2), actorB, "10000000")
	arrearAward(t, f.ledger, date(2), actorA, "6000000", 21)
	arrearVersion(t, f.ledger, "v2", date(2), actorC, "6000000", 22) // its version has no row that day
	// Yesterday the terms changed: both versions under one limit a person (A)
	// and one total a day (the last wallet gets what is left of the 100).
	arrearAward(t, f.ledger, date(1), actorA, "20000000", 40)
	changed := arrearVersion(t, f.ledger, "v2", date(1), actorA, "9000000", 41)
	arrearVersion(t, f.ledger, "v2", date(1), actorA, "8000000", 47)
	arrearAward(t, f.ledger, date(1), crowd[0], "25000000", 42)
	arrearVersion(t, f.ledger, "v2", date(1), crowd[1], "25000000", 43)
	arrearVersion(t, f.ledger, "v2", date(1), crowd[2], "24000000", 44)
	arrearAward(t, f.ledger, date(1), actorB, "700", 45)
	arrearVersion(t, f.ledger, "v2", date(1), crowd[3], "9000000", 46)
	list := []arrear{
		{date(4), actorA, "25000000"}, {date(4), actorB, "300"},
		{date(1), actorA, "25000000"}, {date(1), crowd[0], "25000000"}, {date(1), crowd[1], "25000000"}, {date(1), crowd[2], "24000000"}, {date(1), actorB, "700"}, {date(1), crowd[3], "999300"},
		{date(3), crowd[0], "25000000"}, {date(3), crowd[1], "25000000"}, {date(3), crowd[2], "24000000"}, {date(3), crowd[3], "25000000"}, {date(3), crowd[4], "1000000"},
		{date(2), actorB, "4000000"},
	}

	refuse("not the named list")
	if err := postNamed(ctx, f.admin, arrearSum(list[1:]), list...); err == nil || !strings.Contains(err.Error(), "not the named list") {
		t.Fatalf("another checksum: %v", err)
	}
	for _, raw := range []string{"24999999", "25000001"} {
		wrong := append([]arrear{{date(4), actorA, raw}}, list[1:]...)
		refuse("not the approved list", wrong...)
	}
	refuse("not the approved list", list[1:]...)
	refuse("not the approved list", append([]arrear{{date(3), actorC, "1"}}, list...)...)
	arrearAward(t, f.ledger, date(0), actorB, "5", 30)
	refuse("is not over", append([]arrear{{date(0), actorB, "5"}}, list...)...)
	if err := postArrears(ctx, f.ledger.pool, list...); err == nil {
		t.Fatal("the running service's role could raise an award")
	}

	if err := postArrears(ctx, f.admin, list...); err != nil {
		t.Fatal(err)
	}
	expect := func(want, sql string, args ...any) {
		t.Helper()
		if got := query(t, f.ledger, sql, args...); got != want {
			t.Fatalf("%s got %s want %s", sql, got, want)
		}
	}
	expect("20000000 funded", "SELECT payable||' '||status FROM l18_awards WHERE identity=$1", first)
	expect("5000000 funded", "SELECT payable||' '||status FROM l18_awards WHERE identity=$1", second)
	expect("0 unfunded", "SELECT payable||' '||status FROM l18_awards WHERE identity=$1", third)
	expect("25000300 25000300 "+actorC, "SELECT funded||' '||reserved||' '||treasury FROM l18_funding WHERE day=$1::text::date", date(4))
	expect("100000000 100000000", "SELECT funded||' '||reserved FROM l18_funding WHERE day=$1::text::date", date(3))
	expect("5000000 funded", "SELECT payable||' '||status FROM l18_awards WHERE identity=$1", changed)
	expect("v1 45000700 45000700, v2 54999300 54999300", "SELECT string_agg(version||' '||funded||' '||reserved,', ' ORDER BY version) FROM l18_funding WHERE day=$1::text::date", date(1))
	expect("10000000 10000000 "+actorB, "SELECT funded||' '||reserved||' '||treasury FROM l18_funding WHERE day=$1::text::date", date(2))
	// Outside the list nothing moved: the day before and the open day.
	expect("0 unfunded", "SELECT payable||' '||status FROM l18_awards WHERE day=$1::text::date", date(5))
	expect("0 unfunded", "SELECT payable||' '||status FROM l18_awards WHERE day=$1::text::date", date(0))
	// Books: what is promised to people equals what the days hold reserved.
	expect("t", "SELECT ((SELECT sum(raw) FROM l18_entries WHERE credit_account LIKE 'user_payable:%')=(SELECT sum(payable) FROM l18_awards) AND (SELECT sum(reserved) FROM l18_funding)=(SELECT sum(payable) FROM l18_awards))::text::char(1)")
	expect("16 5000000 funded "+actorA, "SELECT (SELECT count(*) FROM l18_outbox WHERE identity LIKE 'raise:%')||' '||(payload->>'payableRaw')||' '||(payload->>'status')||' '||(payload->>'beneficiary') FROM l18_outbox WHERE identity='raise:'||$1::text", second)

	refuse("already posted", list...)
	refuse("already posted", append([]arrear{{date(5), actorA, "1"}}, list...)...)

	// The way back, as long as no payout carries the awards.
	if err := undoArrears(ctx, f.admin, date(5), date(1)); err == nil {
		t.Fatal("undid a posting that was never made")
	}
	if err := undoArrears(ctx, f.admin, date(4), date(1)); err != nil {
		t.Fatal(err)
	}
	expect("6000000", "SELECT sum(payable)::text FROM l18_awards")
	expect("6000000", "SELECT sum(reserved)::text FROM l18_funding")
	expect("0", "SELECT (sum(raw) FILTER (WHERE credit_account LIKE 'user_payable:%')-sum(raw) FILTER (WHERE debit_account LIKE 'user_payable:%')-6000000)::text FROM l18_entries")
	expect("0 unfunded", "SELECT payable||' '||status FROM l18_awards WHERE identity=$1", first)
	if err := undoArrears(ctx, f.admin, date(4), date(1)); err == nil {
		t.Fatal("undone twice")
	}
}

// The awards raised by the posting are paid by the unchanged dispatcher, from
// money that already lies in the contract.
func TestArrearsPaid(t *testing.T) {
	runPayoutRig(t, func(ctx context.Context, r payoutRig) {
		check := func(err error) {
			t.Helper()
			if err != nil {
				t.Fatal(err)
			}
		}
		r.send(USDL, "mint(address,uint256)", common.LeftPadBytes(common.HexToAddress(r.contract).Bytes(), 32), word(753247185))
		date := func(back int) string { return time.Now().UTC().AddDate(0, 0, -back).Format(time.DateOnly) }
		arrearFund(t, r.ledger, date(6), r.owner, "100000000")
		list := []arrear{
			{date(5), actorA, "25000000"}, {date(5), actorB, "1100000"},
			{date(1), actorA, "12125"},
		}
		// Sums that need the caps, and a wallet the dispatcher already paid.
		arrearAward(t, r.ledger, date(5), actorA, "24000000", 1)
		arrearAward(t, r.ledger, date(5), actorB, "1100000", 2)
		arrearAward(t, r.ledger, date(5), actorA, "3000000", 3)
		arrearAward(t, r.ledger, date(1), actorA, "12000", 4)
		arrearVersion(t, r.ledger, "v2", date(1), actorA, "125", 7)
		// An ordinary award of another day, paid in the same round.
		arrearFund(t, r.ledger, date(2), r.owner, "400")
		arrearAward(t, r.ledger, date(2), actorB, "400", 6)
		check(postArrears(ctx, r.admin, list...))
		d, err := ConfigureDispatcher(ctx, r.ledger, r.client, "payout_test", []Program{{Custody: r.contract, AdapterCodeHash: r.codeHash, Adapter: payoutAdapter, Asset: USDL}})
		check(err)
		r.advance()
		check(d.RunOnce(ctx))
		receipt := r.receipt(query(t, r.ledger, "SELECT tx_hash FROM l18_batch_sends ORDER BY submitted_at DESC LIMIT 1"))
		if receipt.Status != 1 || len(receipt.Logs) != 8 {
			t.Fatalf("expected four payments, status %d logs %d", receipt.Status, len(receipt.Logs))
		}
		r.index(receipt)
		r.advance()
		check(d.RunOnce(ctx))
		for _, c := range [][2]string{
			{"6 paid", "SELECT count(*)||' '||min(status) FROM l18_awards WHERE payable>0"},
			{"26112525", "SELECT sum(raw)::text FROM l18_entries WHERE credit_account LIKE 'settled:%'"},
			{"4", "SELECT count(*)::text FROM l18_batch_items WHERE paid_tx IS NOT NULL"},
		} {
			if got := query(t, r.ledger, c[1]); got != c[0] {
				t.Fatalf("%s got %s want %s", c[1], got, c[0])
			}
		}
		if err := undoArrears(ctx, r.admin, date(5), date(1)); err == nil || !strings.Contains(err.Error(), "already carries") {
			t.Fatalf("undid what is paid: %v", err)
		}
		// A paid wallet is not raised again for the same day.
		arrearAward(t, r.ledger, date(2), actorB, "500", 5)
		_, err = r.admin.Exec(ctx, "UPDATE pnl.l18_funding SET funded=funded+500")
		check(err)
		if err := postArrears(ctx, r.admin, arrear{date(2), actorB, "500"}); err == nil || !strings.Contains(err.Error(), "not the approved list") {
			t.Fatalf("a wallet already paid that day was raised: %v", err)
		}
	})
}

package l18

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/ethereum/go-ethereum/common"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

const (
	namedDay = "2026-12-26"
	namedA   = "0x111111111111111111111111111111111111a9a9"
	namedB   = "0x2222222222222222222222222222222222228423"
	namedC   = "0x33333333333333333333333333333333333313b3"
)

var namedAwards = []struct{ id, wallet, raw string }{
	{"cashback:87f89608d7a34e4c76e31bbb7c11fed81b096bcd1449d8c5c5fa73335e9e051f", namedA, "1634269"},
	{"cashback:a458b34467e1a926799230ca5a3ad7dd5ee5470cc20b03418437d5d6cf5e30c0", namedB, "750000"},
	{"cashback:f1b404802b0592fe37d7e5d02ca08e18033725346f9c49f91898333a23bf8022", namedC, "151499"},
	{"cashback:10509eff2e0fb016935803d52aa69109f4c14f67d8af78e21b206c93bd6ee4d8", namedB, "58926"},
	{"cashback:c15ce097172a313415e7c37eed1c1c6c8e5bfa79c042645bc58a8984692eec3b", namedB, "223067"},
}

func namedScripts(t *testing.T) (string, string) {
	t.Helper()
	read := func(path string) string {
		t.Helper()
		b, err := os.ReadFile(filepath.Join(fixtureRoot(), path))
		if err != nil {
			t.Fatal(err)
		}
		return string(b)
	}
	post := read("migrations/180007.sql")
	const dir = "services/launchpad/pnl-tracker/operations/"
	if !strings.HasSuffix(post, read(dir+"arrears-named.sql")) {
		t.Fatal("migration and posting differ")
	}
	return post, read(dir + "arrears-named-undo.sql")
}

// Keep this one-day operation testable after its deadline. Only the database
// clock is replaced in the test copy. The registered file has no override.
func atNamedTime(post, instant string) string {
	return strings.Replace(post, "clock_timestamp()", "timestamptz '"+instant+"+00'", 1)
}

func namedExec(t *testing.T, f cashbackProgramFixture, sql string) {
	t.Helper()
	if _, err := f.admin.Exec(context.Background(), sql); err != nil {
		t.Fatal(err)
	}
}

func namedExpect(t *testing.T, f cashbackProgramFixture, want, sql string, args ...any) {
	t.Helper()
	if got := query(t, f.ledger, sql, args...); got != want {
		t.Fatalf("%s got %s want %s", sql, got, want)
	}
}

func seedNamed(t *testing.T, f cashbackProgramFixture) string {
	t.Helper()
	ctx := context.Background()
	for i, a := range namedAwards {
		liability, err := f.ledger.Accrue(ctx, Award{Identity: a.id, Program: "cashback", Version: "v2", Day: namedDay, Asset: USDL, Beneficiary: a.wallet, Kind: "cashback", EligibleRaw: a.raw, Provenance: fmt.Sprintf("125:0x%064x:%d", 0x26, i)})
		if err != nil || liability.Status != "unfunded" {
			t.Fatalf("seed award %d: %v %s", i, err, liability.Status)
		}
	}
	// A sixth, unlisted unfunded award stays untouched, even for the same wallet.
	other := arrearVersion(t, f.ledger, "v2", namedDay, namedB, "19", 90)
	if err := f.ledger.Fund(ctx, Funding{"cashback", "v2", namedDay, USDL, actorC, payoutAdapter, "0x" + strings.Repeat("a", 64), "100000000", "500000000", "25000000"}); err != nil {
		t.Fatal(err)
	}
	arrearVersion(t, f.ledger, "v2", namedDay, namedB, "1000000", 91)
	return other
}

// Each variation starts with the same committed fixture. Roll back the bad
// input separately from the savepoint used to run the posting.
func namedRefusal(t *testing.T, f cashbackProgramFixture, setup, script, code string) {
	t.Helper()
	ctx := context.Background()
	tx, err := f.admin.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(ctx)
	if _, err = tx.Exec(ctx, "SET LOCAL search_path=pnl,pg_catalog;"+setup); err != nil {
		t.Fatal(err)
	}
	snapshot := func() string {
		var s string
		err := tx.QueryRow(ctx, `SELECT jsonb_build_array(
   (SELECT jsonb_agg(x ORDER BY identity) FROM l18_inbox x),
   (SELECT jsonb_agg(x ORDER BY proof) FROM l18_funding x),
   (SELECT jsonb_agg(x ORDER BY identity) FROM l18_awards x),
   (SELECT jsonb_agg(x ORDER BY sequence) FROM l18_entries x),
   (SELECT jsonb_agg(x ORDER BY sequence) FROM l18_outbox x))::text`).Scan(&s)
		if err != nil {
			t.Fatal(err)
		}
		return s
	}
	before := snapshot()
	err = pgx.BeginFunc(ctx, tx, func(sub pgx.Tx) error { _, err := sub.Exec(ctx, script); return err })
	var pe *pgconn.PgError
	if !errors.As(err, &pe) || pe.Code != code {
		t.Fatalf("got %v, want SQLSTATE %s", err, code)
	}
	if snapshot() != before {
		t.Fatal("refusal changed the books")
	}
}

func TestArrearsNamed(t *testing.T) {
	f := newCashbackProgramFixture(t)
	migration, undo := namedScripts(t)
	namedExec(t, f, migration)
	namedExec(t, f, undo)
	namedExpect(t, f, "0", "SELECT count(*)::text FROM l18_inbox")
	post := atNamedTime(migration, "2026-12-26 23:59:59")
	other := seedNamed(t, f)
	const item = `INSERT INTO l18_batches(digest,contract,signer,chain_id) VALUES('b','c','s',125);
 INSERT INTO l18_batch_items(item_id,batch,position,programme,period,wallet,raw)
 VALUES('i','b',0,0,date '2026-12-26'-date '1970-01-01','` + namedB + `',1000000)`
	for _, tc := range []struct{ name, setup, script, code string }{
		{"total", "", strings.Replace(post, ",750000)", ",750001)", 1), "AR101"},
		{"duplicate", "", strings.Replace(post, namedAwards[1].id, namedAwards[0].id, 1), "AR101"},
		{"checksum", "", strings.Replace(post, "list_sha256 = '", "list_sha256 = '0", 1), "AR102"},
		{"missingFunding", "UPDATE l18_funding SET version='v1'", post, "AR104"},
		{"adapter", "UPDATE l18_funding SET adapter='other'", post, "AR105"},
		{"missingAward", "DELETE FROM l18_awards WHERE eligible=750000", post, "AR106"},
		{"payout", item, post, "AR107"},
		{"funded", "UPDATE l18_funding SET funded=3817760", post, "AR108"},
		{"dailyCap", "UPDATE l18_funding SET daily_cap=3817760", post, "AR108"},
		{"walletCap", "UPDATE l18_funding SET beneficiary_cap=2031992", post, "AR109"},
		{"closed", "", atNamedTime(migration, "2026-12-27 00:00:00"), "AR110"},
		{"event", "DELETE FROM l18_outbox WHERE identity='award:" + namedAwards[0].id + "'", post, "AR111"},
		{"noPosting", "", undo, "AR112"},
	} {
		t.Run(tc.name, func(t *testing.T) { namedRefusal(t, f, tc.setup, tc.script, tc.code) })
	}
	for _, change := range []string{"program='other'", "version='v1'", "day=day-1", "asset='other'", "kind='referral'", "status='pending_review'", "payable=1", "eligible=750001"} {
		t.Run(strings.Split(change, "=")[0], func(t *testing.T) {
			namedRefusal(t, f, "UPDATE l18_awards SET "+change+" WHERE eligible=750000", post, "AR106")
		})
	}
	namedExec(t, f, post)
	namedRefusal(t, f, "", post, "AR103")
	namedRefusal(t, f, "UPDATE l18_funding SET reserved=1000000", undo, "AR113")
	namedRefusal(t, f, "UPDATE l18_awards SET status='pending_review' WHERE eligible=750000", undo, "AR115")
	namedExpect(t, f, "100000000 3817761", "SELECT funded||' '||reserved FROM l18_funding")
	namedExpect(t, f, "unfunded 0", "SELECT status||' '||payable FROM l18_awards WHERE identity=$1", other)
	for _, a := range namedAwards {
		namedExpect(t, f, "1", `SELECT count(*)::text FROM l18_awards w JOIN l18_entries e USING(identity)
   JOIN l18_outbox o ON o.identity='raise:'||w.identity
   WHERE w.identity=$1 AND w.payable::text=$2 AND w.beneficiary=$3 AND w.status='funded'
    AND e.raw=w.payable AND e.service_identity='arrears-posting' AND e.rule_version='v2'
    AND e.provenance=w.provenance AND e.asset=w.asset AND e.debit_account='treasury_reserved:'||$4::text
    AND e.credit_account='user_payable:'||w.beneficiary AND o.topic='reward.liability'
    AND o.payload->>'payableRaw'=$2 AND o.payload->>'status'='funded' AND o.payload->>'beneficiary'=$3`, a.id, a.raw, a.wallet, actorC)
	}
	// The runtime caps a later ordinary award at 25m minus the existing 2,031,993.
	later := arrearVersion(t, f.ledger, "v2", namedDay, namedB, "24000000", 92)
	namedExpect(t, f, "22968007", "SELECT payable::text FROM l18_awards WHERE identity=$1", later)
	namedExec(t, f, undo)
	namedExpect(t, f, "100000000 23968007", "SELECT funded||' '||reserved FROM l18_funding")
	namedExpect(t, f, "5 2817761", `SELECT count(*)||' '||sum(e.raw) FROM l18_entries e JOIN l18_entries u USING(identity)
  JOIN l18_awards w USING(identity) JOIN l18_outbox o ON o.identity='unraise:'||w.identity
  WHERE e.service_identity='arrears-posting' AND u.service_identity='arrears-undo'
   AND (e.raw,e.credit_account,e.debit_account)=(u.raw,u.debit_account,u.credit_account)
   AND w.payable=0 AND w.status='unfunded' AND o.payload->>'payableRaw'='0' AND o.payload->>'status'='unfunded'`)
	namedRefusal(t, f, "", undo, "AR112")
	namedRefusal(t, f, "", post, "AR103")
}

// Queue both real writers on a third transaction's funding lock. Observe
// each wait in PostgreSQL before letting either writer proceed.
func TestArrearsNamedConcurrent(t *testing.T) {
	for _, tc := range []struct{ name, eligible, paid, reserved, refusal string }{
		{"postingFirst", "24000000", "22968007", "26785768", ""},
		{"tradeFirst", "22000000", "22000000", "25817761", ""},
		{"tradeConsumesCap", "24000000", "24000000", "25000000", "AR109"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := newCashbackProgramFixture(t)
			seedNamed(t, f)
			migration, _ := namedScripts(t)
			post := atNamedTime(migration, "2026-12-26 04:00:00")
			ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
			defer cancel()
			gate, err := f.admin.Begin(ctx)
			if err != nil {
				t.Fatal(err)
			}
			defer gate.Rollback(ctx)
			if _, err = gate.Exec(ctx, "SELECT FROM pnl.l18_funding FOR UPDATE"); err != nil {
				t.Fatal(err)
			}
			waitBehind := func(blocker uint32) uint32 {
				t.Helper()
				for {
					var pid uint32
					err := f.admin.QueryRow(ctx, `SELECT pid FROM pg_stat_activity
      WHERE datname=current_database() AND $1=ANY(pg_blocking_pids(pid))`, blocker).Scan(&pid)
					if err == nil {
						return pid
					}
					if !errors.Is(err, pgx.ErrNoRows) {
						t.Fatal(err)
					}
					time.Sleep(5 * time.Millisecond)
				}
			}
			posted, traded := make(chan error, 1), make(chan error, 1)
			posting := func() { _, err := f.admin.Exec(ctx, post); posted <- err }
			trade := func() {
				_, err := f.ledger.Accrue(ctx, Award{Identity: "cashback:concurrent", Program: "cashback", Version: "v2", Day: namedDay, Asset: USDL, Beneficiary: namedB, Kind: "cashback", EligibleRaw: tc.eligible, Provenance: fmt.Sprintf("125:0x%064x:99", 0x26)})
				traded <- err
			}
			first, second := trade, posting
			if tc.name == "postingFirst" {
				first, second = posting, trade
			}
			go first()
			pid := waitBehind(gate.Conn().PgConn().PID())
			go second()
			waitBehind(pid)
			if err := gate.Commit(ctx); err != nil {
				t.Fatal(err)
			}
			if err := <-traded; err != nil {
				t.Fatal(err)
			}
			err = <-posted
			var pe *pgconn.PgError
			if tc.refusal == "" && err != nil || tc.refusal != "" && (!errors.As(err, &pe) || pe.Code != tc.refusal) {
				t.Fatalf("posting: %v, want %q", err, tc.refusal)
			}
			namedExpect(t, f, tc.paid, "SELECT payable::text FROM l18_awards WHERE identity='cashback:concurrent'")
			namedExpect(t, f, tc.reserved, "SELECT reserved::text FROM l18_funding")
			namedExpect(t, f, tc.reserved, "SELECT sum(payable)::text FROM l18_awards")
		})
	}
}

func TestArrearsNamedPayout(t *testing.T) {
	runPayoutRig(t, func(ctx context.Context, r payoutRig) {
		check := func(err error) {
			t.Helper()
			if err != nil {
				t.Fatal(err)
			}
		}
		f := r.cashbackProgramFixture
		seedNamed(t, f)
		migration, undo := namedScripts(t)
		namedExec(t, f, atNamedTime(migration, "2026-12-26 04:00:00"))
		r.send(USDL, "mint(address,uint256)", common.LeftPadBytes(common.HexToAddress(r.contract).Bytes(), 32), word(100000000))
		d, err := ConfigureDispatcher(ctx, r.ledger, r.client, "payout_test", []Program{{Custody: r.contract, AdapterCodeHash: r.codeHash, Adapter: payoutAdapter, Asset: USDL}})
		check(err)
		midnight := time.Date(2026, 12, 27, 0, 0, 0, 0, time.UTC)
		day := uint32(midnight.Unix()/86400) - 1
		check(pgx.BeginFunc(ctx, r.ledger.pool, func(tx pgx.Tx) error {
			if _, err := tx.Exec(ctx, "SET LOCAL search_path=pnl"); err != nil {
				return err
			}
			groups, err := d.candidates(ctx, tx, day)
			if len(groups) != 0 {
				return fmt.Errorf("open day has %d groups", len(groups))
			}
			return err
		}))
		state, err := d.snapshot(ctx)
		check(err)
		if state.day <= day {
			check(r.client.CallContext(ctx, nil, "evm_setNextBlockTimestamp", midnight.Unix()))
			check(r.client.CallContext(ctx, nil, "evm_mine"))
		}
		r.advance()
		check(d.RunOnce(ctx))
		namedExpect(t, f, "3 3817761", "SELECT count(*)||' '||sum(raw) FROM l18_batch_items")
		namedExpect(t, f, "13b3 151499 1,8423 2031993 4,a9a9 1634269 1", `
   SELECT string_agg(right(wallet,4)||' '||raw||' '||members,',' ORDER BY right(wallet,4)) FROM (
    SELECT i.wallet,i.raw,count(*) members FROM l18_batch_items i JOIN l18_batch_members m USING(item_id)
    JOIN l18_awards w ON w.identity=m.award_id
    WHERE i.programme=0 AND i.period=$1 AND i.wallet=w.beneficiary AND m.raw=w.payable
    GROUP BY i.wallet,i.raw HAVING sum(m.raw)=i.raw) x`, day)
		namedRefusal(t, f, "", undo, "AR114")
		receipt := r.receipt(query(t, r.ledger, "SELECT tx_hash FROM l18_batch_sends"))
		if receipt.Status != 1 || len(receipt.Logs) != 6 {
			t.Fatalf("payout status %d logs %d", receipt.Status, len(receipt.Logs))
		}
		r.index(receipt)
		r.advance()
		check(d.RunOnce(ctx))
		namedExpect(t, f, "6 3817761", "SELECT count(*)||' '||sum(payable) FROM l18_awards WHERE status='paid'")
		namedRefusal(t, f, "", undo, "AR114")
	})
}

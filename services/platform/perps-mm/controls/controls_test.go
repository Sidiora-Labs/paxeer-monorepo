package controls

import (
	"fmt"
	"math/big"
	"os"
	"strings"
	"testing"

	"github.com/Sidiora-Labs/Paxeer-X-Network/modules/perps/keeper"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/recorder"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/risk"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/sim"
)

func TestCommands(t *testing.T) {
	c := Defaults("house", 1, []int{0, 1}, 400, start+86400000)
	d, path, auth := openTest(t, c)
	q := command("stop")
	for _, mode := range []os.FileMode{0000, 0444, 0640, 0700} {
		must(t, os.Chmod(auth, mode))
		if d.Execute(start, q) == nil {
			t.Fatal(mode)
		}
	}
	must(t, os.Chmod(auth, 0600))
	must(t, os.Symlink(auth, auth+"-link"))
	d.auth = auth + "-link"
	if d.Execute(start, q) == nil {
		t.Fatal("symlink")
	}
	d.auth = auth + "-missing"
	if d.Execute(start, q) == nil {
		t.Fatal("missing")
	}
	d.auth = auth
	change := command("set")
	change.Evidence = "offline replay"
	change.Rollback = "previous"
	change.Tested = true
	change.ExpiresMS = start + 700000
	change.Name = "age.checkMS"
	for _, n := range []int64{-1, 0, 800, 1601} {
		change.Value = n
		if d.Execute(start, change) == nil {
			t.Fatal(n)
		}
	}
	change.Value = 1200
	must(t, d.Execute(start, change))
	must(t, d.Execute(start, command("pull")))
	if d.Mode(0) != "pull" || d.Mode(1) != "" {
		t.Fatal("market scope")
	}
	must(t, d.Execute(start, command("reduce-only")))
	if d.Mode(0) != "pull" || d.Mode(1) != "reduce-only" {
		t.Fatal("precedence")
	}
	must(t, d.Execute(start, q))
	must(t, d.Execute(start, command("pull-all")))
	must(t, d.Close())
	reopened, err := Open(path, auth, c, start+1)
	must(t, err)
	defer reopened.Close()
	if reopened.Mode(1) != "stop" || reopened.cfg.CheckMS != 1200 {
		t.Fatal("restart")
	}
	tip := reopened.journal.Tip()
	must(t, reopened.Execute(start+1, q))
	if reopened.journal.Tip() != tip {
		t.Fatal("duplicate")
	}
	q.Reason = "different"
	if reopened.Execute(start+1, q) == nil {
		t.Fatal("ID conflict")
	}
}

func TestResume(t *testing.T) {
	c := Defaults("house", 1, []int{0}, 60000, start+86400000)
	d, _, _ := openTest(t, c)
	must(t, d.Execute(start, command("stop")))
	q := command("resume")
	q.Tested = true
	q.IncidentCleared = true
	q.Evidence = "replay"
	q.Rollback = "stop"
	q.ExpiresMS = c.ExpiresMS
	for i := int64(0); i <= 10; i++ {
		now := start + i*60000
		n := 0
		e := Evidence{State: recorder.State{Head: recorder.Head{Height: uint64(i + 1), Hash: fmt.Sprint(i + 1), Parent: fmt.Sprint(i)}, Digest: "d", Orders: map[string]recorder.Order{}}, Decision: recorder.Intent{Market: "0", Decision: "d", Frame: fmt.Sprint(i + 1), Action: "hold"}, Cursor: recorder.Cursor{Sequence: uint64(i + 1), Digest: "d"}, FrameMS: now, DecisionMS: now, JournalMS: now,
			Observation: Observation{House: "house", Hash: fmt.Sprint(i + 1), Epoch: 1, Count: &n, Positions: map[int]Amount{}, Pending: []string{}, HeartbeatMS: now, ExposureMS: now, RiskMS: now, ReferenceMS: now, Risk: &risk.Control{}, Reconciled: true, RecoveryClear: true, Warm: true, VenueOpen: true, LedgerOK: true, GasOK: true, NonceOK: true, WriterOK: true}}
		e.Reference = price(now, "hash", uint64(i+1))
		tick(t, d, now, e)
		if i < 10 && d.Execute(now, q) == nil {
			t.Fatal("early")
		}
	}
	if d.Mode(0) != "stop" {
		t.Fatal("automatic release")
	}
	bad := q
	bad.Person = " "
	if d.Execute(start+600000, bad) == nil {
		t.Fatal("anonymous reset")
	}
	bad = q
	bad.Reason = ""
	if d.Execute(start+600000, bad) == nil {
		t.Fatal("unexplained reset")
	}
	must(t, d.Execute(start+600000, q))
	if d.Mode(0) != "" || d.restartBP != 2500 {
		t.Fatal("reset")
	}
}

func TestBridge(t *testing.T) {
	u := risk.Units
	l := Ledger{Day: day, Opening: u(100), Closing: u(130), Start: map[int]Holding{0: {u(1), u(100), u(101)}}, End: map[int]Holding{0: {u(1), u(120), u(122)}},
		Fills:   []Fill{{ID: "a", Market: 0, MS: start, Base: u(1), Price: u(108), Fair: u(110), Fee: u(1)}, {ID: "b", Market: 0, MS: start + 1, Base: u(-1), Price: u(116), Fair: u(115), Fee: u(-1)}},
		Funding: u(-2), Transfers: u(4), Gas: u(3), Deficit: u(1)}
	b := Reconcile(l)
	if b.Stop || usd(b.Spread) != "3" || usd(b.Inventory) != "25" || usd(b.Basis) != "1" || usd(b.Net) != "23" {
		t.Fatal(b)
	}
	l.Fills[1].ID = "a"
	if !Reconcile(l).Stop {
		t.Fatal("duplicate fill")
	}
}

func TestLedgerAndPage(t *testing.T) {
	r := setup(t)
	d, path, _ := openTest(t, r.c)
	e := r.sample(t)
	if !tick(t, d, r.now, e).Ready {
		t.Fatal("not ready")
	}
	r.step(t, sim.Call{Account: "alice", Op: "place", Type: 4, TIF: 1, USD: "600"})
	v, err := r.s.Snapshot()
	must(t, err)
	first := v.Blocks[0].Frame
	last := v.Blocks[len(v.Blocks)-1].Frame
	h := last.Accounts["house"]
	if len(h.Positions) != 1 {
		t.Fatal(last.Receipts)
	}
	var fee Amount
	for _, receipt := range last.Receipts {
		for _, event := range receipt.Events {
			if event.Name == "Fill" {
				must(t, fee.UnmarshalText([]byte(event.Args["makerFeeUsd"])))
			}
		}
	}
	e = r.sample(t)
	e.Risk.Rules = []risk.Rule{{Action: risk.Widen, Reason: "inventory warning"}}
	if !tick(t, d, r.now, e).Ready {
		t.Fatal("unexpected stop")
	}
	l := Ledger{Day: day, Opening: risk.Raw(first.Accounts["house"].Margin.Equity.BigInt()), Closing: risk.Raw(h.Margin.Equity.BigInt()),
		Start: map[int]Holding{0: {Fair: risk.Units(60000), Mark: risk.Raw(first.Markets[0].State.MarkPrice.ToBig())}},
		End:   map[int]Holding{0: {Base: e.Positions[0], Fair: risk.Units(60000), Mark: risk.Raw(last.Markets[0].State.MarkPrice.ToBig())}},
		Fills: []Fill{{ID: "maker-1", Episode: "sweep", MS: r.now, Base: e.Positions[0], Fair: risk.Units(60000), Price: risk.Units(59940), Fee: fee}}}
	must(t, d.Execute(r.now, command("pull-all")))
	for i := 0; i < 3; i++ {
		p, err := d.DrainStep(r.now, r.s, r.m)
		must(t, err)
		if p.Clear {
			break
		}
		r.step(t)
	}
	must(t, d.Execute(r.now, command("stop")))
	// Close on an actual keeper read at the end of the UTC day.
	r.now = start + 86400000 - 401
	r.step(t)
	v, err = r.s.Snapshot()
	must(t, err)
	closing := v.Blocks[len(v.Blocks)-1].Frame
	// Use the pre-settlement basis. The closing position already includes the debit.
	payment, err := keeper.FundingOwed(h.Positions[0], closing.Markets[0].State.FundingIndex)
	must(t, err)
	l.Funding = risk.Raw(payment.Usd.BigInt())
	l.Closing = risk.Raw(closing.Accounts["house"].Margin.Equity.BigInt())
	end := l.End[0]
	end.Mark = risk.Raw(closing.Markets[0].State.MarkPrice.ToBig())
	l.End[0] = end
	b, err := d.RecordDay(r.now, l)
	must(t, err)
	if b.Stop || fee.Raw().Sign() <= 0 {
		t.Fatalf("ledger %+v, bridge %+v", l, b)
	}
	page, err := Page(path, day, r.c)
	must(t, err)
	for _, part := range []string{"BTC", "inventory warning", "drill", "verified zero", "STOP", "realised spread", "pull-all", "Residue bound 0"} {
		if !strings.Contains(page, part) {
			t.Fatal(page)
		}
	}
	if dest := os.Getenv("OWNER_PAGE"); dest != "" {
		must(t, os.WriteFile(dest, []byte(page), 0644))
	}
	d2, path2, _ := openTest(t, r.c)
	l.Closing = sum(l.Closing, risk.Raw(big.NewInt(1)))
	b, err = d2.RecordDay(r.now, l)
	must(t, err)
	if !b.Stop || b.Residue.String() != "1" || d2.Mode(0) != "stop" {
		t.Fatal(b)
	}
	page, err = Page(path2, day, r.c)
	must(t, err)
	if !strings.Contains(page, "ledger gap 1 raw USD") {
		t.Fatal(page)
	}
}

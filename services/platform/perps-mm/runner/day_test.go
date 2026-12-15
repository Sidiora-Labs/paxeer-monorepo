package runner

import (
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/replay"
	"testing"
)

func TestDayJoin(t *testing.T) {
	for _, fast := range []bool{false, true} {
		s := replay.Day(false)
		s.Blocks = s.Blocks[:24]
		if fast {
			for i := range s.Blocks {
				s.Blocks[i].TimeMS = block(int64(i + 1)).TimeMS
			}
		}
		o, _, e := run(t.TempDir(), Defaults(), s, Summary{})
		if e != nil {
			t.Fatalf("fast %t stop %s err %s", fast, o.Stop, e)
		}
		t.Log(o.Stop, len(o.Orders), len(o.FillOrders), o.Bridge.Residue)
		if !complete(o) || !o.Residual.Clear || len(o.Orders) == 0 || o.DryCompared != len(o.Orders) || fast && (o.BothMS == 0 || len(o.FillOrders) == 0) {
			t.Fatal("incomplete proof")
		}
		if fast {
			delete(o.FillOrders, o.Ledger.Fills[0].ID)
		} else {
			o.Orders[0].Veto = ""
		}
		if complete(o) {
			t.Fatal("broken evidence accepted")
		}
	}
}

func TestMissingEvidence(t *testing.T) {
	dir := t.TempDir()
	p := assess(dir)
	if len(p.Gates) < len(required)+len(unproven)+5 {
		t.Fatal("gate omitted")
	}
	for _, g := range p.Gates {
		if g.Verdict != "FAIL" || g.Reason != "missing evidence" {
			t.Fatal(g)
		}
	}
	if Check(dir) == nil {
		t.Fatal("absent packet")
	}
}

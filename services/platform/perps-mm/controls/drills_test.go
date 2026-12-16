package controls

import (
	"errors"
	"fmt"
	"math/big"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/recorder"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/reference"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/risk"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/sender"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/sim"
)

const start int64 = 1799971200000
const day = "2027-01-15"

type fixtureSigner struct{}

func (fixtureSigner) Sign(e sender.Envelope, data []byte) ([]byte, error) {
	return append([]byte(e.Digest), data...), nil
}

func must(t *testing.T, err error) {
	t.Helper()
	if err != nil {
		t.Fatal(err)
	}
}

type rig struct {
	s      *sender.Simulator
	m      *sender.Manager
	c      Config
	now    int64
	height int64
	stream string
}

func (r *rig) step(t *testing.T, calls ...sim.Call) {
	t.Helper()
	r.height++
	r.now += 400
	must(t, r.s.Step(sim.Block{Height: r.height, TimeMS: r.now, Prices: []sim.Price{{Index: "60000"}}, Calls: calls}))
	if r.m != nil {
		must(t, r.m.Sync())
	}
}

func setup(t *testing.T) *rig {
	t.Helper()
	s, err := sender.NewSimulator(sim.Scenario{Accounts: map[string]string{"house": "10000", "alice": "3000"}, Blocks: []sim.Block{{Height: 1, TimeMS: start}}}, "house")
	must(t, err)
	r := &rig{s: s, now: start - 400, stream: filepath.Join(t.TempDir(), "stream")}
	r.step(t)
	cfg := sender.Defaults(400 * time.Millisecond)
	cfg.Account = sender.Capacity{Mixed: 60000, Cancel: 2500, Burst: 13, Tail: 800 * time.Millisecond}
	cfg.Markets = map[uint64]sender.Capacity{0: {Mixed: 8000, Cancel: 2500, Burst: 13, Tail: 800 * time.Millisecond}}
	r.m, err = sender.Open(t.TempDir(), "house", cfg, s, fixtureSigner{}, func(sender.State, sender.Envelope) bool { return true })
	must(t, err)
	t.Cleanup(func() { r.m.Close() })
	for _, buy := range []bool{true, false} {
		price := 60060
		if buy {
			price = 59940
		}
		req := sender.Request{Method: sender.Place, Buy: buy, Base: "20000000000000000", Limit: risk.Units(int64(price)).String(), Deadline: uint64(start/1000 + 30), Gas: 300000, PriceWei: "2", Priority: sender.Renewal}
		err := r.m.Dispatch([]sender.Request{req})
		// Fixture fsync can exhaust the sender's real 100 ms approval.
		// Revalidate only an unsigned reservation on the unchanged head.
		if errors.Is(err, sender.ErrApproval) {
			state := r.m.State()
			if n := state.Committed; n < uint64(len(state.Transactions)) && state.Transactions[n].Phase == sender.Reserved {
				err = r.m.Retry(n)
			}
		}
		must(t, err)
		r.step(t)
	}
	v, err := r.s.Snapshot()
	must(t, err)
	r.c = Defaults(recorder.Participant(v.Blocks[0].Frame.Accounts["house"].Record.Address), r.m.State().Epoch, []int{0}, 400, start+86400000)
	return r
}

// Turn a real keeper frame into a canonical recorder checkpoint and
// independently timestamped control inputs. No sender State or Ready bit.
func (r *rig) sample(t *testing.T) Evidence {
	t.Helper()
	v, err := r.s.Snapshot()
	must(t, err)
	b := v.Blocks[len(v.Blocks)-1]
	f := b.Frame
	state := recorder.State{Head: recorder.Head{Height: uint64(f.Height), Unix: uint64(f.TimeMS / 1000), Hash: b.Hash, Parent: b.Parent}, Orders: map[string]recorder.Order{}, Digest: b.Hash}
	for _, o := range f.Orders {
		if o.Status > 1 {
			continue
		}
		state.Orders[o.ID.Dec()] = recorder.Order{Owner: recorder.Participant(o.Account), ID: o.ID.Dec(), Market: fmt.Sprint(o.MarketID), Status: uint8(o.Status), Size: o.SizeBase.Dec(), Filled: o.FilledBase.Dec(), Remaining: new(big.Int).Sub(o.SizeBase.ToBig(), o.FilledBase.ToBig()).String(), Limit: o.LimitPrice.Dec(), Sequence: o.Sequence, Buy: o.IsLong, Deadline: o.Deadline, TIF: uint8(o.TimeInForce), Type: uint8(o.Type), ReduceOnly: o.ReduceOnly}
	}
	a := f.Accounts["house"]
	n := int(a.Record.OpenOrderCount)
	o := Observation{Market: 0, House: r.c.House, Hash: b.Hash, Epoch: r.c.Epoch, Count: &n, Positions: map[int]Amount{}, Pending: []string{}, HeartbeatMS: r.now, ExposureMS: r.now, ReferenceMS: r.now, RiskMS: r.now,
		Reference: price(r.now, b.Hash, uint64(f.Height)),
		Risk:      &risk.Control{}, GasOK: true, NonceOK: true, LedgerOK: true, Reconciled: true, VenueOpen: !f.Paused, WriterOK: true, Warm: true, RecoveryClear: true, IndependentDepth: risk.Units(1250000), Budget: risk.Units(1000), Headroom: risk.Raw(a.Margin.Equity.BigInt())}
	for _, p := range a.Positions {
		n := p.SizeBase.ToBig()
		if !p.IsLong {
			n.Neg(n)
		}
		o.Positions[int(p.MarketID)] = risk.Raw(n)
	}
	path := r.stream
	j, err := recorder.Open(path)
	must(t, err)
	clock := recorder.Clock{UTC: r.now * 1e6, Session: "sim"}
	_, err = j.Append(recorder.Batch{Checkpoint: &state, Records: []recorder.Record{
		{Clock: clock, Block: &recorder.Block{Head: state.Head}},
		{Clock: clock, Intent: &recorder.Intent{Decision: "d", Frame: b.Hash, Market: "0", Action: "keep"}},
		o.Record(clock),
	}})
	must(t, err)
	must(t, j.Close())
	x, err := Read(path)
	must(t, err)
	return x[0]
}

func openTest(t *testing.T, c Config) (*Desk, string, string) {
	t.Helper()
	dir := t.TempDir()
	auth := filepath.Join(dir, "presence")
	must(t, os.WriteFile(auth, nil, 0400))
	path := filepath.Join(dir, "audit")
	d, err := Open(path, auth, c, start)
	must(t, err)
	t.Cleanup(func() {
		if !d.closed {
			d.Close()
		}
	})
	return d, path, auth
}
func tick(t *testing.T, d *Desk, now int64, x Evidence) Health {
	t.Helper()
	h, err := d.Tick(now, map[int]Evidence{0: x})
	must(t, err)
	return h[0]
}
func command(kind string) Command {
	return Command{ID: kind, Kind: kind, Person: "operator", Reason: "drill"}
}

func TestStaleButReady(t *testing.T) {
	r := setup(t)
	base := r.sample(t)
	r.step(t)
	r.sample(t)
	r.step(t)
	fresh := r.sample(t)
	for _, tc := range []struct {
		name   string
		freeze func(*Evidence)
	}{
		{"decision", func(e *Evidence) { e.DecisionMS = base.DecisionMS }},
		{"frame", func(e *Evidence) { e.FrameMS = base.FrameMS }},
		{"journal", func(e *Evidence) { e.JournalMS = base.JournalMS }},
		{"heartbeat/epoch", func(e *Evidence) { e.HeartbeatMS = base.HeartbeatMS }},
		{"reference", func(e *Evidence) { e.ReferenceMS = base.ReferenceMS }},
		{"exposure", func(e *Evidence) { e.ExposureMS = base.ExposureMS }},
		{"risk", func(e *Evidence) { e.RiskMS = base.RiskMS }},
	} {
		t.Run(tc.name, func(t *testing.T) {
			d, path, _ := openTest(t, r.c)
			if h := tick(t, d, base.FrameMS, base); !h.Ready {
				t.Fatal(h)
			}
			if healthy := inspect(r.c, 0, r.now, fresh); !healthy.Ready {
				t.Fatal(healthy)
			}
			stale := fresh
			tc.freeze(&stale)
			h := tick(t, d, r.now, stale)
			if slices.Contains(h.Causes, "journal cursor") || h.Ready || !h.Page || h.Action == "" || !slices.Contains(h.Causes, tc.name) || h.Digest == "" || d.MayAdd(r.now, 0, h.Head.Hash, 1) {
				t.Fatal(h)
			}
			if next := tick(t, d, r.now, fresh); next.Ready || next.Action == "" || next.Digest == h.Digest {
				t.Fatal(next)
			}
			page, err := Page(path, day, r.c)
			must(t, err)
			if !strings.Contains(page, tc.name) {
				t.Fatal(page)
			}
		})
	}
}

func TestMissing(t *testing.T) {
	r := setup(t)
	x := r.sample(t)
	for i, mutate := range []func(*Evidence){
		func(e *Evidence) { e.Risk = nil }, func(e *Evidence) { e.NonceOK = false }, func(e *Evidence) { e.Count = nil }, func(e *Evidence) { e.Reference.Valid = false }, func(e *Evidence) { e.Epoch++ }, func(e *Evidence) { e.GasOK = false }, func(e *Evidence) { e.JournalMS++ }, func(e *Evidence) { e.WriterOK = false }, func(e *Evidence) { e.Positions = nil }, func(e *Evidence) { e.Reference.Checks = nil }, func(e *Evidence) { e.Reference.AggregateAgeMS = r.c.AggregateMS },
	} {
		y := x
		mutate(&y)
		if h := inspect(r.c, 0, r.now, y); h.Ready || h.Action == "" {
			t.Fatal(i, h)
		}
	}
	d, _, _ := openTest(t, r.c)
	h := tick(t, d, r.now, x)
	if !d.MayAdd(r.now, 0, h.Head.Hash, 1) || d.MayAdd(r.now+100, 0, h.Head.Hash, 1) {
		t.Fatal("sample lease")
	}
}

func TestWriteFailure(t *testing.T) {
	r := setup(t)
	x := r.sample(t)
	for _, tear := range []bool{false, true} {
		d, path, auth := openTest(t, r.c)
		h := tick(t, d, r.now, x)
		if !h.Ready {
			t.Fatal(h)
		}
		must(t, d.journal.Close())
		if tear {
			f, err := os.OpenFile(path, os.O_APPEND|os.O_WRONLY, 0600)
			must(t, err)
			_, err = f.WriteString("{")
			must(t, err)
			must(t, f.Close())
		}
		if d.Execute(r.now, command("pull-all")) == nil || d.MayAdd(r.now, 0, h.Head.Hash, 1) {
			t.Fatal("write failure not fenced")
		}
		if _, err := d.DrainStep(r.now, r.s, r.m); err == nil {
			t.Fatal("dispatch after fault")
		}
		v, err := r.s.Snapshot()
		must(t, err)
		if len(v.Pending) > 0 {
			t.Fatal("sent")
		}
		recovered, err := Open(path, auth, r.c, r.now)
		must(t, err)
		if recovered.Mode(0) != "stop" {
			t.Fatal("lost stop")
		}
		must(t, recovered.Close())
		page, err := Page(path, day, r.c)
		must(t, err)
		if !strings.Contains(page, "journal write failure") {
			t.Fatal(page)
		}
	}
}

func TestSurvivor(t *testing.T) {
	r := setup(t)
	d, _, _ := openTest(t, r.c)
	must(t, d.Execute(r.now, command("pull-all")))
	initial, err := d.DrainStep(r.now, r.s, r.m)
	must(t, err)
	if initial.Count != 2 {
		t.Fatal(initial)
	}
	r.step(t)
	proof, err := d.DrainStep(r.now, r.s, r.m)
	must(t, err)
	if proof.Count != 1 || proof.Clear || !proof.Page {
		t.Fatal(proof)
	}
	pending, err := d.DrainStep(r.now, r.s, r.m)
	must(t, err)
	if pending.Pending != 1 || pending.Clear {
		t.Fatal(pending)
	}
	r.step(t)
	final, err := d.DrainStep(r.now, r.s, r.m)
	must(t, err)
	if final.Count != 0 || !final.Clear || final.Head == proof.Head {
		t.Fatal(final)
	}
	v, err := r.s.Snapshot()
	must(t, err)
	if _, err := Verify(r.c, r.now+800, v); !errors.Is(err, ErrUnsafe) {
		t.Fatal(err)
	}
}

func price(ms int64, hash string, height uint64) reference.Result {
	n := func(v int64) *big.Rat { return big.NewRat(v, 1) }
	units := reference.Conversion{Verified: true, Multiplier: n(1), USDLPerQuote: n(1)}
	f := reference.Frame{
		Clock:   reference.Clock{WallMS: ms, ChainMS: ms, Height: height, Hash: hash},
		Feed:    reference.Aggregate{MS: ms, Sequence: height, FeedSymbol: "PERP_BTC_USDC", Reader: "feed", Sources: []string{"A"}, Index: n(60000), Mark: n(60000), Units: units, Fresh: true, Quorum: true, Required: 1, Hash: hash},
		Venue:   reference.Venue{Hash: hash, Reader: "keeper", Symbol: "BTC", Enabled: true, Fresh: true, Index: n(60000), Mark: n(60000)},
		Session: reference.Session{Symbol: "BTC", Status: reference.Open, StartMS: 1, EndMS: 1 << 62},
		Checks:  []reference.Book{{Symbol: "BTC", Reader: "check", Upstream: "B", MS: ms, Units: units, Bids: []reference.Level{{Price: n(59999), Size: n(1)}}, Asks: []reference.Level{{Price: n(60001), Size: n(1)}}, Accessible: true}},
	}
	h := reference.History{Symbol: "BTC", UTC: ms / reference.DayMS * reference.DayMS, AggregateMS: 1000, Floor: 0.00001, Baseline: 0.0001, CadenceMS: map[string]float64{"B": 500}, SpreadBP: map[string]*big.Rat{"B": n(2)}, Complete: true}
	_, res := reference.Evaluate(reference.Defaults("BTC"), reference.Cursor{}, f, h)
	return res
}

func TestEvidenceBinding(t *testing.T) {
	r := setup(t)
	d, _, _ := openTest(t, r.c)
	e := r.sample(t)
	e.Reference.AggregateAgeMS = r.c.AggregateMS - 1
	h := tick(t, d, r.now, e)
	if !h.Ready || !h.BoundTo(r.c, e) || d.MayAdd(r.now+1, 0, h.Head.Hash, 1) {
		t.Fatal(h)
	}
	e.Epoch++
	if h.BoundTo(r.c, e) {
		t.Fatal("substituted epoch")
	}
	e.Epoch--
	e.Reference.Valid = false
	h = tick(t, d, r.now, e)
	if h.Action != "pull" || !h.BoundTo(r.c, e) {
		t.Fatal(h)
	}
	h.Action = "stop"
	if h.BoundTo(r.c, e) {
		t.Fatal("substituted action")
	}
}

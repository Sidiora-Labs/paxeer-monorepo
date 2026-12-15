package runner

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"time"

	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/controls"
	r "github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/recorder"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/replay"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/sender"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/sim"
)

type Join struct {
	Decision, Frame, Reference, Veto, Policy, Stop string
	Nonce                                          uint64
	Request                                        sender.Request
	Client, Order, Hash, Included                  string
}

type Summary struct {
	Name, Scenario, Manifest, Unchanged, FrameJournal, SenderJournal, DryJournal, Final, Stop string
	Recorded, Decisions, DryCompared, External, IncumbentFills, IncumbentAttempts             int
	FirstMS, BothMS, ElapsedMS                                                                int64
	Gaps                                                                                      int
	Orders                                                                                    []Join
	FillOrders                                                                                map[string]string
	Ledger                                                                                    controls.Ledger
	Bridge                                                                                    controls.Bridge
	Residual                                                                                  controls.Proof
	Baseline                                                                                  []replay.Gate
}

// ReplayDay verifies the unmodified recording first, then removes every
// house call, retaining the peer's own labels and original order of arrival.
func ReplayDay(root, name, work string, c Config) (Summary, string, error) {
	if name == "burst" {
		sc := replay.Day(false)
		sc.Blocks = sc.Blocks[:24]
		for i := range sc.Blocks {
			sc.Blocks[i].TimeMS = sc.Blocks[0].TimeMS + int64(i)*c.Sender.Head.Milliseconds()
		}
		return run(work, c, sc, Summary{Name: name, Scenario: hash(sc)})
	}
	if name != "calm" && name != "jump" {
		return Summary{}, "", r.ErrEvidence
	}
	var out Summary
	path := filepath.Join(root, name)
	raw, e := os.ReadFile(filepath.Join(path, "manifest.json"))
	if e != nil {
		return out, "", e
	}
	var m replay.Manifest
	if e = json.Unmarshal(raw, &m); e != nil {
		return out, "", e
	}
	plan, e := replay.Freeze(m)
	if e != nil {
		return out, "", e
	}
	_, base, e := replay.Verify(path, plan)
	if e != nil {
		return out, "", e
	}
	var scenario sim.Scenario
	raw, e = os.ReadFile(filepath.Join(path, "scenario.json"))
	if e != nil {
		return out, "", e
	}
	if json.Unmarshal(raw, &scenario) != nil || hash(scenario) != hash(replay.Day(name == "jump")) || base.Blocks != len(scenario.Blocks) || hash(scenario) != base.Scenario || !json.Valid(raw) || m.Name != name {
		return out, "", r.ErrEvidence
	}
	out = Summary{Name: name, Scenario: base.Scenario, Manifest: plan.Hash(), Unchanged: base.JournalDigest, Recorded: base.Blocks, IncumbentFills: len(base.Fills), IncumbentAttempts: len(base.Attempts), Baseline: base.Gates}
	return run(work, c, scenario, out)
}

// Feed a read-only shadow the exact pre-decision view, including already
// pending nonces. It can never hand an envelope to the simulator.
type adapter struct {
	view  sender.View
	venue *sender.Simulator
}

func (t *adapter) Snapshot() (sender.View, error) { return t.view, nil }
func (t *adapter) Broadcast(h string, e sender.Envelope, b []byte) (bool, error) {
	return t.venue.Broadcast(h, e, b)
}

func run(dir string, c Config, scenario sim.Scenario, out Summary) (Summary, string, error) {
	start := time.Now()
	venue, err := sender.NewSimulator(scenario, "house")
	if err != nil {
		return out, "", err
	}
	if err = venue.Delay(c.InclusionExtra); err != nil {
		return out, "", err
	}
	wet, dry := &adapter{venue: venue}, &shadow{}
	var live, mirror *loop
	var ledger book
	var last string
	for i, b := range scenario.Blocks {
		b.Calls = slices.DeleteFunc(slices.Clone(b.Calls), func(x sim.Call) bool { return x.Account == "house" })
		out.External += len(b.Calls)
		if i > 0 && live.stop == "" && b.TimeMS-live.last.Risk.NowMS >= 2*c.Sender.Head.Milliseconds() {
			// Advance a timer before the next observation. In a halt a cancellation
			// cannot land until a later included block.
			for tick := live.now + c.Sender.Decision.Milliseconds(); tick < b.TimeMS && live.stop == ""; tick += c.Sender.Decision.Milliseconds() {
				for _, l := range []*loop{live, mirror} {
					if err = l.wake(tick); err != nil {
						return out, "", err
					}
				}
			}
		}
		if err = venue.Step(b); err != nil {
			return out, "", err
		}
		v, err := venue.Snapshot()
		if err != nil {
			return out, "", err
		}
		v.Blocks = v.Blocks[max(0, len(v.Blocks)-2):]
		wet.view = v
		dry.view = v
		head := v.Blocks[len(v.Blocks)-1]
		if i == 0 {
			live, err = open(filepath.Join(dir, "sim"), c, wet, head)
			if err != nil {
				return out, "", err
			}
			defer live.close()
			mirror, err = open(filepath.Join(dir, "dry"), c, dry, head)
			if err != nil {
				return out, "", err
			}
			defer mirror.close()
		}
		if head.Parent != last {
			return out, "", r.ErrGap
		}
		last = head.Hash
		if err = live.reduce(head); err != nil {
			return out, "", fmt.Errorf("sim %d (%s): %w", i, live.m.State().Stop, err)
		}
		if err = mirror.reduce(head); err != nil {
			return out, "", fmt.Errorf("dry %d: %w", i, err)
		}
		s := live.m.State()
		if live.journal.Tip() != mirror.journal.Tip() || live.stop != mirror.stop || len(s.Transactions) != len(dry.attempted) {
			return out, "", fmt.Errorf("dry divergence %d", i)
		}
		if err = ledger.apply(head, s, c); err != nil {
			return out, "", err
		}
		if live.stop != "" && out.Stop == "" {
			out.Stop = live.stop
		}
		sides := map[bool]bool{}
		for _, o := range s.Orders {
			if o.Live() {
				sides[o.Buy] = true
			}
		}
		if len(sides) < 2 {
			out.Gaps++
		}
		if len(sides) > 0 && out.FirstMS == 0 {
			out.FirstMS = b.TimeMS - live.start
		}
		if len(sides) == 2 && out.BothMS == 0 {
			out.BothMS = b.TimeMS - live.start
		}
		out.Decisions++
		if out.Decisions%500 == 0 {
			fmt.Printf("%s %d frames %d attempts %d ms\n", out.Name, out.Decisions, len(s.Transactions), time.Since(start).Milliseconds())
		}
	}
	if live == nil {
		return out, "", r.ErrGap
	}
	state := live.m.State()
	if state.Committed != uint64(len(state.Transactions)) {
		return out, "", sender.ErrBusy
	}
	for i, x := range state.Transactions {
		if x.Envelope != dry.attempted[i] {
			return out, "", fmt.Errorf("dry payload %d", i)
		}
	}
	out.DryCompared = len(dry.attempted)
	out.Final = state.Head
	out.Ledger = ledger.Ledger
	out.FillOrders = ledger.Links
	out.Bridge, err = live.desk.RecordDay(live.now, out.Ledger)
	if err != nil {
		return out, "", err
	}
	out.Residual, err = controls.Verify(live.watch, live.now, wet.view)
	if err != nil {
		return out, "", err
	}
	if out.Bridge.Stop {
		return out, "", errors.New(out.Bridge.Gap)
	}
	if err = out.audit(live, mirror, state); err != nil {
		return out, "", err
	}
	page, err := controls.Page(live.audit(), out.Ledger.Day, live.watch)
	out.ElapsedMS = time.Since(start).Milliseconds()
	return out, page, err
}

func (o *Summary) audit(l, dry *loop, s sender.State) error {
	path := func(l *loop) string { return filepath.Join(l.dir, "frames.mmj") }
	decisions := map[string]decision{}
	var last string
	tip, err := r.Replay(path(l), func(e r.Entry) error {
		b := e.Batch
		if b.Checkpoint == nil || len(b.Records) < 5 || b.Checkpoint.Head.Parent != last {
			return r.ErrGap
		}
		last = b.Checkpoint.Head.Hash
		var d decision
		i := b.Records[2].Intent
		if i == nil || b.Records[1].Input == nil || json.Unmarshal([]byte(b.Records[1].Input.Normalized["decision"]), &d) != nil || d.ID != i.Decision || d.Frame != last || i.Frame != last || d.Risk.Hash != last || i.Features["reference"] != hash(d.Output.Reference) || d.Config != l.digest || i.LimitsAfter["risk"] != fmt.Sprintf("%x", d.Veto.Digest) || d.Cause != i.Stop {
			return r.ErrEvidence
		}
		decisions[last] = d
		return nil
	})
	if err != nil {
		return err
	}
	if last != s.Head || len(decisions) != o.Decisions || tip != dry.journal.Tip() {
		return r.ErrGap
	}
	o.FrameJournal = tip.Digest
	o.DryJournal = dry.journal.Tip().Digest
	if err = r.VerifyCursor(path(dry), tip); err != nil {
		return err
	}
	seen := map[uint64]bool{}
	files, _ := filepath.Glob(filepath.Join(l.dir, "*.mmj"))
	for _, file := range files {
		if file == path(l) || file == l.audit() {
			continue
		}
		cur, err := r.Replay(file, func(e r.Entry) error {
			for _, rec := range e.Batch.Records {
				a := rec.Transaction
				if a == nil || a.Reconciliation == "" {
					continue
				}
				if a.Nonce >= s.Committed || seen[a.Nonce] {
					return r.ErrEvidence
				}
				t := s.Transactions[a.Nonce]
				if t.Hash == "" || t.Hash != a.Hash || t.Included != a.Reconciliation || t.Digest != a.PayloadDigest || t.Client.String() != a.ClientID {
					return r.ErrEvidence
				}
				seen[a.Nonce] = true
			}
			return nil
		})
		if err != nil {
			return err
		}
		o.SenderJournal = cur.Digest
	}
	for _, t := range s.Transactions {
		d, ok := decisions[t.Approved]
		if !ok || !seen[t.Nonce] || t.Epoch != d.Epoch || t.Nonce != d.Nonce {
			return r.ErrGap
		}
		cause := d.Cause
		if t.Request.Priority == sender.Emergency {
			if o.Stop == "" || t.Request.Method != sender.Cancel || !slices.Contains(d.Proposal.Cancel, t.Client.String()) {
				return r.ErrEvidence
			}
			cause = o.Stop
		} else if !d.valid(l.cfg, d.NowMS) || *d.Request != t.Request {
			return r.ErrEvidence
		}
		o.Orders = append(o.Orders, Join{d.ID, d.Frame, hash(d.Output.Reference), fmt.Sprintf("%x", d.Veto.Digest), d.Policy, cause, t.Nonce, t.Request, t.Client.String(), s.Orders[t.Client.String()].ID, t.Hash, t.Included})
	}
	for _, f := range o.Ledger.Fills {
		id := o.FillOrders[f.ID]
		if id == "" || !slices.ContainsFunc(o.Orders, func(j Join) bool { return j.Order == id && j.Request.Method == sender.Place }) {
			return r.ErrGap
		}
	}
	return nil
}

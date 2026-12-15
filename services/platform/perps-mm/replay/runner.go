package replay

import (
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"math/rand"
	"os"
	"path/filepath"
	"slices"
	"sort"

	"github.com/Sidiora-Labs/Paxeer-X-Network/modules/perps/types"
	r "github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/recorder"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/sim"
)

// A Tape is issued only for an exact unchanged run from the empty seed.
type Tape struct {
	external  []sim.Block
	s         sim.Scenario
	delays    []Delay
	available []int64
	baseline  Report
}

type Delay struct {
	Blocks     int
	MS         int64
	Congestion int
}
type Model struct {
	Seed                 int64
	Lag, Fallback, Extra int
	Queue                string // ahead or behind other arrivals in the inclusion block
}
type Hooks struct {
	Strategy sim.Strategy
	Veto     func(sim.Frame, []sim.Call) (reason string, err error)
	// Transport is a simulated scheduler only. It returns the total block delay
	// and optional explicit nonce for an already approved call.
	Transport func(sim.Frame, sim.Call, int) (int, *uint64, error)
}

func Idle(string, sim.Frame) ([]sim.Call, error) { return nil, nil }

// Ladder refreshes the simulator's two levels on a declared block cadence.
func Ladder(every int64) sim.Strategy {
	return func(account string, f sim.Frame) ([]sim.Call, error) {
		if every < 1 {
			return nil, fmt.Errorf("invalid refresh period")
		}
		if (f.Height-1)%every != 0 {
			return nil, nil
		}
		return sim.Symmetric(account, f)
	}
}

func clone(f sim.Frame) (sim.Frame, error) {
	// No pointers into retained observations. Terminal history lives in the
	// ledger, only live and conditional orders enter the quote decision.
	f.Orders = slices.DeleteFunc(slices.Clone(f.Orders), func(o types.Order) bool { return o.Status > 1 })
	b, err := json.Marshal(f)
	if err != nil {
		return sim.Frame{}, err
	}
	var out sim.Frame
	err = json.Unmarshal(b, &out)
	return out, err
}

// The scripted control uses the same previous-frame callback as challengers.
// It emits recorded instructions (including failed ones), never fill outcomes.
func incumbent(s sim.Scenario) sim.Strategy {
	return func(account string, f sim.Frame) ([]sim.Call, error) {
		var calls []sim.Call
		for _, c := range s.Blocks[f.Height].Calls {
			if c.Account == account {
				calls = append(calls, c)
			}
		}
		return calls, nil
	}
}

func replace(b sim.Block, calls []sim.Call, control bool) (sim.Block, error) {
	original := b.Calls
	b.Calls = nil
	for _, c := range original {
		if c.Account == "house" {
			if control {
				if len(calls) == 0 {
					return b, r.ErrEvidence
				}
				b.Calls = append(b.Calls, calls[0])
				calls = calls[1:]
			}
			continue
		}
		if !control && c.ID != "" {
			return b, fmt.Errorf("unresolved external ID %s: supply placement labels", c.ID)
		}
		b.Calls = append(b.Calls, c)
	}
	b.Calls = append(b.Calls, calls...)
	return b, nil
}

type engine struct {
	placements []sim.Receipt
	tape       *Tape
	driver     *sim.CaptureDriver
	hooks      Hooks
	rng        *rand.Rand
	recent     []sim.Frame
	state      r.State
	report     Report
	book       ledger
	control    bool
}

func (e *engine) decide() (calls []sim.Call, err error) {
	m := e.report.Model
	if len(e.recent) <= m.Lag {
		return nil, nil
	}
	obs := e.recent[0]
	e.recent = e.recent[1:]
	private, err := clone(obs)
	if err != nil {
		return nil, err
	}
	calls, err = e.hooks.Strategy("house", private)
	if err != nil || e.control {
		return calls, err
	}
	for i := range calls {
		c := &calls[i]
		switch c.Op {
		case "place", "cancel", "close", "execute", "liquidate":
		default:
			return nil, fmt.Errorf("forbidden strategy call %q", c.Op)
		}
		if c.Market != 0 {
			return nil, fmt.Errorf("BTC only")
		}
		c.Account = "house"
		c.Priority = int(^uint(0) >> 1)
		if m.Queue == "ahead" {
			c.Priority = -c.Priority - 1
		}
		c.Delay = 0
	}
	if e.hooks.Veto != nil && len(calls) > 0 {
		f, err := clone(obs)
		if err != nil {
			return nil, err
		}
		reason, err := e.hooks.Veto(f, slices.Clone(calls))
		if err != nil {
			return nil, err
		}
		if reason != "" {
			e.report.Vetoes = append(e.report.Vetoes, fmt.Sprintf("%d %s", obs.Height, reason))
			return nil, nil
		}
	}
	for i := range calls {
		c := &calls[i]
		delay := m.Fallback
		// Only prior inclusions through the training cutoff may inform a draw.
		n := sort.Search(len(e.tape.available), func(i int) bool { return e.tape.available[i] > obs.Height })
		if n > 0 {
			delay = e.tape.delays[e.rng.Intn(n)].Blocks
		}
		delay += m.Extra
		if e.hooks.Transport != nil {
			f, err := clone(obs)
			if err != nil {
				return nil, err
			}
			delay, c.Nonce, err = e.hooks.Transport(f, *c, delay)
			if err != nil {
				return nil, err
			}
		}
		if delay < 0 {
			return nil, fmt.Errorf("negative delay")
		}
		c.Delay = delay
	}
	return calls, nil
}

func (e *engine) step(b sim.Block, want *r.Entry) error {
	calls, err := e.decide()
	if err != nil {
		return err
	}
	b, err = replace(b, calls, e.control)
	if err != nil {
		return err
	}
	e.report.Pending += len(calls)
	f, cap, err := e.driver.Step(b)
	if err != nil {
		return err
	}
	batch, err := r.Reduce(e.state, cap)
	if err != nil {
		return err
	}
	e.state = *batch.Checkpoint
	if want != nil {
		if err = e.compare(*want, batch); err != nil {
			return err
		}
		batch = want.Batch
	}
	for _, rc := range f.Receipts {
		if e.control && rc.Call.Account != "house" && rc.Call.Op == "place" && rc.Error == "" {
			e.placements = append(e.placements, rc)
		}
		if rc.Call.Account == "house" {
			e.report.Pending--
		}
	}
	if err = e.book.consume(&e.report, batch, f, cap.Evidence.House, e.tape.s.Blocks); err != nil {
		return err
	}
	e.report.Blocks++
	e.report.FinalHash = e.state.Head.Hash
	e.recent = append(e.recent, f)
	return nil
}

// recorder.Replay has already verified canonical encoding and every link.
// Recreate the complete MMJ frame, including sequence, parent and digest.
func (e *engine) compare(want r.Entry, b r.Batch) error {
	x := r.Entry{Frame: r.Frame{Format: r.Format, Sequence: uint64(e.report.Blocks + 1), Previous: e.report.JournalDigest, Batch: b}}
	if b.Records != nil {
		x.Sequence++
	}
	x.Digest = digest(x.Frame)
	got, _ := json.Marshal(x)
	raw, _ := json.Marshal(want)
	if !bytes.Equal(got, raw) {
		e.report.Differences = append(e.report.Differences, fmt.Sprintf("entry %d journal %s replay %s", x.Sequence, want.Digest, x.Digest))
		return fmt.Errorf("unchanged journal mismatch at entry %d", x.Sequence)
	}
	e.report.EqualBytes += len(raw) + 1
	e.report.JournalDigest = x.Digest
	return nil
}

// Verify fences incomplete segments. The opening and every ordered batch must
// match before recorded data can become an experiment's control.
func Verify(dir string, plan Frozen) (*Tape, Report, error) {
	var zero Report
	raw, err := os.ReadFile(filepath.Join(dir, "scenario.json"))
	if err != nil {
		return nil, zero, err
	}
	t := new(Tape)
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.DisallowUnknownFields()
	if err = dec.Decode(&t.s); err != nil {
		return nil, zero, err
	}
	if !json.Valid(raw) {
		return nil, zero, r.ErrEvidence
	}
	if err = validate(t.s); err != nil {
		return nil, zero, err
	}
	d, err := sim.NewCaptureDriver(t.s)
	if err != nil {
		return nil, zero, err
	}
	e := engine{driver: d, tape: t, state: opening(), control: true, hooks: Hooks{Strategy: incumbent(t.s)}}
	e.report.Scenario = fmt.Sprintf("%x", sha256.Sum256(raw))
	e.report.Model.Queue = "recorded"
	e.report.Kind = "unchanged"
	if err = plan.check(t.s); err != nil {
		return nil, zero, err
	}
	_, err = r.Replay(filepath.Join(dir, "journal"), func(x r.Entry) error {
		if x.Sequence == 1 {
			return e.compare(x, r.Batch{Checkpoint: &e.state})
		}
		if e.report.Blocks >= len(t.s.Blocks) {
			return r.ErrGap
		}
		b := t.s.Blocks[e.report.Blocks]
		if err := e.step(b, &x); err != nil {
			return fmt.Errorf("height %d: %w", b.Height, err)
		}
		for _, rec := range x.Batch.Records {
			a := rec.Transaction
			if a == nil || a.Inclusion == nil {
				continue
			}
			sent, ok := a.Times["sent"]
			end, ok2 := a.Times["included"]
			if !ok || !ok2 {
				e.report.MissingDelays++
				continue
			}
			i := sort.Search(len(t.s.Blocks), func(i int) bool { return t.s.Blocks[i].TimeMS*1e6 >= sent })
			if i >= e.report.Blocks || sent != t.s.Blocks[i].TimeMS*1e6 || end != b.TimeMS*1e6 {
				return r.ErrEvidence
			}
			sample := Delay{e.report.Blocks - 1 - i, (end - sent) / 1e6, len(x.Batch.Records[0].Block.Transactions)}
			e.report.Delays = append(e.report.Delays, sample)
			if b.TimeMS < plan.m.Train.End {
				t.delays = append(t.delays, sample)
				t.available = append(t.available, b.Height)
			}
		}
		return nil
	})
	if err != nil {
		return nil, e.report, err
	}
	if e.report.Blocks != len(t.s.Blocks) || e.report.Pending != 0 {
		return nil, e.report, r.ErrGap
	}
	if len(e.report.Differences) > 0 {
		return nil, e.report, fmt.Errorf("unreconciled checkpoints")
	}

	t.external, err = relabel(t.s, e.placements)
	if err != nil {
		return nil, e.report, err
	}
	e.report.finish(plan, nil)
	t.baseline = e.report
	// Callers may edit the public report. Keep the comparator immutable.
	t.baseline.Points = slices.Clone(e.report.Points)
	for i := range t.baseline.Points {
		p := &t.baseline.Points[i]
		p.Depth = slices.Clone(p.Depth)
		p.Cancels = slices.Clone(p.Cancels)
	}
	return t, e.report, nil
}

func (t *Tape) Run(plan Frozen, h Hooks, m Model) (Report, error) {
	var zero Report
	if t == nil || h.Strategy == nil || m.Lag < 0 || m.Extra < 0 || m.Fallback < 0 || m.Queue != "ahead" && m.Queue != "behind" {
		return zero, fmt.Errorf("invalid run or model")
	}
	if err := plan.check(t.s); err != nil {
		return zero, err
	}
	if t.baseline.ManifestHash != plan.Hash() || m.Seed != plan.m.Seed {
		return zero, fmt.Errorf("changed manifest")
	}
	d, err := sim.NewCaptureDriver(t.s)
	if err != nil {
		return zero, err
	}
	e := engine{driver: d, state: opening(), hooks: h, tape: t, rng: rand.New(rand.NewSource(m.Seed))}
	e.report = Report{Scenario: t.baseline.Scenario, Kind: "fixed external instructions; other traders do not react", Model: m, Delays: slices.Clone(t.delays), MissingDelays: t.baseline.MissingDelays}
	for _, b := range t.external {
		if err := e.step(b, nil); err != nil {
			return e.report, fmt.Errorf("height %d: %w", b.Height, err)
		}
	}
	e.report.finish(plan, &t.baseline)
	return e.report, nil
}

package runner

import (
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"math/big"
	"os"
	"path/filepath"
	"time"

	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/controls"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/quote"
	r "github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/recorder"
	ref "github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/reference"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/risk"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/sender"
)

func hash(x any) string {
	b, e := json.Marshal(x)
	if e != nil {
		panic(e)
	}
	return fmt.Sprintf("%x", sha256.Sum256(b))
}

// shadow receives immutable observations only. It has no sequencer handle.
type shadow struct {
	view      sender.View
	attempted []sender.Envelope
}

func (s *shadow) Snapshot() (sender.View, error) { return s.view, nil }
func (s *shadow) Broadcast(_ string, e sender.Envelope, _ []byte) (bool, error) {
	s.attempted = append(s.attempted, e)
	return true, nil
}

type stamp struct{}

func (stamp) Sign(e sender.Envelope, data []byte) ([]byte, error) {
	sum := sha256.Sum256(append([]byte(e.Digest), data...))
	return sum[:], nil
}

type loop struct {
	cfg                       Config
	dir, digest, stop, policy string
	m                         *sender.Manager
	journal                   *r.Journal
	desk                      *controls.Desk
	watch                     controls.Config
	now, start                int64
	opening                   *big.Int
	ref                       ref.State
	known                     map[sender.Client]resting
	paired, askFirst          bool
	last                      decision
	evidence                  controls.Evidence
	hit                       func(string)
}

func open(dir string, c Config, t sender.Transport, first sender.Block) (*loop, error) {
	if c.Quote.Lean || c.Quote.Prefix != 1 || c.Quote.Validate() != nil || !c.Risk.Valid() || c.ObservationMS < 0 || c.ComputeMS < 0 || c.InclusionExtra < 0 || c.Sender.Head.Milliseconds() <= 0 || c.Sender.Window != 1 || c.Gas == 0 || c.Wei <= 0 {
		return nil, sender.ErrInvalid
	}
	if err := os.MkdirAll(dir, 0700); err != nil {
		return nil, err
	}
	l := &loop{cfg: c, dir: dir, digest: hash(c), policy: "neutral", known: map[sender.Client]resting{}, hit: func(string) {}, start: first.Frame.TimeMS, now: first.Frame.TimeMS + c.ObservationMS + c.ComputeMS, opening: first.Frame.Accounts["house"].Margin.Equity.BigInt()}
	var err error
	l.m, err = sender.OpenReplay(dir, "house", c.Sender, t, stamp{}, l.approve, func() time.Time { return time.UnixMilli(l.now) })
	if err != nil {
		return nil, err
	}
	l.journal, err = r.Open(filepath.Join(dir, "frames.mmj"))
	if err != nil {
		l.m.Close()
		return nil, err
	}
	epoch := l.m.State().Epoch
	// Recovery never infers fresh authority from prior approval.
	if epoch > 1 {
		l.stop = "restart: cancel only"
	}
	l.watch = controls.Defaults(r.Participant(first.Frame.Accounts["house"].Record.Address), epoch, []int{0}, c.Sender.Head.Milliseconds(), l.start+2*ref.DayMS)
	l.desk, err = controls.Open(l.audit(), filepath.Join(dir, "presence"), l.watch, l.now)
	if err != nil {
		l.m.Close()
		l.journal.Close()
		return nil, err
	}
	return l, nil
}
func (l *loop) audit() string {
	return filepath.Join(l.dir, fmt.Sprintf("watch-%d.mmj", l.watch.Epoch))
}
func (l *loop) close() error { return errors.Join(l.desk.Close(), l.journal.Close(), l.m.Close()) }
func (l *loop) approve(s sender.State, e sender.Envelope) bool {
	if e.Request.Method == sender.Cancel {
		return e.Request.Priority == sender.Emergency || l.last.Request != nil && *l.last.Request == e.Request && l.last.Frame == s.Head && l.last.valid(l.cfg, l.now)
	}
	d := l.last
	return l.stop == "" && s.Head == d.Frame && s.Epoch == d.Epoch && e.Nonce == d.Nonce && d.Request != nil && *d.Request == e.Request && d.valid(l.cfg, l.now) && l.desk.MayAdd(l.now, 0, s.Head, l.watch.ScaleBP)
}
func quiet(err error) error {
	if errors.Is(err, sender.ErrBudget) || errors.Is(err, sender.ErrBusy) {
		return nil
	}
	return err
}
func (l *loop) pull(why string) error {
	if l.stop == "" {
		l.stop = why
	}
	if l.m.State().Stop != "" {
		return nil
	}
	return quiet(l.m.Pull())
}

// Wake is also used between heads. Reuse cannot renew an old health lease.
func (l *loop) wake(at int64) error {
	if at < l.now {
		return l.pull("clock regression")
	}
	l.now = at
	hs, err := l.desk.Tick(at, map[int]controls.Evidence{0: l.evidence})
	if err != nil {
		return errors.Join(err, l.pull("watch unavailable"))
	}
	if hs[0].Action != "" || l.desk.Mode(0) != "" {
		return l.pull(fmt.Sprint("watch ", hs[0].Causes, l.desk.Mode(0)))
	}
	return nil
}

func (l *loop) reduce(b sender.Block) error {
	f := b.Frame
	now := f.TimeMS + l.cfg.ObservationMS + l.cfg.ComputeMS
	if b.Hash == l.last.Frame {
		return l.wake(max(l.now, now))
	}
	if l.last.Frame != "" && b.Parent != l.last.Frame {
		l.stop = "rewind"
	}
	if now < l.now {
		l.stop = "clock regression"
	}
	l.now = max(l.now, now)
	if err := quiet(l.m.Sync()); err != nil {
		return err
	}
	s := l.m.State()
	if s.Head != b.Hash {
		return l.pull("mixed head")
	}
	l.hit("frame")
	var output ref.Output
	var session ref.Session
	l.ref, output, session = l.cfg.reference(b, l.ref)
	l.hit("reference")
	x, err := l.cfg.portfolio(b, s, output.Reference, session, l.opening)
	if err != nil {
		return errors.Join(err, l.pull("account"))
	}
	d := l.plan(b, s, output, session, x)
	l.hit("veto")
	ev, err := l.record(b, s, d)
	if err != nil {
		return errors.Join(err, l.pull("journal write failure"))
	}
	l.evidence = ev
	l.last = d
	l.hit("journal")
	if err = l.wake(l.now); err != nil {
		return err
	}
	l.hit("watch")
	if d.Cause != "" {
		return l.pull(d.Cause)
	}
	if l.stop != "" || d.Request == nil {
		return nil
	}
	if !l.desk.MayAdd(l.now, 0, b.Hash, l.watch.ScaleBP) {
		return l.pull("control lease")
	}
	err = l.m.Dispatch([]sender.Request{*d.Request})
	if err != nil {
		return errors.Join(err, l.pull(err.Error()))
	}
	l.hit("dispatch")
	if d.Request.Method == sender.Place {
		tx := l.m.State().Transactions[d.Nonce]
		for _, o := range d.Plan.Orders {
			if o.Level == 0 && o.Wire.IsLong == d.Request.Buy {
				o.Wire.Cloid = tx.Client
				z := quote.Live{Order: o, PlacedFair: output.Reference.F}
				for _, v := range s.Orders {
					if v.Client.String() == d.Proposal.Place[0].Replaces {
						z.Replaces = v.ID
					}
				}
				l.known[tx.Client] = resting{z, d.Policy}
			}
		}
	}
	l.hit("sent")
	return nil
}

func (l *loop) record(b sender.Block, s sender.State, d decision) (controls.Evidence, error) {
	f := b.Frame
	st := r.State{Head: r.Head{Height: uint64(f.Height), Unix: uint64(f.TimeMS / 1000), Hash: b.Hash, Parent: b.Parent}, Orders: map[string]r.Order{}, Digest: b.Hash}
	for _, o := range f.Orders {
		if o.Status > 1 {
			continue
		}
		st.Orders[o.ID.Dec()] = r.Order{Owner: r.Participant(o.Account), ID: o.ID.Dec(), Market: fmt.Sprint(o.MarketID), Status: uint8(o.Status), Size: o.SizeBase.Dec(), Filled: o.FilledBase.Dec(), Remaining: sub(o.SizeBase.ToBig(), o.FilledBase.ToBig()).String(), Limit: o.LimitPrice.Dec(), Sequence: o.Sequence, Buy: o.IsLong, Deadline: o.Deadline, TIF: uint8(o.TimeInForce), Type: uint8(o.Type), ReduceOnly: o.ReduceOnly, ClientID: sender.Client(o.Cloid).String(), Leverage: o.Leverage.Dec()}
	}
	a := f.Accounts["house"]
	count := int(a.Record.OpenOrderCount)
	ctrl := d.Veto.Controls[0]
	gas := new(big.Int).SetUint64(l.cfg.Gas)
	gas.Mul(gas, big.NewInt(l.cfg.Wei))
	gas.Mul(gas, big.NewInt(int64(2*(count+2)+1)))
	o := controls.Observation{House: l.watch.House, Hash: b.Hash, Epoch: s.Epoch, Count: &count, Positions: map[int]risk.Amount{}, Pending: []string{}, HeartbeatMS: l.now, ExposureMS: l.now, ReferenceMS: d.Risk.NowMS, RiskMS: l.now, Reference: d.Output.Reference, Risk: &ctrl, GasOK: gas.Cmp(big.NewInt(l.cfg.GasReserveWei)) <= 0, NonceOK: true, LedgerOK: true, Reconciled: true, VenueOpen: !f.Paused && f.Markets[0].Config.Enabled, WriterOK: true, Warm: d.Output.Volatility.Ready, RecoveryClear: l.stop == "", IndependentDepth: risk.Units(l.cfg.Depth), Budget: risk.Units(l.cfg.Capital / 100), Headroom: risk.Raw(a.Margin.Equity.BigInt())}
	if len(a.Positions) > 0 {
		o.Positions[0] = risk.Raw(position(a))
	}
	for _, tx := range s.Transactions[s.Committed:] {
		o.Pending = append(o.Pending, fmt.Sprint(tx.Nonce))
	}
	clock := r.Clock{UTC: l.now * 1e6, Elapsed: (l.now - l.start) * 1e6, Session: fmt.Sprint(s.Epoch)}
	blockClock := clock
	blockClock.UTC = f.TimeMS * 1e6
	i := r.Intent{Decision: d.ID, Frame: b.Hash, Strategy: d.Policy, Market: "0", Action: "keep", Stop: d.Cause, LocalSequence: uint64(f.Height), Features: r.Fields{"reference": hash(o.Reference)}, LimitsAfter: r.Fields{"risk": fmt.Sprintf("%x", d.Veto.Digest)}}
	if d.Request != nil {
		i.Action = string(d.Request.Method)
	}
	if d.Cause != "" {
		i.Action = "pull"
	}
	data, err := json.Marshal(d)
	if err != nil {
		return controls.Evidence{}, err
	}
	tip, err := l.journal.Append(r.Batch{Checkpoint: &st, Records: []r.Record{
		{Clock: blockClock, Block: &r.Block{Head: st.Head}},
		{Clock: clock, Input: &r.Input{Source: "runner/v1", Normalized: r.Fields{"decision": string(data)}}},
		{Clock: clock, Intent: &i}, o.Record(clock),
		{Clock: clock, Portfolio: &r.Portfolio{Frame: b.Hash, EquityBridge: r.Fields{"equity": a.Margin.Equity.String(), "collateral": a.Record.Collateral.Dec()}}},
	}})
	return controls.Evidence{State: st, Cursor: tip, FrameMS: f.TimeMS, DecisionMS: l.now, JournalMS: l.now, Decision: i, Observation: o}, err
}

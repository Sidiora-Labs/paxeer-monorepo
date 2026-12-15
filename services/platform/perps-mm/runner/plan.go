package runner

import (
	"fmt"
	"math/big"
	"strings"

	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/quote"
	ref "github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/reference"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/risk"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/sender"
)

type decision struct {
	ID, Frame, Config, Policy, Cause string
	Epoch, Nonce                     uint64
	NowMS                            int64
	Output                           ref.Output
	Plan                             quote.Plan
	Risk                             risk.Frame
	Proposal                         risk.Proposal
	Veto                             risk.Decision
	Request                          *sender.Request
}

func (d decision) valid(c Config, now int64) bool {
	if len(d.Proposal.Place) != len(d.Veto.Approved) || d.Request == nil || d.Cause != "" || d.Risk.Hash != d.Frame || !d.Veto.Valid(c.Risk, d.Risk, d.Proposal, now) {
		return false
	}
	r := *d.Request
	if r.Method == sender.Cancel {
		return len(d.Proposal.Cancel) == 1 && d.Proposal.Cancel[0] == r.Target.String()
	}
	for i, p := range d.Proposal.Place {
		if d.Veto.Approved[i].Base.String() != p.Base.String() {
			return false
		}
	}
	if len(d.Proposal.Place) == 0 {
		return false
	}
	p := d.Proposal.Place[0]
	return p.Buy == r.Buy && p.Base.String() == r.Base && p.Limit.String() == r.Limit && p.DeadlineMS == int64(r.Deadline)*1000 && !r.ReduceOnly && r.Market == 0
}

type resting struct {
	Live   quote.Live
	Policy string
}

func (l *loop) plan(b sender.Block, s sender.State, output ref.Output, session ref.Session, x risk.Frame) decision {
	c := l.cfg
	f := b.Frame
	now := l.now
	d := decision{ID: fmt.Sprintf("%d/%d/%s", s.Epoch, f.Height, b.Hash), Config: l.digest, Frame: b.Hash, Policy: l.policy, Epoch: s.Epoch, Nonce: s.Committed, NowMS: now, Output: output, Risk: x}
	v := f.Markets[0]
	pf, err := risk.Reduce(c.Risk, x)
	exp := pf.Markets[0]
	_, lot, _ := c.Quote.Wire.Steps()
	head := c.Sender.Head.Milliseconds()
	q := quote.Frame{Output: output, Session: session, BlockMS: f.TimeMS, NowMS: now, Verified: err == nil, Settled: s.Committed == uint64(len(s.Transactions)),
		Position: position(f.Accounts["house"]), Heff: exp.Cap.Raw(), UnitCap: exp.Units.Raw(), Capital: pf.C.Raw(),
		Schedule: quote.Schedule{Height: uint64(f.Height), Generation: s.Generation + 1, InclusionMS: f.TimeMS + int64(1+c.InclusionExtra)*head, FinishMS: f.TimeMS + int64(2+c.InclusionExtra)*head, EmergencyMS: c.Sender.Drain.Milliseconds(), MarketMix: int(c.Sender.Markets[0].Mixed / 1000), AccountMix: int(c.Sender.Account.Mixed / 1000)},
		Evidence: quote.Evidence{DelaySec: c.DelaySec, ExitSec: c.ExitSec, CadenceMS: float64(head), SpreadMedianBP: c.SpreadBP, ValidUntilMS: l.watch.ExpiresMS, NextUpdateMS: f.TimeMS + head, Cost: func(quote.Order, ref.Regime, bool) (quote.Charges, bool) { return c.Costs, true }},
		Mask: func(ref.Regime, quote.Key) quote.Mask {
			return quote.Mask{Allowed: exp.Cap.Raw().Sign() > 0, Lots: new(big.Int).Quo(exp.Units.Raw(), lot), Multiplier: 1}
		},
		Check: func(o quote.Order, _ ref.Regime) bool { return o.Base.Cmp(exp.Units.Raw()) <= 0 }}
	if len(v.Bids) > 0 {
		q.BestBid = number(v.Bids[0].Price)
	}
	if len(v.Asks) > 0 {
		q.BestAsk = number(v.Asks[0].Price)
	}
	var live []sender.Order
	for _, t := range s.Transactions {
		if t.Request.Method != sender.Place {
			continue
		}
		o := s.Orders[t.Client.String()]
		if o.Live() {
			live = append(live, o)
			z, ok := l.known[o.Client]
			if !ok {
				d.Cause = "unrecognized exposure"
				continue
			}
			a := z.Live
			a.ID = o.ID
			a.Remaining = sub(number(o.Base), number(o.Filled))
			q.Live = append(q.Live, a)
			if o.Status == sender.Partial {
				d.Cause = "partial fill"
			}
		} else if o.Status == sender.Filled || o.Status == sender.Rejected || o.Status == sender.Expired {
			d.Cause = "lost survivor " + string(o.Status)
		}
	}
	var strategy quote.Strategy = quote.Neutral{}
	if l.policy == "legacy" {
		strategy = quote.Incumbent{}
	}
	l.hit("quote input")
	d.Plan = strategy.Plan(c.Quote, q)
	l.hit("proposal")
	switch {
	case l.stop != "":
		d.Cause = l.stop
	case now-f.TimeMS > c.Sender.Decision.Milliseconds():
		d.Cause = "missed decision"
	case !output.Reference.Valid:
		d.Cause = "reference " + strings.Join(output.Reference.Events, ",")
	case d.Plan.Pull:
		d.Cause = d.Plan.Reason
	case !q.Settled:
		t := s.Transactions[s.Committed]
		if f.Height-t.Height >= int64(c.Sender.AckBlocks) || now-t.Started/1e6 >= c.Sender.Ack.Milliseconds() {
			d.Cause = "held nonce"
		}
	case d.Cause == "" && !d.Plan.Suppress:
		l.selectOne(&d, live)
	}
	if d.Cause != "" {
		for _, o := range live {
			d.Proposal.Cancel = append(d.Proposal.Cancel, o.Client.String())
		}
	}
	d.Veto = risk.Veto(c.Risk, x, d.Proposal)
	if d.Veto.Stop != "" {
		d.Cause = d.Veto.Stop
	}
	for _, a := range d.Veto.Approved {
		if a.Reason != "approved" {
			d.Cause = "risk " + a.Reason
		}
	}
	if d.Request != nil && !d.valid(c, now) && d.Cause == "" {
		d.Cause = "risk size"
	}
	return d
}

// One replacement at a time. The cancel side of the transition is possible
// only after both the successor and the opposite side survived a full read.
func (l *loop) selectOne(d *decision, live []sender.Order) {
	c := l.cfg
	targets := map[bool]quote.Order{}
	for _, o := range d.Plan.Orders {
		if o.Level == 0 {
			targets[o.Wire.IsLong] = o
		}
	}
	if len(targets) != 2 {
		d.Cause = "incomplete pair"
		return
	}
	req := sender.Request{Gas: c.Gas, PriceWei: fmt.Sprint(c.Wei), Priority: sender.MissingSide}
	place := func(buy bool, old string) {
		o := targets[buy]
		p := risk.Order{ID: fmt.Sprintf("%x-%t", d.Risk.Height, buy), Buy: buy, Base: risk.Raw(o.Base), Limit: risk.Raw(o.Wire.LimitPrice), Leverage: risk.Units(1), DeadlineMS: int64(o.Wire.Deadline) * 1000, Replaces: old}
		d.Proposal.Place = append(d.Proposal.Place, p)
		if d.Request == nil {
			req.Method = sender.Place
			req.Base = p.Base.String()
			req.Limit = p.Limit.String()
			req.Buy = buy
			req.Deadline = o.Wire.Deadline
			req.Loss = o.USD.String()
			d.Request = &req
		}
	}
	switch len(live) {
	case 0:
		if d.Risk.Markets[0].Position.Raw().Sign() != 0 {
			d.Cause = "inventory at open"
			return
		}
		place(!l.askFirst, "")
		place(l.askFirst, "")
	case 1:
		if l.paired || l.known[live[0].Client].Policy != d.Policy {
			d.Cause = "orphan"
			return
		}
		place(!live[0].Buy, "")
		// Veto checks all subsets of a pair. Conservatively charge a possible renewal of the survivor too.
		place(live[0].Buy, live[0].Client.String())
	case 2:
		if live[0].Buy == live[1].Buy {
			d.Cause = "missing opposite"
			return
		}
		l.paired = true
		if d.Policy == "legacy" {
			live[0], live[1] = live[1], live[0]
		}
		for _, o := range live {
			if l.known[o.Client].Policy != d.Policy {
				req.Priority = sender.Renewal
				place(o.Buy, o.Client.String())
				return
			}
		}
		for _, ch := range d.Plan.Changes {
			for _, o := range live {
				if ch.ID == o.ID {
					if ch.Action == quote.Cancel {
						d.Cause = ch.Reason
						return
					}
					if ch.Action == quote.Replace {
						req.Priority = sender.Renewal
						place(o.Buy, o.Client.String())
						return
					}
				}
			}
		}
	case 3:
		newest := live[2]
		for _, o := range live[:2] {
			if o.Buy == newest.Buy && l.known[newest.Client].Live.Replaces == o.ID && live[0].Buy != live[1].Buy && l.known[newest.Client].Policy == d.Policy {
				req.Method = sender.Cancel
				req.Priority = sender.Renewal
				req.Target = o.Client
				req.Due = o.Deadline
				d.Request = &req
				d.Proposal.Cancel = []string{o.Client.String()}
				return
			}
		}
		d.Cause = "unproven overlap"
	default:
		d.Cause = "excess orders"
	}
}

package runner

import (
	"errors"

	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/controls"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/sender"
)

// The incumbent is the fixed policy in this same fenced simulator.
// Retention is signal-only. A policy switch cannot create another writer.
type handoff struct {
	Armed, Quiesced, Exited, Fenced, CaughtUp, Compared, Approved bool
	Head                                                          string
	Committed                                                     uint64
}

func (l *loop) transfer(v sender.View, h handoff, back bool) error {
	fail := func() error { return errors.Join(controls.ErrUnsafe, l.pull("handoff evidence")) }
	if !h.Armed && !back {
		return controls.ErrCommand
	}
	if l.m == nil {
		return controls.ErrUnsafe
	}
	s := l.m.State()
	p, err := controls.Verify(l.watch, l.now, v)
	if err != nil || !h.Quiesced || !h.Exited || !h.Fenced || !h.CaughtUp || !h.Compared || !h.Approved || l.stop != "" || p.Head != h.Head || p.Head != s.Head || p.Count != 2 || p.Pending != 0 || len(p.Positions) != 0 || s.Committed != h.Committed || v.Committed != s.Committed || len(s.Transactions) != int(s.Committed) || !l.paired || back != (l.policy == "neutral") {
		return fail()
	}
	f := v.Blocks[len(v.Blocks)-1].Frame
	if f.Paused || !f.Markets[0].Config.Enabled || !l.desk.MayAdd(l.now, 0, s.Head, l.watch.ScaleBP) {
		return fail()
	}
	sides := map[bool]bool{}
	for _, o := range f.Orders {
		if o.Account != f.Accounts["house"].Record.Address || o.Status > 1 {
			continue
		}
		client := sender.Client(o.Cloid)
		z, ok := l.known[client]
		t := s.Orders[client.String()]
		w := z.Live.Wire
		if !ok || z.Policy != l.policy || sides[o.IsLong] || o.Status != 1 || !t.Live() || t.ID != o.ID.Dec() || o.Sequence != t.Sequence || t.Buy != o.IsLong || o.MarketID != 0 || o.SizeBase.Dec() != t.Base || !o.FilledBase.IsZero() || o.LimitPrice.Dec() != t.Limit || o.Type != 0 || o.TimeInForce != 3 || o.ReduceOnly || o.Deadline != w.Deadline || int64(o.Deadline)*1000-l.now <= l.cfg.Sender.Drain.Milliseconds() || o.Leverage.ToBig().Cmp(w.Leverage) != 0 || !o.TakeProfitPrice.IsZero() || !o.StopLossPrice.IsZero() || o.TriggerPrice.Dec() != t.Limit || !o.AcceptablePrice.IsZero() {
			return fail()
		}
		sides[o.IsLong] = true
	}
	if len(sides) != 2 {
		return fail()
	}
	l.policy = "neutral"
	if back {
		l.policy = "legacy"
	}
	return nil
}

package controls

import (
	"slices"
	"strings"

	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/recorder"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/risk"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/sender"
)

type Survivor struct {
	ID        string
	Market    uint64
	Client    sender.Client
	Remaining risk.Amount
	Waiting   bool
}

type Proof struct {
	Head, Next, Digest string
	CancelID           string
	Height, TimeMS     int64
	Count, Pending     int
	Positions          map[uint64]risk.Amount
	Orders             []Survivor
	Clear, Page        bool
}

// Verify counts every live ID in the keeper snapshot, including waiting
// triggers and markets outside the quoting set. It never trusts Manager.State.
func Verify(c Config, now int64, v sender.View) (Proof, error) {
	p := Proof{Page: true, Next: "repeat read"}
	if !c.Valid() || len(v.Blocks) == 0 || v.Pending == nil {
		return p, ErrUnsafe
	}
	b := v.Blocks[len(v.Blocks)-1]
	f := b.Frame
	a := f.Accounts[v.Account]
	if b.Hash == "" || a == nil || recorder.Participant(a.Record.Address) != c.House || f.Height <= 0 {
		return p, ErrUnsafe
	}
	p.Head = b.Hash
	p.Height = f.Height
	p.TimeMS = f.TimeMS
	p.Pending = len(v.Pending)
	p.Positions = map[uint64]risk.Amount{}
	for _, pos := range a.Positions {
		if _, dup := p.Positions[pos.MarketID]; dup || pos.Account != a.Record.Address {
			return p, ErrUnsafe
		}
		n := pos.SizeBase.ToBig()
		if !pos.IsLong {
			n.Neg(n)
		}
		p.Positions[pos.MarketID] = risk.Raw(n)
	}
	ids := map[string]bool{}
	for _, o := range f.Orders {
		if o.Account != a.Record.Address {
			continue
		}
		if o.Status > 4 {
			return p, ErrUnsafe
		}
		if o.Status > 1 {
			continue
		}
		id := o.ID.Dec()
		n := o.SizeBase.ToBig()
		n.Sub(n, o.FilledBase.ToBig())
		if ids[id] || o.ID.IsZero() || n.Sign() <= 0 {
			return p, ErrUnsafe
		}
		ids[id] = true
		p.Orders = append(p.Orders, Survivor{id, o.MarketID, o.Cloid, risk.Raw(n), o.Status == 0})
	}
	slices.SortFunc(p.Orders, func(a, b Survivor) int { return strings.Compare(a.ID, b.ID) })
	p.Count = len(p.Orders)
	if uint64(p.Count) != a.Record.OpenOrderCount || uint64(len(p.Positions)) != a.Record.PositionCount || age(now, p.TimeMS, 0) >= 2*c.HeadMS {
		return p, ErrUnsafe
	}
	switch {
	case p.Pending != 0:
		p.Next = "repeat after nonce reconciliation"
	case p.Count != 0:
		p.Next = "page and cancel by ID"
	default:
		p.Clear = true
		p.Page = false
		p.Next = "verified zero"
	}
	p.Digest = digest(p)
	return p, nil
}

// DrainStep is called on each committed head after a pull or stop. It
// journals the independent read before asking the sole sender to act.
// Each dispatch is one cancellation, never an admission or a nonce retry.
func (d *Desk) DrainStep(now int64, s *sender.Simulator, m *sender.Manager) (Proof, error) {
	d.mu.Lock()
	defer d.mu.Unlock()
	if len(d.mode) == 0 || s == nil || m == nil {
		return Proof{}, ErrUnsafe
	}
	v, err := s.Snapshot()
	if err != nil {
		return Proof{}, err
	}
	p, err := Verify(d.cfg, now, v)
	var request *sender.Request
	if err == nil {
		state := m.State()
		if state.Account != v.Account || state.Epoch != d.cfg.Epoch || state.Head != p.Head || state.Committed != v.Committed || uint64(len(state.Transactions)) != v.Committed+uint64(p.Pending) {
			p.Clear = false
			p.Page = true
			p.Next = "page and reconcile writer, head and nonce"
			err = ErrUnsafe
		} else if p.Pending == 0 {
			for _, o := range p.Orders {
				if d.mode[int(o.Market)] == "" && len(d.mode) != len(d.cfg.Markets) {
					continue
				}
				known := state.Orders[o.Client.String()]
				if known.ID != o.ID || !known.Live() || known.CancelRequested {
					err = ErrUnsafe
					break
				}
				for _, t := range state.Transactions {
					if t.Client == o.Client && t.Request.Method == sender.Place {
						request = &sender.Request{Method: sender.Cancel, Market: o.Market, Target: o.Client, Priority: sender.Emergency, Gas: t.Request.Gas, PriceWei: t.Request.PriceWei}
						p.CancelID = o.ID
						break
					}
				}
				if request == nil {
					err = ErrUnsafe
				}
				break
			}
			if err != nil {
				p.Next = "page and reconcile unmatched survivor"
			}
		}
	}
	p.Digest = ""
	p.Digest = digest(p)
	if e := d.append(event{Kind: "residual", MS: now, Proof: &p}); e != nil {
		return Proof{}, e
	}
	if err != nil || request == nil {
		return p, err
	}
	return p, m.Dispatch([]sender.Request{*request})
}

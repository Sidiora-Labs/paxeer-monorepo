package sender

import (
	"fmt"
	"math/big"
	"strconv"

	"github.com/Sidiora-Labs/Paxeer-X-Network/modules/perps/types"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/contract"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/sim"
	"github.com/ethereum/go-ethereum/common"
)

func (m *Manager) Sync() error {
	m.mu.Lock()
	defer m.mu.Unlock()
	v, err := m.sync()
	if err == nil {
		return m.drain(v)
	}
	return err
}

func (m *Manager) sync() (View, error) {
	if m.closed {
		return View{}, ErrStopped
	}
	v, err := m.transport.Snapshot()
	if err != nil {
		return v, err
	}
	s := &m.state
	if len(v.Blocks) == 0 || v.Account != s.Account || v.Pending == nil {
		return v, m.stop("unverified account")
	}
	parent := ""
	// A replay adapter may supply a suffix starting at the last committed
	// digest. Rehash that anchor and every successor, including the link.
	if _, pinned := m.checkpoints[v.Blocks[0].Hash]; m.replay && pinned {
		parent = v.Blocks[0].Parent
	}
	match := -1
	var last int64
	for i, b := range v.Blocks {
		if b.Parent != parent || b.digest() != b.Hash || b.Frame.Accounts[s.Account] == nil || b.Frame.TimeMS < last || b.Frame.TimeMS > 9_000_000_000_000 || b.Frame.Height <= 0 || i > 0 && b.Frame.Height != v.Blocks[i-1].Frame.Height+1 {
			return v, m.stop("incomplete ledger")
		}
		parent = b.Hash
		last = b.Frame.TimeMS
		if b.Hash == s.Head {
			match = i
		}
	}
	if s.Head != "" && match < 0 {
		for i := len(v.Blocks) - 1; i >= 0; i-- {
			if _, ok := m.checkpoints[v.Blocks[i].Hash]; ok {
				match = i
				break
			}
		}
		if match < 0 {
			return v, m.stop("no common checkpoint")
		}
		m.restore(m.checkpoints[v.Blocks[match].Hash])
		if err = m.save("rewind"); err != nil {
			return v, err
		}
	}
	for _, b := range v.Blocks[match+1:] {
		next := s.clone()
		if err = next.apply(b); err != nil {
			return v, m.stop(err.Error())
		}
		from := s.Committed
		*s = next
		if err = m.save("checkpoint", s.Transactions[from:s.Committed]...); err != nil {
			return v, err
		}
		m.checkpoints[s.Head] = s.clone()
	}
	if err = m.continuity(v); err != nil {
		return v, err
	}
	f := v.Blocks[len(v.Blocks)-1].Frame
	if s.Height != f.Height || s.TimeMS != f.TimeMS || s.Ledger != ledger(f, s.Account) {
		return v, m.stop("ledger checkpoint mismatch")
	}
	// Recheck held placements on timer wakes too. Revocation survives a
	// restart even if the callback would later allow fresh work.
	var revoked []Transaction
	for i := s.Committed; i < uint64(len(s.Transactions)); i++ {
		x := &s.Transactions[i]
		if x.Request.Method == Place && !x.Unsafe && (s.Stop != "" ||
			x.Request.Deadline <= uint64(s.TimeMS/1000) || !m.approve(s.clone(), x.Envelope)) {
			m.unsafe(x)
			revoked = append(revoked, *x)
		}
	}
	if len(revoked) != 0 {
		return v, m.save("revoked", revoked...)
	}
	return v, nil
}

// Pin the complete account, including positions, collateral and fees, plus
// funding, all conditional/terminal details and the committed block clock.
func ledger(f sim.Frame, account string) string {
	return hash(encode([]any{f.Accounts[account], f.Markets, f.Orders, f.TimeMS, f.Paused, f.Books}))
}

func (m *Manager) continuity(v View) error {
	s := &m.state
	if v.Account != s.Account || v.Pending == nil || v.Committed != s.Committed ||
		len(v.Pending) > len(s.Transactions)-int(s.Committed) {
		return m.stop("unknown writer")
	}
	for i := range len(v.Pending) {
		n := v.Committed + uint64(i)
		if v.Pending[n] == "" || v.Pending[n] != s.Transactions[n].Hash {
			return m.stop("nonce gap or foreign hash")
		}
	}
	return nil
}

// Restore canonical effects only. Keep all reservations, attempts, rolling
// charges, epochs and client generations acquired on the orphaned branch.
func (m *Manager) restore(cp State) {
	s := &m.state
	s.Head, s.Height, s.TimeMS, s.Committed = cp.Head, cp.Height, cp.TimeMS, cp.Committed
	s.Orders = cp.clone().Orders
	s.Ledger = cp.Ledger
	for i := range s.Transactions {
		x := &s.Transactions[i]
		if uint64(i) < cp.Committed {
			// A previously orphaned fork may become canonical again.
			*x = cp.Transactions[i]
			if s.Stop != "" && x.Request.Method == Place {
				m.unsafe(x)
			}
			continue
		}
		x.Approved = ""
		x.Included = ""
		x.Refusal = ""
		x.PaidWei = ""
		if x.Hash != "" {
			x.Phase = Signed
		}
		s.reserve(*x)
		if x.Request.Method == Place {
			// An orphan can reappear without a resend. Pull on sight until
			// a fresh risk check explicitly approves identical reconstruction.
			key := x.Client.String()
			o := s.Orders[key]
			o.Pull = true
			s.Orders[key] = o
		}
	}
}

func (s *State) reserve(x Transaction) {
	key := x.Client.String()
	o := s.Orders[key]
	if x.Request.Method == Place {
		o = Order{Client: x.Client, Market: x.Request.Market, Deadline: x.Request.Deadline, Base: x.Request.Base, Filled: "0", Status: Unknown, Pull: x.Unsafe}
		o.Limit, o.Buy, o.ReduceOnly = x.Request.Limit, x.Request.Buy, x.Request.ReduceOnly
	} else {
		o.CancelRequested = true
	}
	s.Orders[key] = o
}

func (s *State) apply(b Block) error {
	f := b.Frame
	account := f.Accounts[s.Account]
	owner := account.Record.Address
	before := s.Committed
	for i, r := range f.Receipts {
		if r.Index != i {
			return fmt.Errorf("receipt gap")
		}
		if r.Call.Account == s.Account {
			n := s.Committed
			if r.Call.Nonce == nil || *r.Call.Nonce != n || n >= uint64(len(s.Transactions)) {
				return fmt.Errorf("unknown writer")
			}
			x := &s.Transactions[n]
			call, err := x.Envelope.call()
			if err != nil || call != withNonce(r.Call, call.Nonce) || x.Hash == "" || b.Included[n] != x.Hash {
				return fmt.Errorf("unrecognized transaction")
			}
			x.Phase = Success
			x.Included = b.Hash
			x.PaidWei = r.PaidWei
			key := x.Client.String()
			o := s.Orders[key]
			if r.Error != "" {
				x.Phase = Revert
				x.Refusal = r.Revert
				if x.Request.Method == Place {
					o.Status = Rejected
				}
			} else if x.Request.Method == Place {
				if !joined(r, owner, *x) {
					return fmt.Errorf("inconsistent placement events")
				}
				o.ID = r.OrderID
				o.Sequence = r.Placed.Sequence
				o.Status = Resting
			} else if o.ID != x.OrderID {
				return fmt.Errorf("cancel identity changed")
			}
			if x.Request.Method != Place {
				o.CancelRequested = false
			}
			s.Orders[key] = o
			s.Committed++
		}
		if err := s.fills(owner, r.Events); err != nil {
			return err
		}
	}
	if int(s.Committed-before) != len(b.Included) {
		return fmt.Errorf("missing receipt")
	}
	if err := s.fills(owner, f.End); err != nil {
		return err
	}
	// Compare every known order, including terminal details and silent changes.
	seen := map[string]bool{}
	var live uint64
	for _, d := range f.Orders {
		if d.Account != owner {
			continue
		}
		key := Client(d.Cloid).String()
		o, ok := s.Orders[key]
		if !ok || seen[key] || o.ID != d.ID.Dec() || o.Market != d.MarketID ||
			o.Deadline != d.Deadline || d.FilledBase.Dec() != o.Filled ||
			d.SizeBase.Dec() != o.Base || d.FilledBase.Cmp(&d.SizeBase) > 0 ||
			d.Sequence != o.Sequence || d.IsLong != o.Buy || d.ReduceOnly != o.ReduceOnly ||
			d.LimitPrice.Dec() != o.Limit || d.Type != 0 || d.TimeInForce != 3 ||
			d.Leverage.Dec() != decimal(uint64(contract.Scale)) || !d.AcceptablePrice.IsZero() ||
			!d.TakeProfitPrice.IsZero() || !d.StopLossPrice.IsZero() {
			return fmt.Errorf("unverified order detail")
		}
		seen[key] = true
		switch d.Status {
		case types.OrderStatusResting:
			live++
			o.Status = Resting
			if o.Filled != "0" {
				o.Status = Partial
			}
		case types.OrderStatusFilled:
			if o.Filled != o.Base {
				return fmt.Errorf("incomplete fills")
			}
			o.Status = Filled
		case types.OrderStatusCancelled:
			o.Status = Cancelled
		case types.OrderStatusExpired:
			o.Status = Expired
		default:
			return fmt.Errorf("unknown conditional order")
		}
		s.Orders[key] = o
	}
	for key, o := range s.Orders {
		if o.ID != "" && !seen[key] {
			return fmt.Errorf("missing order")
		}
	}
	for _, x := range s.Transactions[before:s.Committed] {
		if x.Request.Method != Place && s.Orders[x.Client.String()].Live() {
			return fmt.Errorf("unresolved cancellation")
		}
	}
	if live != account.Record.OpenOrderCount || uint64(len(account.Positions)) != account.Record.PositionCount {
		return fmt.Errorf("ledger count mismatch")
	}
	s.Head = b.Hash
	s.Height = f.Height
	s.TimeMS = f.TimeMS
	s.Ledger = ledger(f, s.Account)
	return nil
}
func withNonce(c sim.Call, n *uint64) sim.Call { c.Nonce = n; return c }

// sim exposes ABI fields as strings. Compare against typed contract v1
// values including the actual options, never infer sequence from a log.
func joined(r sim.Receipt, owner common.Address, x Transaction) bool {
	d := r.Placed
	if d == nil || d.ID.Dec() != r.OrderID || d.Account != owner || d.Cloid != x.Client || d.SizeBase.Dec() != x.Request.Base {
		return false
	}
	p := contract.OrderPlaced{OrderId: d.ID.ToBig(), User: owner, MarketId: new(big.Int).SetUint64(x.Request.Market), IsLong: x.Request.Buy, SizeUsd: d.SizeUsd.ToBig()}
	l, _ := amount(x.Request.Limit)
	o := contract.OrderOptions{OrderId: p.OrderId, TimeInForce: 3, ReduceOnly: x.Request.ReduceOnly, LimitPrice: l, Deadline: x.Request.Deadline, Cloid: x.Client}
	var placed, options int
	for _, e := range r.Events {
		a := e.Args
		if a["orderId"] != p.OrderId.String() {
			continue
		}
		switch e.Name {
		case "OrderPlaced":
			if a["user"] != p.User.Hex() || a["marketId"] != p.MarketId.String() || a["orderType"] != "0" || a["isLong"] != strconv.FormatBool(p.IsLong) || a["triggerPrice"] != x.Request.Limit || a["sizeUsd"] != p.SizeUsd.String() {
				return false
			}
			placed++
		case "OrderOptions":
			if a["timeInForce"] != decimal(uint64(o.TimeInForce)) || a["reduceOnly"] != strconv.FormatBool(o.ReduceOnly) || a["limitPrice"] != o.LimitPrice.String() || a["acceptablePrice"] != "0" || a["deadline"] != decimal(o.Deadline) || a["cloid"] != fmt.Sprint(o.Cloid) {
				return false
			}
			options++
		}
	}
	return placed == 1 && options == 1
}
func (s *State) fills(owner common.Address, events []sim.Event) error {
	for _, e := range events {
		if e.Name != "Fill" {
			continue
		}
		a := e.Args
		maker, _ := amount(a["makerOrderId"])
		taker, _ := amount(a["takerOrderId"])
		fill := contract.Fill{Maker: common.HexToAddress(a["maker"]), Taker: common.HexToAddress(a["taker"]), MakerOrderId: maker, TakerOrderId: taker}
		for _, side := range []struct {
			who common.Address
			id  *big.Int
		}{{fill.Maker, maker}, {fill.Taker, taker}} {
			if side.who != owner {
				continue
			}
			q, ok := amount(a["sizeBase"])
			if !ok {
				return fmt.Errorf("unknown fill base")
			}
			found := false
			for key, o := range s.Orders {
				if o.ID != side.id.String() {
					continue
				}
				if a["marketId"] != decimal(o.Market) {
					return fmt.Errorf("wrong fill market")
				}
				prev, _ := amount(o.Filled)
				o.Filled = prev.Add(prev, q).String()
				s.Orders[key] = o
				found = true
			}
			if !found {
				return fmt.Errorf("unknown fill")
			}
		}
	}
	return nil
}

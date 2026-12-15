package sender

import (
	"errors"
	"math"
	"slices"
	"time"

	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/contract"
)

func (m *Manager) charge(r Request) error {
	s := &m.state
	now := m.now().UnixNano()
	if n := len(s.History); n > 0 && now < s.History[n-1].At {
		return m.stop("clock regression")
	}
	s.History = slices.DeleteFunc(s.History, func(a stamp) bool { return a.At <= now-int64(time.Second) })
	a := stamp{now, r.Market, r.Priority == Emergency && (r.Method == Cancel || r.Method == CancelClient)}
	if !m.cfg.allowed(s.History, a) {
		return ErrBudget
	}
	s.History = append(s.History, a)
	return nil
}

func (m *Manager) eligible(e Envelope) error {
	s := &m.state
	r := e.Request
	if r.Method != Place {
		o := s.Orders[r.Target.String()]
		if !o.Live() || o.Market != r.Market || o.ID != e.OrderID {
			return ErrInvalid
		}
		return nil
	}
	if s.Stop != "" {
		return ErrStopped
	}
	now := s.TimeMS / 1000
	if r.Deadline <= uint64(now+int64(m.cfg.Renew/time.Second)) || r.Deadline > uint64(now+int64(m.cfg.TTL/time.Second)) {
		return ErrInvalid
	}
	var book []slot
	for _, o := range s.Orders {
		if o.Reserved() && o.Client != e.Client {
			if o.Pull {
				return ErrApproval
			}
			book = append(book, slot{o.Market, int64(o.Deadline) * int64(time.Second)})
		}
	}
	book = append(book, slot{r.Market, int64(r.Deadline) * int64(time.Second)})
	return m.cfg.screen(book, s.TimeMS*int64(time.Millisecond), m.relativeHistory())
}

// Use the latest committed clock for deadlines and wall time for attempts.
func (m *Manager) relativeHistory() []stamp {
	now := m.now().UnixNano()
	h := slices.Clone(m.state.History)
	for i := range h {
		h[i].At = m.state.TimeMS*int64(time.Millisecond) - (now - h[i].At)
	}
	return h
}

func (m *Manager) refuse(err error) error {
	if e := m.save("refused " + err.Error()); e != nil {
		return e
	}
	return err
}

// Dispatch selects at most one action from a fresh risk-approved queue.
// The caller rebuilds the queue after each outcome.
func (m *Manager) Dispatch(queue []Request) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	v, err := m.sync()
	if err != nil {
		return err
	}
	if len(queue) == 0 {
		return ErrInvalid
	}
	return m.send(v, Rank(queue, m.state.Rotation)[0])
}

func (m *Manager) send(v View, r Request) error {
	decision := m.now()
	s := &m.state
	n := uint64(len(s.Transactions))
	if n-s.Committed >= uint64(m.cfg.Window) || int(n-s.Committed) != len(v.Pending) {
		return ErrBusy
	}
	for _, x := range s.Transactions[s.Committed:] {
		if x.Unsafe || x.Phase != Receipted && (s.Height-x.Height >= int64(m.cfg.AckBlocks) || m.now().UnixNano()-x.Started >= int64(m.cfg.Ack)) {
			return ErrBusy
		}
	}
	if err := m.charge(r); err != nil {
		return m.refuse(err)
	}
	e := Envelope{Chain: contract.ChainID, To: contract.Perps, Account: s.Account, Nonce: n, Request: r}
	if r.Method == Place {
		if s.Generation == maxGeneration {
			return m.stop("generation exhausted")
		}
		e.Client = client(r.Market, r.Buy, r.Level, s.Generation+1)
		if _, exists := s.Orders[e.Client.String()]; exists {
			return m.stop("client collision")
		}
	} else {
		o := s.Orders[r.Target.String()]
		if o.CancelRequested {
			return m.refuse(ErrBusy)
		}
		e.Client = r.Target
		e.OrderID = o.ID
	}
	data, err := e.wire()
	if err != nil {
		return m.refuse(ErrInvalid)
	}
	e.Digest = hash(data)
	if err = m.eligible(e); err != nil {
		return m.refuse(err)
	}
	if !m.approve(s.clone(), e) {
		return m.refuse(ErrApproval)
	}
	if s.Attempt == math.MaxUint64 {
		return m.stop("attempt overflow")
	}
	s.Attempt++
	if r.Method == Place {
		s.Generation++
	}
	x := Transaction{Envelope: e, Phase: Reserved, Intent: s.Attempt, Attempt: s.Attempt, Epoch: s.Epoch, Approved: s.Head, Height: s.Height, Started: m.now().UnixNano()}
	s.reserve(x)
	s.Transactions = append(s.Transactions, x)
	s.Rotation = r.Market + 1
	if err = m.save("reserved", x); err != nil {
		return err
	}
	return m.sign(n, decision)
}

// Retry never takes replacement fields. A lost result and a crash just
// before broadcast are deliberately indistinguishable to the outbox.
func (m *Manager) Retry(n uint64) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	decision := m.now()
	v, err := m.sync()
	if err != nil {
		return err
	}
	s := &m.state
	if n < s.Committed || n >= uint64(len(s.Transactions)) || n > s.Committed+uint64(len(v.Pending)) {
		return ErrBusy
	}
	x := &s.Transactions[n]
	if err = m.charge(x.Request); err != nil {
		return m.refuse(err)
	}
	if s.Attempt == math.MaxUint64 {
		return m.stop("attempt overflow")
	}
	s.Attempt++
	x.Attempt = s.Attempt
	x.Epoch = s.Epoch
	if err = m.save("retry", *x); err != nil {
		return err
	}
	return m.sign(n, decision)
}
func (m *Manager) sign(n uint64, decision time.Time) error {
	s := &m.state
	x := &s.Transactions[n]
	data, err := x.Envelope.wire()
	if err != nil || hash(data) != x.Digest {
		return m.stop("payload mismatch")
	}
	v, err := m.transport.Snapshot()
	if err != nil {
		return err
	}
	if len(v.Blocks) == 0 || v.Blocks[len(v.Blocks)-1].Hash != s.Head {
		return m.refuse(ErrApproval)
	}
	if err = m.continuity(v); err != nil {
		return err
	}
	if err = m.eligible(x.Envelope); err != nil {
		return m.refuse(err)
	}
	if x.Unsafe || !m.approve(s.clone(), x.Envelope) {
		if x.Request.Method == Place {
			m.unsafe(x)
		}
		return m.refuse(ErrApproval)
	}
	if x.Request.Method == Place && m.now().Sub(decision) > m.cfg.Decision {
		return m.refuse(ErrApproval)
	}
	signed, err := m.signer.Sign(x.Envelope, data)
	if err != nil || len(signed) == 0 {
		return m.refuse(errors.New("signing failed"))
	}
	m.hit("after sign")
	h := hash(signed)
	if x.Hash != "" && x.Hash != h {
		return m.stop("nonidentical reconstruction")
	}
	x.Hash = h
	x.Phase = Signed
	x.Approved = s.Head
	if x.Request.Method == Place {
		key := x.Client.String()
		o := s.Orders[key]
		o.Pull = false
		s.Orders[key] = o
	}
	if err = m.save("signed", *x); err != nil {
		return err
	}
	receipt, err := m.transport.Broadcast(s.Head, x.Envelope, signed)
	m.hit("after broadcast")
	x.Phase = Submitted
	if e := m.save("submitted", *x); e != nil {
		return e
	}
	if err != nil {
		return errors.New("ambiguous broadcast")
	}
	if receipt {
		x.Phase = Receipted
		return m.save("receipted", *x)
	}
	return nil
}
func (m *Manager) unsafe(x *Transaction) {
	x.Unsafe = true
	key := x.Client.String()
	o := m.state.Orders[key]
	o.Pull = true
	m.state.Orders[key] = o
}

// Pull revokes additions permanently and keeps all unresolved nonces.
// Subsequent Sync calls continue draining on every observed block.
func (m *Manager) Pull() error {
	m.mu.Lock()
	defer m.mu.Unlock()
	v, err := m.sync()
	if err != nil {
		return err
	}
	for i := range m.state.Transactions {
		x := &m.state.Transactions[i]
		if x.Request.Method == Place && m.state.Orders[x.Client.String()].Reserved() {
			m.unsafe(x)
		}
	}
	m.state.Stop = "operator pull"
	if err = m.save("pull"); err != nil {
		return err
	}
	return m.drain(v)
}

func (m *Manager) drain(v View) error {
	var q []Request
	for _, x := range m.state.Transactions {
		o := m.state.Orders[x.Client.String()]
		if x.Request.Method == Place && o.Pull && o.Live() && !o.CancelRequested {
			q = append(q, Request{Method: Cancel, Priority: Emergency, Market: o.Market, Target: o.Client, Due: o.Deadline, Loss: x.Request.Loss, Gas: x.Request.Gas, PriceWei: x.Request.PriceWei})
		}
	}
	if len(q) == 0 {
		return nil
	}
	return m.send(v, Rank(q, m.state.Rotation)[0])
}

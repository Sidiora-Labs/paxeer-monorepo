package sender

import (
	"errors"
	"slices"
	"sync"

	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/sim"
)

// Blocks are immutable, including all keeper details and synthetic logs.
// Included binds each canonical house nonce to the accepted payload hash.
type Block struct {
	Frame        sim.Frame
	Hash, Parent string
	Included     map[uint64]string
}
type View struct {
	Blocks    []Block
	Account   string
	Committed uint64
	Pending   map[uint64]string
}

type Transport interface {
	Snapshot() (View, error)
	Broadcast(head string, e Envelope, signed []byte) (receipted bool, err error)
}

type queued struct {
	Call sim.Call
	Hash string
}

// Simulator keeps the sequencer separate from the sender's lifetime.
// Delay is in additional blocks. Only the contiguous due prefix can land.
type Simulator struct {
	mu       sync.Mutex
	scenario sim.Scenario
	driver   *sim.Driver
	account  string
	blocks   []Block
	inputs   []sim.Block
	pending  map[uint64]queued
	nonce    uint64
	delay    int
}

func NewSimulator(s sim.Scenario, account string) (*Simulator, error) {
	if _, ok := s.Accounts[account]; !ok {
		return nil, ErrInvalid
	}
	d, err := sim.New(s)
	if err != nil {
		return nil, err
	}
	return &Simulator{scenario: s, driver: d, account: account, pending: map[uint64]queued{}}, nil
}

func (s *Simulator) Delay(extra int) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if extra < 0 {
		return ErrInvalid
	}
	s.delay = extra
	return nil
}
func (s *Simulator) Snapshot() (View, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	v := View{Account: s.account, Blocks: slices.Clone(s.blocks), Committed: s.nonce, Pending: map[uint64]string{}}
	for n, p := range s.pending {
		v.Pending[n] = p.Hash
	}
	return v, nil
}
func (s *Simulator) Broadcast(head string, e Envelope, signed []byte) (bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if len(s.blocks) == 0 || head != s.blocks[len(s.blocks)-1].Hash {
		return false, ErrApproval
	}
	c, err := e.call()
	if err != nil || e.Account != s.account || len(signed) == 0 {
		return false, ErrInvalid
	}
	if p, ok := s.pending[e.Nonce]; ok {
		if p.Hash != hash(signed) {
			return false, ErrBusy
		}
		return true, nil
	}
	if e.Nonce != s.nonce+uint64(len(s.pending)) {
		return false, ErrBusy
	}
	c.Delay = s.delay
	s.pending[e.Nonce] = queued{c, hash(signed)}
	return true, nil
}

func (b Block) digest() string {
	return hash(encode(struct {
		Parent   string
		Frame    sim.Frame
		Included map[uint64]string
	}{b.Parent, b.Frame, b.Included}))
}

// Step processes exterior calls before house calls of equal priority.
func (s *Simulator) Step(in sim.Block) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	in.Calls = slices.Clone(in.Calls)
	for _, c := range in.Calls {
		if c.Account == s.account {
			return ErrInvalid
		}
	}
	b := Block{Included: map[uint64]string{}}
	if len(s.blocks) > 0 {
		b.Parent = s.blocks[len(s.blocks)-1].Hash
	}
	n := s.nonce
	for {
		p, ok := s.pending[n]
		if !ok || p.Call.Delay > 0 {
			break
		}
		in.Calls = append(in.Calls, p.Call)
		b.Included[n] = p.Hash
		n++
	}
	f, err := s.driver.Step(in)
	if err != nil {
		return err
	}
	for i, p := range s.pending {
		if i < n {
			delete(s.pending, i)
		} else if p.Call.Delay > 0 {
			p.Call.Delay--
			s.pending[i] = p
		}
	}
	b.Frame = f
	b.Hash = b.digest()
	s.nonce = n
	s.blocks = append(s.blocks, b)
	s.inputs = append(s.inputs, in)
	return nil
}

// Rewind discards orphaned sequencer admissions. Sender reservations survive.
func (s *Simulator) Rewind(count int) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if count < 1 || count >= len(s.blocks) {
		return errors.New("invalid rewind")
	}
	d, err := sim.New(s.scenario)
	if err != nil {
		return err
	}
	keep := len(s.blocks) - count
	var nonce uint64
	for i, in := range s.inputs[:keep] {
		f, err := d.Step(in)
		if err != nil {
			return err
		}
		b := s.blocks[i]
		b.Frame = f
		if b.digest() != b.Hash {
			return errors.New("non-deterministic checkpoint")
		}
		nonce += uint64(len(b.Included))
	}
	s.driver = d
	s.nonce = nonce
	s.blocks = s.blocks[:keep]
	s.inputs = s.inputs[:keep]
	clear(s.pending)
	return nil
}

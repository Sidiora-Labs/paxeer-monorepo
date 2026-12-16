package recorder

import (
	"errors"
	"fmt"
)

// Amounts are decimal integer strings in contract v1 units. Times are Unix ns
// unless explicitly named. The session identifies the monotonic clock epoch.
type Clock struct {
	UTC, Elapsed, ErrorNS int64
	Session               string
}
type Fields map[string]string
type Input struct {
	Source                                      string
	Sequence                                    uint64
	Market                                      string
	Raw, Normalized, Provenance, Curves, Health Fields
}
type Intent struct {
	Decision, Frame, Strategy, Market, Fair, Regime, Side, Action, Stop       string
	LocalSequence, Level                                                      uint64
	Features, Costs, Proposed, Rounded, Suppressed, LimitsBefore, LimitsAfter Fields
	Reasons                                                                   []string
}
type Attempt struct {
	Chain, Epoch, Nonce, Attempt                                                     uint64
	Account, Decision, ClientID, PayloadDigest, Hash, State, Refusal, Reconciliation string
	Payload, Fees, Reserve, Gas                                                      Fields
	Times                                                                            map[string]int64
	Inclusion                                                                        *Location
}
type Portfolio struct {
	Frame                                                                                                     string
	BaseIntervals, Basis, Funding, Pending, Margin, EquityBridge, Hedge, Stress, Reserves, Latches, Overrides Fields
}
type Location struct {
	Height       uint64
	Hash         string
	Tx, Log, Sub uint64
}
type Lifecycle struct {
	Request   bool
	At        Location
	Name      string
	Fields    Fields
	ExactBase string
}
type Book struct {
	At       Location
	Reason   string
	Order    *Order
	Depth    []Band
	Checksum string
	Unknown  []string
}
type Block struct {
	Head            Head
	Software, Rules string
	Transactions    []Transaction
	Receipts        []Receipt
}
type Record struct {
	Clock       Clock
	Block       *Block     `json:",omitempty"`
	Input       *Input     `json:",omitempty"`
	Intent      *Intent    `json:",omitempty"`
	Transaction *Attempt   `json:",omitempty"`
	Book        *Book      `json:",omitempty"`
	Lifecycle   *Lifecycle `json:",omitempty"`
	Portfolio   *Portfolio `json:",omitempty"`
}
type Invalidation struct {
	Reason     string
	Restore    Head
	Tombstones []Head
}
type Batch struct {
	Records    []Record      `json:",omitempty"`
	Checkpoint *State        `json:",omitempty"`
	Invalidate *Invalidation `json:",omitempty"`
}

var ErrEvidence = errors.New("invalid evidence")

func (b Batch) validate() error {
	if b.Invalidate != nil {
		if b.Invalidate.Reason == "" || b.Checkpoint != nil || len(b.Records) != 0 {
			return ErrEvidence
		}
		return nil
	}
	if b.Checkpoint != nil {
		if err := b.Checkpoint.check(); err != nil {
			return err
		}
		if len(b.Records) > 0 && b.Records[0].Block == nil {
			return ErrEvidence
		}
	}
	if len(b.Records) == 0 && b.Checkpoint == nil {
		return ErrEvidence
	}
	for i, r := range b.Records {
		c := r.Clock
		if c.UTC <= 0 || c.Elapsed < 0 || c.ErrorNS < 0 || c.Session == "" {
			return fmt.Errorf("%w: clock %d", ErrEvidence, i)
		}
		n := 0
		if r.Block != nil {
			n++
			if i != 0 || b.Checkpoint == nil || r.Block.Head != b.Checkpoint.Head {
				return ErrEvidence
			}
		}
		if x := r.Input; x != nil {
			n++
			if x.Source == "" {
				return ErrEvidence
			}
		}
		if x := r.Intent; x != nil {
			n++
			if x.Decision == "" || x.Frame == "" || x.Action == "" {
				return ErrEvidence
			}
		}
		if x := r.Transaction; x != nil {
			n++
			if x.Chain != 125 || x.Account == "" || x.Decision == "" || x.Attempt == 0 || x.State == "" || x.Epoch == 0 {
				return ErrEvidence
			}
			if x.Inclusion != nil && (b.Checkpoint == nil || x.Hash == "" || x.Inclusion.Hash != b.Checkpoint.Head.Hash || x.Inclusion.Height != b.Checkpoint.Head.Height) {
				return ErrEvidence
			}
		}
		if r.Book != nil {
			n++
		}
		if r.Lifecycle != nil {
			n++
		}
		if x := r.Portfolio; x != nil {
			n++
			if x.Frame == "" {
				return ErrEvidence
			}
		}
		if n != 1 {
			return ErrEvidence
		}
	}
	return nil
}

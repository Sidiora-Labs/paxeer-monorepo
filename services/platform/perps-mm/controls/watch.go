package controls

import (
	"encoding/json"
	"math"
	"math/big"
	"slices"
	"strconv"

	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/contract"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/recorder"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/reference"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/risk"
)

const Source = "controls/observations/v1"

// Observation joins independently observed clocks to one pinned account read.
// An absent count or positions map is unknown, never an empty account.
type Observation struct {
	Hash, House                                                                    string
	Market                                                                         int
	HeartbeatMS, ExposureMS, ReferenceMS, RiskMS                                   int64
	Epoch                                                                          uint64
	UncertaintyMS                                                                  int64
	Count                                                                          *int
	Positions                                                                      map[int]risk.Amount
	Pending                                                                        []string
	Reference                                                                      reference.Result
	Risk                                                                           *risk.Control
	RecoveryClear, NonceOK, GasOK, Reconciled, LedgerOK, WriterOK, VenueOpen, Warm bool
	IndependentDepth, Loss, Budget, Headroom                                       risk.Amount
	StressFailures                                                                 []string
	Excluded                                                                       bool // independently verified unavailable interval
}

func (o Observation) Record(clock recorder.Clock) recorder.Record {
	b, _ := json.Marshal(o)
	return recorder.Record{Clock: clock, Input: &recorder.Input{Source: Source, Market: strconv.Itoa(o.Market), Normalized: recorder.Fields{"observation": string(b)}}}
}

type Evidence struct {
	Cursor                         recorder.Cursor
	State                          recorder.State
	FrameMS, DecisionMS, JournalMS int64
	Decision                       recorder.Intent
	Observation
}

// Read verifies the recorder's hash chain and only joins records to their
// original block. No quote readiness or sender state enters this reader.
func Read(path string) (map[int]Evidence, error) {
	out := map[int]Evidence{}
	var state recorder.State
	var frame, clockError int64
	tip, err := recorder.Replay(path, func(e recorder.Entry) error {
		b := e.Batch
		if b.Invalidate != nil {
			state = recorder.State{}
			frame, clockError = 0, 0
			clear(out)
		}
		if b.Checkpoint != nil {
			h := b.Checkpoint.Head
			if state.Head.Hash != "" && (h.Parent != state.Head.Hash || h.Height != state.Head.Height+1) {
				return ErrUnsafe
			}
			state = *b.Checkpoint
			clear(out)
			frame, clockError = 0, 0
		}
		for _, r := range b.Records {
			if r.Clock.ErrorNS < 0 {
				return recorder.ErrEvidence
			}
			clockError = max(clockError, r.Clock.ErrorNS/1e6)
			if r.Clock.ErrorNS%1e6 != 0 {
				clockError = max(clockError, r.Clock.ErrorNS/1e6+1)
			}
			ms := r.Clock.UTC / 1e6
			switch {
			case r.Block != nil:
				if r.Block.Head != state.Head {
					return ErrUnsafe
				}
				frame = ms
			case r.Intent != nil && r.Intent.Frame == state.Head.Hash:
				id, err := strconv.Atoi(r.Intent.Market)
				if err != nil {
					return ErrUnsafe
				}
				x := out[id]
				x.Decision = *r.Intent
				x.DecisionMS = ms
				out[id] = x
			case r.Input != nil && r.Input.Source == Source:
				var o Observation
				if json.Unmarshal([]byte(r.Input.Normalized["observation"]), &o) != nil || r.Input.Market != strconv.Itoa(o.Market) || o.Hash != state.Head.Hash {
					return ErrUnsafe
				}
				x := out[o.Market]
				x.Observation = o
				x.JournalMS = ms
				out[o.Market] = x
			}
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	for id, x := range out {
		x.Cursor = tip
		x.State = state
		x.FrameMS = frame
		if x.UncertaintyMS >= 0 {
			x.UncertaintyMS = max(x.UncertaintyMS, clockError)
		}
		out[id] = x
	}
	return out, nil
}

type Ages struct{ Decision, Frame, Journal, Reference, Aggregate, Check, Heartbeat, Exposure, Risk int64 }
type Health struct {
	UntilMS                                  int64
	Cursor                                   recorder.Cursor
	Market                                   int
	AtMS                                     int64
	Head                                     recorder.Head
	Ages                                     Ages
	Ready, Page, Excluded                    bool
	Service, Action, Digest                  string
	Causes, Limits, StressFailures           []string
	Bid, Ask                                 [5]risk.Amount
	IndependentDepth, Loss, Budget, Headroom risk.Amount
	IDs, Pending                             []string
	Positions                                map[int]risk.Amount
}

func age(now, then, extra int64) int64 {
	if then <= 0 || then > now || extra < 0 || now-then > math.MaxInt64-extra {
		return math.MaxInt64
	}
	return now - then + extra
}
func plus(a, b int64) int64 {
	if a < 0 || b < 0 || a > math.MaxInt64-b {
		return math.MaxInt64
	}
	return a + b
}

func (h *Health) trip(action, reason string) {
	if h.Action != "stop" {
		h.Action = action
	}
	if !slices.Contains(h.Causes, reason) {
		h.Causes = append(h.Causes, reason)
	}
	h.Page = true
	h.Ready = false
	if h.Action == "stop" {
		h.Service = "stopped"
	} else {
		h.Service = "pulled"
	}
}

// inspect recomputes the service and safety answer on every wake, including
// wall-clock ticks for which absolutely nothing arrived.
func inspect(c Config, id int, now int64, e Evidence) Health {
	o := e.Observation
	h := Health{Cursor: e.Cursor, Market: id, AtMS: now, Head: e.State.Head, Service: "unknown", Excluded: o.Excluded,
		IndependentDepth: o.IndependentDepth, Loss: o.Loss, Budget: o.Budget, Headroom: o.Headroom, StressFailures: o.StressFailures,
		Positions: o.Positions, Pending: o.Pending}
	a := func(t int64) int64 { return age(now, t, o.UncertaintyMS) }
	r := o.Reference
	h.Ages = Ages{a(e.DecisionMS), a(e.FrameMS), a(e.JournalMS), a(o.ReferenceMS), plus(a(o.ReferenceMS), r.AggregateAgeMS), 0, a(o.HeartbeatMS), a(o.ExposureMS), a(o.RiskMS)}
	h.Ages.Frame = max(h.Ages.Frame, plus(h.Ages.Reference, r.HeadAgeMS))
	for _, check := range r.Checks {
		h.Ages.Check = max(h.Ages.Check, a(check.Latest.MS), a(check.Aligned.MS))
		h.Ages.Check = max(h.Ages.Check, plus(h.Ages.Reference, check.LatestAgeMS), plus(h.Ages.Reference, check.AlignedAgeMS))
	}
	if len(r.Checks) == 0 {
		h.Ages.Check = math.MaxInt64
	}
	if !c.Valid() || now <= 0 || now >= c.ExpiresMS || !slices.Contains(c.Markets, id) {
		h.trip("stop", "config")
		return h
	}
	if o.UncertaintyMS < 0 || o.UncertaintyMS > c.ClockMS {
		h.trip("stop", "clock")
	}
	if h.Head.Height == 0 || h.Head.Hash == "" || h.Head.Hash != o.Hash || o.Market != id || o.House != c.House || e.State.Orders == nil || e.State.Digest == "" {
		h.trip("stop", "canonical")
	}
	deadline := c.HeadMS + c.DecisionMS
	// Bound reuse even between watchdog ticks, including feed trip edges.
	lease := min(c.DecisionMS, 2*c.HeadMS-h.Ages.Frame, c.CheckMS-h.Ages.Check, c.AggregateMS-h.Ages.Aggregate,
		deadline-max(h.Ages.Decision, h.Ages.Exposure, h.Ages.Journal, h.Ages.Heartbeat, h.Ages.Risk, h.Ages.Reference)+1)
	h.UntilMS = min(c.ExpiresMS, plus(now, max(int64(0), lease)))
	if h.Ages.Frame >= 2*c.HeadMS {
		h.trip("pull", "frame")
	}
	if e.Decision.Decision == "" || e.Decision.Action == "" || e.Decision.Frame != h.Head.Hash || e.Decision.Market != strconv.Itoa(id) || h.Ages.Decision > deadline || e.DecisionMS < e.FrameMS || e.DecisionMS-e.FrameMS > c.DecisionMS {
		h.trip("pull", "decision")
	}
	if !o.WriterOK || e.Cursor.Sequence == 0 || e.Cursor.Digest == "" || h.Ages.Journal > deadline {
		h.trip("stop", "journal")
	}
	if h.Ages.Heartbeat > deadline || o.Epoch != c.Epoch {
		h.trip("stop", "heartbeat/epoch")
	}
	if !o.NonceOK {
		h.trip("stop", "nonce")
	}
	if !o.GasOK {
		h.trip("pull", "gas")
	}
	if !o.LedgerOK {
		h.trip("stop", "ledger")
	}
	if !o.Reconciled || o.Positions == nil || o.Pending == nil || h.Ages.Exposure > deadline {
		h.trip("stop", "exposure")
	}
	if !o.VenueOpen || o.Excluded {
		h.trip("pull", "closed")
	}
	if !o.Warm {
		h.trip("pull", "warming")
	}
	if !r.Valid || r.Trip || r.K == nil || r.K.Sign() <= 0 || r.VenueMark == nil || r.VenueMark.Sign() <= 0 || r.F == nil || r.F.Sign() <= 0 || h.Ages.Reference > deadline || h.Ages.Aggregate >= c.AggregateMS || h.Ages.Check >= c.CheckMS {
		h.trip("pull", "reference")
	}
	if o.Risk == nil || h.Ages.Risk > deadline || o.Risk.Action > risk.Stop {
		h.trip("stop", "risk")
	} else {
		for _, v := range o.Risk.Rules {
			h.Limits = append(h.Limits, v.Reason)
		}
		switch {
		case o.Risk.Action == risk.Stop:
			h.trip("stop", "risk")
		case o.Risk.Action >= risk.ReduceOnly || o.Risk.BlockBuy || o.Risk.BlockSell || o.Risk.Freeze:
			h.trip("pull", "risk")
		}
	}
	if len(o.StressFailures) > 0 {
		h.trip("stop", "stress")
	}
	for key, v := range e.State.Orders {
		if v.Owner != c.House {
			continue
		}
		h.IDs = append(h.IDs, key)
		if key != v.ID || v.Status > 1 || v.Sequence == 0 {
			h.trip("stop", "order details")
			continue
		}
		market, err := strconv.Atoi(v.Market)
		if err != nil || !slices.Contains(c.Markets, market) {
			h.trip("stop", "unenrolled")
			continue
		}
		if market != id || v.Status != 1 || v.ReduceOnly {
			continue
		}
		if v.Deadline <= uint64(now/1000) || v.Type != 0 || v.TIF != 3 {
			h.trip("pull", "unsafe order")
			continue
		}
		if v.Deadline <= math.MaxInt64/1000 {
			h.UntilMS = min(h.UntilMS, int64(v.Deadline)*1000)
		}
		if r.F == nil || r.F.Sign() <= 0 {
			continue
		}
		if !h.depth(v, r.F) {
			h.trip("pull", "order band")
		}
	}
	slices.Sort(h.IDs)
	if o.Count == nil || *o.Count != len(h.IDs) {
		h.trip("stop", "order count")
	}
	if h.Action == "" {
		switch {
		case h.Bid[4].Raw().Sign() > 0 && h.Ask[4].Raw().Sign() > 0:
			h.Ready = true
			h.Service = "two-sided"
		case h.Bid[4].Raw().Sign() > 0 || h.Ask[4].Raw().Sign() > 0:
			h.Service = "one-sided"
		default:
			h.Service = "empty"
		}
	}
	return h
}

var bands = [5]int64{10, 25, 50, 100, 200}

// F is in dollars. Limits and base are raw 18-decimal contract units.
func (h *Health) depth(o recorder.Order, f *big.Rat) bool {
	p, ok := new(big.Int).SetString(o.Limit, 10)
	q, valid := new(big.Int).SetString(o.Remaining, 10)
	if !ok || !valid || p.Sign() <= 0 || q.Sign() <= 0 {
		return false
	}
	usd, err := contract.MarkedUSD(q, p)
	if err != nil || usd.Sign() == 0 {
		return false
	}
	left := new(big.Int).Mul(p, f.Denom())
	right := new(big.Int).Mul(f.Num(), big.NewInt(contract.Scale))
	d := new(big.Int).Sub(left, right)
	if o.Buy && d.Sign() >= 0 || !o.Buy && d.Sign() <= 0 {
		return false
	}
	d.Mul(d.Abs(d), big.NewInt(10000))
	side := &h.Ask
	if o.Buy {
		side = &h.Bid
	}
	for i, b := range bands {
		if d.Cmp(new(big.Int).Mul(right, big.NewInt(b))) <= 0 {
			side[i] = risk.Raw(new(big.Int).Add(side[i].Raw(), usd))
		} else if i == 4 {
			return false
		}
	}
	return true
}

// BoundTo lets a consumer reject changed decisions or substituted evidence.
func (h Health) BoundTo(c Config, e Evidence) bool {
	want := h.Digest
	h.Digest = ""
	return want == digest(struct {
		Config   Config
		Evidence Evidence
		Answer   Health
	}{c, e, h})
}

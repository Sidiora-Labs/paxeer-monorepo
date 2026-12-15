package sim

import (
	"cmp"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"math/big"
	"slices"
	"time"

	"github.com/Sidiora-Labs/Paxeer-X-Network/modules/perps/keeper"
	"github.com/Sidiora-Labs/Paxeer-X-Network/modules/perps/types"
	sdk "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/types"
)

type Account struct {
	Record       types.Account
	Margin       keeper.MarginSummary
	Fees         keeper.AccountFeeTier
	Withdrawable string
	Positions    []types.Position
}
type Level struct {
	Price, Base string
	Orders      []string
}
type Market struct {
	Config     types.Market
	State      types.MarketState
	OI         keeper.MarketOpenInterest
	Cap        string
	Bids, Asks []Level
}

// Frame contains the ordered transaction and synthetic receipts together
// with keeper state after EndBlock, including the protocol accounts.
type Frame struct {
	Books *types.VenueBooks

	Height, TimeMS   int64
	Paused           bool
	Receipts         []Receipt
	SyntheticIndex   *int
	End, Diagnostics []Event
	Orders           []types.Order
	Accounts         map[string]*Account
	Markets          map[uint64]*Market
}
type Pending struct {
	Call Call
	Sent int64
	Due  int
}
type Result struct {
	Blocks  []Frame
	Pending []Pending
	Digest  string
}

func (v *venue) book(id uint64, buy bool) ([]Level, error) {
	var levels []Level
	var sum big.Int
	err := v.k.IterateBook(v.ctx, id, types.SideOf(buy), func(o types.Order) bool {
		p := o.LimitPrice.Dec()
		if len(levels) == 0 || levels[len(levels)-1].Price != p {
			if v.depth > 0 && len(levels) >= v.depth {
				return true
			}
			levels = append(levels, Level{Price: p})
			sum.SetInt64(0)
		}
		level := &levels[len(levels)-1]
		sum.Add(&sum, new(big.Int).Sub(o.SizeBase.ToBig(), o.FilledBase.ToBig()))
		level.Base = sum.String()
		level.Orders = append(level.Orders, o.ID.Dec())
		return false
	})
	return levels, err
}

func (v *venue) snapshot(f *Frame) error {
	ctx, k := v.ctx, v.k
	params, err := k.GetParams(ctx)
	if err != nil {
		return err
	}
	f.Paused = params.Paused
	f.Books = new(types.VenueBooks)
	if raw := ctx.KVStore(v.key).Get(types.VenueBooksKey); raw != nil {
		if err := f.Books.Unmarshal(raw); err != nil {
			return err
		}
	}
	iter := sdk.KVStorePrefixIterator(ctx.KVStore(v.key), types.OrderPrefix)
	defer iter.Close()
	for ; iter.Valid(); iter.Next() {
		var o types.Order
		if err := o.Unmarshal(iter.Value()); err != nil {
			return err
		}
		f.Orders = append(f.Orders, o)
	}
	f.Accounts = map[string]*Account{}
	for name, addr := range v.accounts {
		a := new(Account)
		if a.Record, err = k.GetAccount(ctx, addr); err != nil {
			return err
		}
		if a.Positions, err = k.AccountPositions(ctx, addr); err != nil {
			return err
		}
		if a.Margin, err = k.AccountMargin(ctx, addr); err != nil {
			return err
		}
		if a.Fees, err = k.FeeTier(ctx, addr); err != nil {
			return err
		}
		w, err := k.Withdrawable(ctx, addr)
		if err != nil {
			return err
		}
		a.Withdrawable = w.Dec()
		f.Accounts[name] = a
	}
	f.Markets = map[uint64]*Market{}
	for _, id := range v.markets {
		m := new(Market)
		if m.Config, err = k.GetMarket(ctx, id); err != nil {
			return err
		}
		if m.State, err = k.GetMarketState(ctx, id); err != nil {
			return err
		}
		if m.OI, err = k.OpenInterest(ctx, id); err != nil {
			return err
		}
		cap, err := k.OpenInterestCap(ctx, id)
		if err != nil {
			return err
		}
		m.Cap = cap.String()
		if m.Bids, err = v.book(id, true); err != nil {
			return err
		}
		if m.Asks, err = v.book(id, false); err != nil {
			return err
		}
		f.Markets[id] = m
	}
	return nil
}

// Strategy receives a private copy of a committed frame, never pending inputs.
type Strategy func(account string, observed Frame) ([]Call, error)

type Driver struct {
	v      *venue
	next   map[string]uint64
	labels map[[2]string]string
	queue  []Pending
	step   int
}

// New seeds at the first block's clock. The caller passes each block,
// including the first, to Step.
func New(s Scenario) (*Driver, error) {
	v, err := newVenue(s)
	if err != nil {
		return nil, err
	}
	return &Driver{v: v, next: map[string]uint64{}, labels: map[[2]string]string{}}, nil
}

// Step advances a single scenario block. Discard the driver on a malformed
// scenario (Go error). Venue refusals are ordinary receipts.
func (d *Driver) Step(b Block) (Frame, error) {
	v := d.v
	f := Frame{Height: b.Height, TimeMS: b.TimeMS}
	if b.Height <= 0 || b.TimeMS < 0 || d.step > 0 && (b.Height <= v.ctx.BlockHeight() || b.TimeMS < v.ctx.BlockTime().UnixMilli()) {
		return f, fmt.Errorf("invalid block clock")
	}
	v.ctx = v.ctx.WithBlockHeight(b.Height).WithBlockTime(time.UnixMilli(b.TimeMS).UTC()).WithEventManager(sdk.NewEventManager())
	if b.MaxAgeMS != nil || b.SkewMS != nil {
		params := v.pf.GetParams(v.ctx)
		if b.MaxAgeMS != nil {
			params.MaxPriceAgeMs = *b.MaxAgeMS
		}
		if b.SkewMS != nil {
			params.MaxClockSkewMs = *b.SkewMS
		}
		if err := v.pf.SetParams(v.ctx, params); err != nil {
			return f, err
		}
	}
	for _, c := range b.Calls {
		if c.Delay < 0 || c.Delay > int(^uint(0)>>1)-d.step {
			return f, fmt.Errorf("invalid delay")
		}
		d.queue = append(d.queue, Pending{c, b.Height, d.step + c.Delay})
	}
	slices.SortStableFunc(d.queue, func(a, b Pending) int { return cmp.Compare(a.Call.Priority, b.Call.Priority) })
	// A missing nonce can become executable later in this same block.
	for {
		i := slices.IndexFunc(d.queue, func(p Pending) bool {
			return p.Due <= d.step && (p.Call.Nonce == nil || *p.Call.Nonce <= d.next[p.Call.Account])
		})
		if i < 0 {
			break
		}
		p := d.queue[i]
		d.queue = slices.Delete(d.queue, i, i+1)
		c := p.Call
		if c.Nonce != nil {
			if *c.Nonce < d.next[c.Account] {
				return f, fmt.Errorf("nonce already consumed for %s", c.Account)
			}
			d.next[c.Account]++
		}
		// Rebind recorder references as successful placements take IDs.
		key := [2]string{c.Account, c.Label}
		if c.Label != "" {
			switch c.Op {
			case "place":
				if _, exists := d.labels[key]; exists {
					return f, fmt.Errorf("reused order label %q", c.Label)
				}
			case "cancel", "execute":
				if c.ID != "" || c.Cloid != "" {
					return f, fmt.Errorf("ambiguous target for %s", c.Label)
				}
				c.ID = d.labels[key]
				// Missing or failed original placement: submit ID zero for a refusal.
				if c.ID == "" {
					c.ID = "0"
				}
			default:
				return f, fmt.Errorf("order label on %s", c.Op)
			}
		}
		r := Receipt{Call: c, Sent: p.Sent, Index: len(f.Receipts)}
		if err := v.apply(&r); err != nil {
			return f, err
		}
		if c.Op == "place" && c.Label != "" {
			d.labels[key] = r.OrderID
		}
		f.Receipts = append(f.Receipts, r)
	}
	n, err := v.midBlock(b)
	if err != nil {
		return f, err
	}
	if err = v.endBlock(&f, n+len(f.Receipts)); err != nil {
		return f, err
	}
	d.step++
	err = v.snapshot(&f)
	return f, err
}

func Run(s Scenario) (Result, error) { return Replay(s, "", 0, nil) }

// Replay replaces account's calls with decisions made on previous frames.
// Lag is additional observation delay in listed blocks.
func Replay(s Scenario, account string, lag int, strategy Strategy) (Result, error) {
	var out Result
	if lag < 0 || strategy != nil && (account == "" || account == "fees" || account == "insurance" || s.Accounts[account] == "") {
		return out, fmt.Errorf("invalid replay account or observation lag")
	}
	d, err := New(s)
	if err != nil {
		return out, err
	}
	for i, b := range s.Blocks {
		if strategy != nil {
			b.Calls = slices.DeleteFunc(slices.Clone(b.Calls), func(c Call) bool { return c.Account == account })
			if i > lag {
				raw, err := json.Marshal(&out.Blocks[i-1-lag])
				if err != nil {
					return out, err
				}
				var obs Frame
				if err = json.Unmarshal(raw, &obs); err != nil {
					return out, err
				}
				calls, err := strategy(account, obs)
				if err != nil {
					return out, err
				}
				for _, c := range calls {
					switch c.Op {
					case "place", "cancel", "close", "execute", "liquidate":
					default:
						return out, fmt.Errorf("invalid strategy operation %q", c.Op)
					}
					c.Account = account
					b.Calls = append(b.Calls, c)
				}
			}
		}
		f, err := d.Step(b)
		if err != nil {
			return out, fmt.Errorf("height %d: %w", b.Height, err)
		}
		out.Blocks = append(out.Blocks, f)
	}
	out.Pending = d.queue
	raw, err := json.Marshal(out)
	if err != nil {
		return out, err
	}
	out.Digest = fmt.Sprintf("%x", sha256.Sum256(raw))
	return out, nil
}

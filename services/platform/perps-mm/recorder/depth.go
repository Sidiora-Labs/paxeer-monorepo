package recorder

import (
	"errors"
	"fmt"
	"math/big"
	"strconv"

	c "github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/contract"
)

type Order struct {
	ID, Market, Owner, Limit, Trigger, Acceptable, Leverage, ClientID string
	Buy, ReduceOnly                                                   bool
	Type, TIF, Status                                                 uint8
	Deadline, Sequence                                                uint64
	Size, Filled, Remaining                                           string
}

const (
	waiting uint8 = iota
	resting
	filled
	cancelled
	expired
)

func num(s string) *big.Int {
	x, ok := new(big.Int).SetString(s, 10)
	if !ok || x.Sign() < 0 || x.BitLen() > 256 || x.String() != s {
		return nil
	}
	return x
}
func positive(s string) bool { x := num(s); return x != nil && x.Sign() > 0 }

func detail(id string, raw []byte) (Order, error) {
	value, err := c.Venue.DecodeResult(c.GetOrderDetailsArgs{}, raw)
	if err != nil {
		return Order{}, err
	}
	d := value.(c.GetOrderDetailsResult).Details
	o := Order{ID: d.OrderId.String(), Owner: Participant(d.User), Market: d.MarketId.String(), Buy: d.IsLong,
		Limit: d.LimitPrice.String(), Trigger: d.TriggerPrice.String(), Acceptable: d.AcceptablePrice.String(), Leverage: d.Leverage.String(),
		ClientID: fmt.Sprintf("%x", d.Cloid), ReduceOnly: d.ReduceOnly, Type: d.OrderType, TIF: d.TimeInForce,
		Status: d.Status, Deadline: d.Deadline, Sequence: d.Sequence, Size: d.SizeBase.String(), Filled: d.FilledBase.String(),
		Remaining: new(big.Int).Sub(d.SizeBase, d.FilledBase).String()}
	if o.ID != id || !o.valid() {
		return Order{}, fmt.Errorf("%w: order %s", ErrEvidence, id)
	}
	return o, nil
}

func (o Order) valid() bool {
	return positive(o.ID) && num(o.Market) != nil && o.Owner != "" && o.Sequence != 0 && o.Type <= 5 && o.TIF <= 3 && o.Status <= expired &&
		positive(o.Size) && num(o.Filled) != nil && num(o.Remaining) != nil && new(big.Int).Add(num(o.Filled), num(o.Remaining)).Cmp(num(o.Size)) == 0 &&
		(o.Status == filled) == (o.Remaining == "0") && (o.Status != resting || positive(o.Limit) && (o.Type == 1 || o.Type == 0 && (o.TIF == 0 || o.TIF == 3)))
}
func orderIDs(x any) []string {
	switch e := x.(type) {
	case c.OrderPlaced:
		return []string{e.OrderId.String()}
	case c.OrderOptions:
		return []string{e.OrderId.String()}
	case c.OrderCancelled:
		return []string{e.OrderId.String()}
	case c.OrderTriggered:
		return []string{e.OrderId.String()}
	case c.OrderExecuted:
		return []string{e.OrderId.String()}
	case c.OrderExpired:
		return []string{e.OrderId.String()}
	case c.Fill:
		return []string{e.MakerOrderId.String(), e.TakerOrderId.String()}
	}
	return nil
}

type Band struct {
	Market, Reference                                string
	BPS                                              int
	Bid, Ask, HouseBid, HouseAsk, OtherBid, OtherAsk string
}

func bands(orders map[string]Order, fair map[string]string, house string) ([]Band, []string, error) {
	markets := map[string][]Order{}
	for id := range fair {
		markets[id] = nil
	}
	for _, o := range orders {
		if o.Status == resting {
			markets[o.Market] = append(markets[o.Market], o)
		}
	}
	var out []Band
	var unknown []string
	for _, market := range keys(markets) {
		var bid, ask *big.Int
		for _, o := range markets[market] {
			p := num(o.Limit)
			if o.Buy && (bid == nil || bid.Cmp(p) < 0) {
				bid = p
			}
			if !o.Buy && (ask == nil || ask.Cmp(p) > 0) {
				ask = p
			}
		}
		if bid != nil && ask != nil && bid.Cmp(ask) >= 0 {
			return nil, nil, fmt.Errorf("%w: crossed book", ErrEvidence)
		}
		for _, ref := range []string{"fair", "mid"} {
			// Compare twice-price with twice-reference to keep half ticks exact.
			var twice *big.Int
			if ref == "mid" && bid != nil && ask != nil {
				twice = new(big.Int).Add(bid, ask)
			}
			if ref == "fair" && positive(fair[market]) {
				twice = new(big.Int).Lsh(num(fair[market]), 1)
			}
			if twice == nil {
				unknown = append(unknown, market+"/"+ref)
				continue
			}
			for _, bp := range []int{10, 25, 50, 100, 200} {
				var sums [6]big.Int
				for _, o := range markets[market] {
					p := num(o.Limit)
					delta := new(big.Int).Sub(new(big.Int).Lsh(p, 1), twice)
					if delta.Mul(delta.Abs(delta), big.NewInt(10000)).Cmp(new(big.Int).Mul(twice, big.NewInt(int64(bp)))) > 0 {
						continue
					}
					usd, err := c.MarkedUSD(num(o.Remaining), p)
					if err != nil {
						return nil, nil, err
					}
					side, group := 0, 2
					if !o.Buy {
						side = 1
					}
					if o.Owner != house {
						group = 4
					}
					sums[side].Add(&sums[side], usd)
					sums[group+side].Add(&sums[group+side], usd)
				}
				out = append(out, Band{market, ref, bp, sums[0].String(), sums[1].String(), sums[2].String(), sums[3].String(), sums[4].String(), sums[5].String()})
			}
		}
	}
	return out, unknown, nil
}

var ErrAmbiguous = errors.New("exact base unavailable or inconsistent")

// Each edge consumes the same base on both orders. Peel degree-one orders
// using cumulative detail deltas. A residual cycle needs keeper transitions.
func exact(events []any, b Capture, before, after map[string]Order) (map[int]*big.Int, error) {
	left := map[string]*big.Int{}
	for id, end := range after {
		left[id] = num(end.Filled)
		if o, ok := before[id]; ok {
			left[id].Sub(left[id], num(o.Filled))
		}
	}
	edges := map[int][]string{}
	degree := map[string]int{}
	result := map[int]*big.Int{}
	resolve := func(i int, base *big.Int) error {
		f := events[i].(c.Fill)
		if base == nil || base.Sign() <= 0 {
			return ErrAmbiguous
		}
		usd, err := c.MarkedUSD(base, f.Price)
		if err != nil || usd.Cmp(f.SizeUsd) != 0 {
			return ErrAmbiguous
		}
		for _, id := range edges[i] {
			if left[id] == nil || left[id].Sub(left[id], base).Sign() < 0 {
				return ErrAmbiguous
			}
			degree[id]--
		}
		result[i] = base
		delete(edges, i)
		return nil
	}
	for i, x := range events {
		if _, ok := x.(c.Fill); !ok {
			continue
		}
		ids := orderIDs(x)
		if ids[0] == ids[1] {
			return nil, ErrAmbiguous
		}
		edges[i] = ids
		for _, id := range ids {
			degree[id]++
		}
		if v, ok := b.Evidence.FillBase[strconv.FormatUint(uint64(b.Logs[i].LogIndex), 10)]; ok {
			if err := resolve(i, num(v)); err != nil {
				return nil, err
			}
		}
	}
	for len(edges) > 0 {
		prev := len(edges)
		for i, ids := range edges {
			for _, id := range ids {
				if degree[id] == 1 {
					if left[id] == nil {
						return nil, ErrAmbiguous
					}
					if err := resolve(i, new(big.Int).Set(left[id])); err != nil {
						return nil, err
					}
					break
				}
			}
		}
		if prev == len(edges) {
			return nil, ErrAmbiguous
		}
	}
	for _, v := range left {
		if v.Sign() != 0 {
			return nil, ErrAmbiguous
		}
	}
	return result, nil
}

// OpeningOrder validates a pinned getOrderDetails response for a checkpoint.
func OpeningOrder(id string, raw []byte) (Order, error) { return detail(id, raw) }

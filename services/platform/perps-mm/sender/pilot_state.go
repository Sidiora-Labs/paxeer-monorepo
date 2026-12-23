package sender

import (
	"context"
	"errors"
	"fmt"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/quote"
	"math/big"
	"reflect"
	"time"

	c "github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/contract"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/risk"
	"github.com/ethereum/go-ethereum"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/common/hexutil"
	"github.com/ethereum/go-ethereum/ethclient"
	"github.com/ethereum/go-ethereum/rpc"
)

type pilotHead struct {
	Number    hexutil.Uint64
	Timestamp hexutil.Uint64
	Hash      common.Hash
}

func headAt(ctx context.Context, rpc *ethclient.Client, tag string) (pilotHead, error) {
	h, err := retryRead(ctx, func() (pilotHead, error) {
		var value pilotHead
		err := rpc.Client().CallContext(ctx, &value, "eth_getBlockByNumber", tag, false)
		return value, err
	})
	if err == nil && (h.Hash == (common.Hash{}) || h.Number == 0 || h.Timestamp == 0) {
		err = errors.New("missing block")
	}
	return h, err
}

func readAt[T any](ctx context.Context, rpc *ethclient.Client, n *big.Int, arg any) (T, error) {
	var zero T
	codec, to := c.Venue, common.HexToAddress(c.Perps)
	if _, ok := arg.(c.FeedGetPriceArgs); ok {
		codec, to = c.PriceFeed, common.HexToAddress(c.Feed)
	}
	data, err := codec.EncodeCall(arg)
	if err != nil {
		return zero, err
	}
	raw, err := retryRead(ctx, func() ([]byte, error) { return rpc.CallContract(ctx, ethereum.CallMsg{To: &to, Data: data}, n) })
	if err != nil {
		return zero, fmt.Errorf("%T: %w", arg, err)
	}
	result, err := codec.DecodeResult(arg, raw)
	if err != nil {
		return zero, fmt.Errorf("%T: %w", arg, err)
	}
	return result.(T), nil
}

type batchRead struct {
	codec *c.Codec
	to    common.Address
	arg   any
	out   any
	idx   int
}

func batchCall(ctx context.Context, client *ethclient.Client, n *big.Int, reads []batchRead) ([]error, error) {
	if len(reads) == 0 {
		return nil, nil
	}
	pending := append([]batchRead(nil), reads...)
	until, _ := ctx.Value(retryUntil{}).(time.Time)
	if end, ok := ctx.Deadline(); ok && (until.IsZero() || end.Before(until)) {
		until = end
	}
	if !until.IsZero() {
		until = until.Add(-100 * time.Millisecond)
	}
	pause := 20 * time.Millisecond
	errsAll := make([]error, len(reads))
	waitBusy := func() error {
		if !until.IsZero() && !time.Now().Add(pause).Before(until) {
			fmt.Println("busy read skip")
			return errReadBusy
		}
		select {
		case <-ctx.Done():
			if errors.Is(ctx.Err(), context.DeadlineExceeded) {
				return errReadBusy
			}
			return ctx.Err()
		case <-time.After(pause):
		}
		if !until.IsZero() && !time.Now().Before(until) {
			fmt.Println("busy read skip")
			return errReadBusy
		}
		fmt.Printf("busy read retry_ms=%d\n", pause.Milliseconds())
		pause = min(2*pause, 160*time.Millisecond)
		return nil
	}
	for len(pending) > 0 {
		calls := make([]rpc.BatchElem, len(pending))
		for i, r := range pending {
			data, err := r.codec.EncodeCall(r.arg)
			if err != nil {
				return nil, err
			}
			calls[i] = rpc.BatchElem{Method: "eth_call", Args: []any{map[string]any{"to": r.to.Hex(), "data": hexutil.Encode(data)}, hexutil.EncodeBig(n)}, Result: new(hexutil.Bytes)}
		}
		batchErr := client.Client().BatchCallContext(ctx, calls)
		if batchErr != nil && !refusedRead(batchErr) {
			return nil, batchErr
		}
		if batchErr != nil {
			if err := waitBusy(); err != nil {
				return nil, err
			}
			continue
		}
		next := make([]batchRead, 0)
		for i, call := range calls {
			if call.Error != nil {
				if refusedRead(call.Error) {
					next = append(next, pending[i])
					continue
				}
				errsAll[pending[i].idx] = call.Error
				continue
			}
			raw, ok := call.Result.(*hexutil.Bytes)
			if !ok || raw == nil || len(*raw) == 0 {
				errsAll[pending[i].idx] = errors.New("missing batch result")
				continue
			}
			decoded, err := pending[i].codec.DecodeResult(pending[i].arg, *raw)
			if err != nil {
				errsAll[pending[i].idx] = err
				continue
			}
			src, dst := reflect.ValueOf(decoded), reflect.ValueOf(pending[i].out)
			if dst.Kind() != reflect.Pointer || !src.Type().AssignableTo(dst.Elem().Type()) {
				errsAll[pending[i].idx] = errors.New("invalid batch result")
				continue
			}
			dst.Elem().Set(src)
		}
		pending = next
		if len(next) == 0 {
			return errsAll, nil
		}
		if err := waitBusy(); err != nil {
			return nil, err
		}
	}
	return errsAll, nil
}

type bookState struct {
	validAtReadStart bool
	chainFresh       bool
	markFresh        bool
	Head             pilotHead
	Market           c.GetMarketConfigResultConfig
	Mark             *big.Int
	Feed             c.FeedGetPriceResultValue
	Account          c.GetAccountResultState
	Position         c.GetPositionDetailsResultDetails
	Orders           []c.GetOrderDetailsResultDetails
}

const pilotHeadBoundMS uint64 = 5000

type stalePriceAges struct {
	SourceAgeMS     int64
	SourceBoundMS   int64
	PinnedHeadAgeMS int64
	HeadBoundMS     int64
}

func (s bookState) freshnessAges(cfg PilotConfig, nowMS uint64) stalePriceAges {
	headMS := uint64(s.Head.Timestamp) * 1000
	return stalePriceAges{
		SourceAgeMS:     int64(nowMS) - int64(s.Feed.TimestampMs),
		SourceBoundMS:   int64(cfg.PriceSeconds) * 1000,
		PinnedHeadAgeMS: int64(nowMS) - int64(headMS),
		HeadBoundMS:     int64(pilotHeadBoundMS),
	}
}

func (s bookState) lookup(id Client) *c.GetOrderDetailsResultDetails {
	for i, o := range s.Orders {
		if o.Cloid == id {
			return &s.Orders[i]
		}
	}
	return nil
}

func (p *pilot) snapshot(ctx context.Context) (bookState, error) {
	frameStarted := time.Now()
	defer func() { p.addPhase(&p.stepFrame, frameStarted) }()
	var s bookState
	started := time.Now().UnixMilli()
	h, err := headAt(ctx, p.rpc, "latest")
	if err != nil {
		return s, err
	}
	s.Head = h
	// A new snapshot can discover a newer price, but its pin still ages.
	ctx = context.WithValue(ctx, retryUntil{}, time.Unix(int64(h.Timestamp)+5, 0))
	n := new(big.Int).SetUint64(uint64(h.Number))
	btc := new(big.Int)
	var a c.GetAccountResult
	var ids c.GetUserOrderIdsResult
	var cfg c.GetMarketConfigResult
	var mark c.GetMarkPriceDetailsResult
	var feed c.FeedGetPriceResult
	reads := []batchRead{
		{codec: c.Venue, to: common.HexToAddress(c.Perps), arg: c.GetAccountArgs{Account: p.owner}, out: &a, idx: 0},
		{codec: c.Venue, to: common.HexToAddress(c.Perps), arg: c.GetUserOrderIdsArgs{User: p.owner}, out: &ids, idx: 1},
		{codec: c.Venue, to: common.HexToAddress(c.Perps), arg: c.GetMarketConfigArgs{MarketId: btc}, out: &cfg, idx: 2},
		{codec: c.Venue, to: common.HexToAddress(c.Perps), arg: c.GetMarkPriceDetailsArgs{MarketId: btc}, out: &mark, idx: 3},
		{codec: c.PriceFeed, to: common.HexToAddress(c.Feed), arg: c.FeedGetPriceArgs{MarketId: btc}, out: &feed, idx: 4},
	}
	guessed := make(map[string]int)
	var guessedRows []*c.GetOrderDetailsResult
	if p.haveLast {
		for _, old := range p.last.Orders {
			v := new(c.GetOrderDetailsResult)
			idx := len(reads)
			reads = append(reads, batchRead{codec: c.Venue, to: common.HexToAddress(c.Perps), arg: c.GetOrderDetailsArgs{OrderId: old.OrderId}, out: v, idx: idx})
			guessed[old.OrderId.String()] = len(guessedRows)
			guessedRows = append(guessedRows, v)
		}
	}
	batchErrs, err := batchCall(ctx, p.rpc, n, reads)
	if err != nil {
		return s, err
	}
	for i, e := range batchErrs[:5] {
		if e != nil {
			return s, fmt.Errorf("batch read %d: %w", i, e)
		}
	}
	s.Account = a.State
	if s.Account.OpenOrderCount.Int64() != int64(len(ids.OrderIds)) {
		return s, errors.New("inconsistent order count")
	}
	// Account counts and all details are from the same pinned state.
	if !s.Account.PositionCount.IsUint64() || s.Account.PositionCount.Uint64() > 1 {
		return s, errors.New("unexpected positions")
	}
	rows := make([]c.GetOrderDetailsResult, len(ids.OrderIds))
	var missing []int
	for i, id := range ids.OrderIds {
		if old, ok := guessed[id.String()]; ok {
			idx := 5 + old
			if batchErrs[idx] != nil {
				return s, fmt.Errorf("order detail: %w", batchErrs[idx])
			}
			rows[i] = *guessedRows[old]
			continue
		}
		missing = append(missing, i)
	}
	var positionIDs c.GetUserPositionIdsResult
	var position c.GetPositionDetailsResult
	second := make([]batchRead, 0, len(missing)+1)
	for _, i := range missing {
		second = append(second, batchRead{codec: c.Venue, to: common.HexToAddress(c.Perps), arg: c.GetOrderDetailsArgs{OrderId: ids.OrderIds[i]}, out: &rows[i], idx: len(second)})
	}
	if s.Account.PositionCount.Sign() != 0 {
		second = append(second, batchRead{codec: c.Venue, to: common.HexToAddress(c.Perps), arg: c.GetUserPositionIdsArgs{User: p.owner}, out: &positionIDs, idx: len(second)})
	}
	if len(second) > 0 {
		secondErrs, err := batchCall(ctx, p.rpc, n, second)
		if err != nil {
			return s, err
		}
		for j, i := range missing {
			if secondErrs[j] != nil {
				return s, fmt.Errorf("order detail: %w", secondErrs[j])
			}
			_ = i
		}
		if s.Account.PositionCount.Sign() != 0 && secondErrs[len(second)-1] != nil {
			return s, fmt.Errorf("position ids: %w", secondErrs[len(second)-1])
		}
	}
	if s.Account.PositionCount.Sign() != 0 {
		if len(positionIDs.PositionIds) != 1 {
			return s, errors.New("unexpected positions")
		}
		positionErrs, err := batchCall(ctx, p.rpc, n, []batchRead{{codec: c.Venue, to: common.HexToAddress(c.Perps), arg: c.GetPositionDetailsArgs{PositionId: positionIDs.PositionIds[0]}, out: &position, idx: 0}})
		if err != nil {
			return s, err
		}
		if positionErrs[0] != nil {
			return s, fmt.Errorf("position detail: %w", positionErrs[0])
		}
	}
	for i, v := range rows {
		id := ids.OrderIds[i]
		o := v.Details
		if o.OrderId.Cmp(id) != 0 || o.User != p.owner || o.MarketId.Sign() != 0 || o.OrderType != 0 || o.TimeInForce != 3 || o.Deadline == 0 || o.SizeBase.Cmp(o.FilledBase) <= 0 || s.lookup(o.Cloid) != nil || !p.state.Owned[Client(o.Cloid).String()] {
			return s, fmt.Errorf("unrecognized resting order %s", id)
		}
		s.Orders = append(s.Orders, o)
	}
	if s.Account.PositionCount.Sign() != 0 {
		s.Position = position.Details
		if s.Position.User != p.owner || s.Position.MarketId.Sign() != 0 {
			return s, errors.New("unexpected position")
		}
	}
	m := cfg.Config
	s.Market = m
	if m.Symbol != "BTC" || m.SzDecimals != 5 || m.PxDecimals != 1 {
		return s, fmt.Errorf("unexpected BTC grid %s %d %d", m.Symbol, m.SzDecimals, m.PxDecimals)
	}
	s.Mark, s.Feed = mark.MarkPrice, feed.Value
	s.chainFresh = s.Feed.Fresh
	s.markFresh = mark.Fresh
	s.validAtReadStart = quote.PilotIndex(0, uint64(h.Number), uint64(h.Timestamp)*1000, uint64(started), p.cfg.PriceSeconds*1000, m, s.Feed, mark) == nil
	s.Feed.Fresh = quote.PilotIndex(0, uint64(h.Number), uint64(h.Timestamp)*1000, uint64(time.Now().UnixMilli()), p.cfg.PriceSeconds*1000, m, s.Feed, mark) == nil
	check, err := headAt(ctx, p.rpc, hexutil.EncodeBig(n))
	if err != nil {
		return s, err
	}
	if check.Hash != h.Hash {
		return s, errors.New("head changed under snapshot")
	}
	p.priceUntil = time.UnixMilli(int64(s.Feed.TimestampMs + p.cfg.PriceSeconds*1000))
	p.state.Resting = s.Orders
	p.last = s
	p.haveLast = true
	p.haveStale = false
	return s, nil
}

func (s bookState) fresh(cfg PilotConfig) bool {
	return s.freshAt(cfg, uint64(time.Now().UnixMilli()))
}

func (s bookState) freshAt(cfg PilotConfig, nowMS uint64) bool {
	return s.Feed.Fresh && s.Mark.Sign() > 0 && s.Feed.IndexPrice.Sign() > 0 && s.Feed.Sources > 0 && s.Feed.TimestampMs <= nowMS && nowMS-s.Feed.TimestampMs <= cfg.PriceSeconds*1000 && uint64(s.Head.Timestamp)*1000+pilotHeadBoundMS >= nowMS
}

func dollars(n int64) *big.Int { return new(big.Int).Mul(big.NewInt(n), big.NewInt(c.Scale)) }

// A dedicated account has one BTC position, no other collateral and no external
// cash flows. The short pilot session never rolls its loss anchors forward.
func (p *pilot) portfolio(s bookState, extras ...*Request) (risk.Portfolio, error) {
	now := time.Now().UnixMilli()
	collateral, err := c.USDFromCollateral(s.Account.Collateral)
	if err != nil {
		return risk.Portfolio{}, err
	}
	economic := new(big.Int).Sub(s.Account.EquityUsd, p.state.GasUSD)
	cap := risk.Units(p.cfg.CapitalUSD)
	a := risk.Account{Collateral: risk.Raw(collateral), Economic: risk.Raw(economic), Allocation: cap, DayOpen: cap, DayMinimum: cap, Original: cap, UTC: risk.Raw(p.state.Open), Trailing: risk.Raw(p.state.Open), Peak: risk.Raw(p.state.Peak), Inception: risk.Raw(p.state.Open), Valued: true}
	m := pilotMarket(0, s.Feed.IndexPrice, s.Mark)
	if s.Position.SizeBase != nil {
		q := new(big.Int).Set(s.Position.SizeBase)
		if !s.Position.IsLong {
			q.Neg(q)
		}
		m.Position = risk.Raw(q)
		a.Unrealized = risk.Raw(s.Position.UnrealizedPnlUsd)
		a.Funding = risk.Raw(new(big.Int).Neg(s.Position.FundingOwedUsd))
		if a.Unrealized.Raw().Sign() > 0 {
			a.PositiveGains = a.Unrealized
		}
		if a.Funding.Raw().Sign() > 0 {
			a.PositiveCarry = a.Funding
		}
	}
	f := risk.Frame{Complete: true, Account: a, Markets: []risk.Market{m}, Hash: s.Head.Hash.Hex(), Height: int64(s.Head.Number), Epoch: fmt.Sprint(p.state.Epoch), NowMS: now, ExpiresMS: now + 1000}
	for _, o := range s.Orders {
		f.Orders = append(f.Orders, risk.Order{ConfirmedID: o.OrderId.String(), Buy: o.IsLong, Base: risk.Raw(new(big.Int).Sub(o.SizeBase, o.FilledBase)), Limit: risk.Raw(o.LimitPrice), Leverage: risk.Raw(o.Leverage)})
	}
	for _, extra := range extras {
		b, _ := amount(extra.Base)
		l, _ := amount(extra.Limit)
		f.Orders = append(f.Orders, risk.Order{Buy: extra.Buy, Base: risk.Raw(b), Limit: risk.Raw(l), Leverage: risk.Units(1)})
	}
	return risk.Reduce(risk.Defaults(), f)
}

// A fan-out reads one immutable height. Each job owns its result slot.
func query[T any](ctx context.Context, rpc *ethclient.Client, n *big.Int, arg any, dst *T) func() error {
	return func() error {
		v, err := readAt[T](ctx, rpc, n, arg)
		*dst = v
		return err
	}
}

func pilotMarket(id int, fair, mark *big.Int) risk.Market {
	m := risk.Market{ID: id, Wire: c.Seed()[id], F: risk.Raw(fair), Mark: risk.Raw(mark), Leverage: risk.Units(1), MinUSD: risk.Units(10), MaxUSD: risk.Units(300000000), Tiers: []risk.MarginTier{{MaintenanceBP: 5, MaxLeverage: 1}}}
	m.Session.Symbol = m.Wire.Symbol
	return m
}

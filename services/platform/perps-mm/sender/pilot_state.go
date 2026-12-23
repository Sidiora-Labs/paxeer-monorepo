package sender

import (
	"context"
	"errors"
	"fmt"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/quote"
	"golang.org/x/sync/errgroup"
	"math/big"
	"time"

	c "github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/contract"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/risk"
	"github.com/ethereum/go-ethereum"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/common/hexutil"
	"github.com/ethereum/go-ethereum/ethclient"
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
	var position c.GetPositionDetailsResult
	var cfg c.GetMarketConfigResult
	var mark c.GetMarkPriceDetailsResult
	var feed c.FeedGetPriceResult
	var group errgroup.Group
	group.SetLimit(p.cfg.MaxOpen)
	group.Go(query(ctx, p.rpc, n, c.GetAccountArgs{Account: p.owner}, &a))
	group.Go(query(ctx, p.rpc, n, c.GetUserOrderIdsArgs{User: p.owner}, &ids))
	group.Go(query(ctx, p.rpc, n, c.GetMarketConfigArgs{MarketId: btc}, &cfg))
	if err := group.Wait(); err != nil {
		return s, err
	}
	s.Account = a.State
	if s.Account.OpenOrderCount.Int64() != int64(len(ids.OrderIds)) {
		return s, errors.New("inconsistent order count")
	}
	// Account counts and all details are from the same pinned state.
	if !s.Account.PositionCount.IsUint64() || s.Account.PositionCount.Uint64() > 1 {
		return s, errors.New("unexpected positions")
	}
	if s.Account.PositionCount.Sign() != 0 {
		group.Go(func() error {
			pos, err := readAt[c.GetUserPositionIdsResult](ctx, p.rpc, n, c.GetUserPositionIdsArgs{User: p.owner})
			if err != nil {
				return err
			}
			if len(pos.PositionIds) != 1 {
				return errors.New("unexpected positions")
			}
			return query(ctx, p.rpc, n, c.GetPositionDetailsArgs{PositionId: pos.PositionIds[0]}, &position)()
		})
	}
	group.Go(query(ctx, p.rpc, n, c.GetMarkPriceDetailsArgs{MarketId: btc}, &mark))
	group.Go(query(ctx, p.rpc, n, c.FeedGetPriceArgs{MarketId: btc}, &feed))
	rows := make([]c.GetOrderDetailsResult, len(ids.OrderIds))
	for i, id := range ids.OrderIds {
		group.Go(query(ctx, p.rpc, n, c.GetOrderDetailsArgs{OrderId: id}, &rows[i]))
	}
	if err := group.Wait(); err != nil {
		return s, err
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

package main

import (
	"context"
	"errors"
	"fmt"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/observer/read"
	"math/big"
	"sync"
	"time"

	c "github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/contract"
	r "github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/recorder"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/runner/dry"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/common/hexutil"
)

func parallel(ctx context.Context, n int, fn func(context.Context, int) error) error {
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	jobs := make(chan int, n)
	for i := range n {
		jobs <- i
	}
	close(jobs)
	var wg sync.WaitGroup
	var once sync.Once
	var first error
	for range min(3, n) {
		wg.Go(func() {
			for i := range jobs {
				if err := fn(ctx, i); err != nil {
					once.Do(func() { first = err; cancel() })
					return
				}
			}
		})
	}
	wg.Wait()
	return first
}

type observer struct {
	*read.Client
	house common.Address
	start time.Time
	dir   string
}

func (o *observer) latest(ctx context.Context) (r.Head, error) {
	var b struct {
		Number, Timestamp hexutil.Uint64
		Hash, ParentHash  common.Hash
	}
	err := o.CallContext(ctx, &b, "eth_getBlockByNumber", "latest", false)
	if err != nil {
		return r.Head{}, err
	}
	if b.Number == 0 || b.Timestamp == 0 || b.Hash == (common.Hash{}) {
		return r.Head{}, r.ErrEvidence
	}
	return r.Head{Height: uint64(b.Number), Unix: uint64(b.Timestamp), Hash: b.Hash.Hex(), Parent: b.ParentHash.Hex()}, nil
}
func (o *observer) check(ctx context.Context, h r.Head) error {
	now, err := (r.Node{Client: o.Client}).Header(ctx, h.Height)
	if err != nil {
		return err
	}
	if now != h {
		return r.ErrFork
	}
	return nil
}
func (o *observer) snapshot(ctx context.Context, h r.Head, n int) (dry.View, error) {
	v := dry.View{Head: h, Markets: make([]dry.Market, n)}
	ids := make([]*big.Int, n)
	for i := range ids {
		ids[i] = big.NewInt(int64(i))
	}
	var orders, positions []*big.Int
	err := parallel(ctx, 4+2*n, func(ctx context.Context, j int) error {
		var arg any
		switch j {
		case 0:
			arg = c.FeedGetPricesArgs{MarketIds: ids}
		case 1:
			arg = c.GetUserOrderIdsArgs{User: o.house}
		case 2:
			arg = c.GetUserPositionIdsArgs{User: o.house}
		case 3:
			arg = c.GetAccountArgs{Account: o.house}
		default:
			if j%2 == 0 {
				arg = c.GetMarketConfigArgs{MarketId: ids[(j-4)/2]}
			} else {
				arg = c.GetMarkPriceDetailsArgs{MarketId: ids[(j-4)/2]}
			}
		}
		x, _, err := o.View(ctx, h.Height, arg)
		if err != nil {
			return err
		}
		switch a := x.(type) {
		case c.FeedGetPricesResult:
			if len(a.Value) != n {
				return r.ErrEvidence
			}
			for i, f := range a.Value {
				v.Markets[i].Feed = f
			}
		case c.GetUserOrderIdsResult:
			orders = a.OrderIds
		case c.GetUserPositionIdsResult:
			positions = a.PositionIds
		case c.GetAccountResult:
			v.Account = a.State
		case c.GetMarketConfigResult:
			i := (j - 4) / 2
			if a.Config.MarketId.Cmp(ids[i]) != 0 {
				return r.ErrEvidence
			}
			v.Markets[i].Config = a.Config
		case c.GetMarkPriceDetailsResult:
			v.Markets[(j-4)/2].Venue = a
		default:
			return r.ErrEvidence
		}
		return nil
	})
	if err != nil {
		return v, err
	}
	if v.Account.OpenOrderCount.Cmp(big.NewInt(int64(len(orders)))) != 0 || v.Account.PositionCount.Cmp(big.NewInt(int64(len(positions)))) != 0 {
		return v, errors.New("account count mismatch")
	}
	for _, list := range [][]*big.Int{orders, positions} {
		seen := map[string]bool{}
		for _, id := range list {
			if seen[id.String()] {
				return v, r.ErrEvidence
			}
			seen[id.String()] = true
		}
	}
	v.Orders = make([]c.GetOrderDetailsResultDetails, len(orders))
	v.Positions = make([]c.GetPositionDetailsResultDetails, len(positions))
	err = parallel(ctx, len(orders)+len(positions), func(ctx context.Context, i int) error {
		if i < len(orders) {
			id := orders[i]
			x, _, err := o.View(ctx, h.Height, c.GetOrderDetailsArgs{OrderId: id})
			if err != nil {
				return err
			}
			a := x.(c.GetOrderDetailsResult).Details
			if a.User != o.house || a.OrderId.Cmp(id) != 0 || a.Status > 1 || a.SizeBase.Cmp(a.FilledBase) <= 0 {
				return fmt.Errorf("invalid order %s", id)
			}
			v.Orders[i] = a
		} else {
			i -= len(orders)
			id := positions[i]
			x, _, err := o.View(ctx, h.Height, c.GetPositionDetailsArgs{PositionId: id})
			if err != nil {
				return err
			}
			a := x.(c.GetPositionDetailsResult).Details
			if a.User != o.house || a.PositionId.Cmp(id) != 0 {
				return r.ErrEvidence
			}
			v.Positions[i] = a
		}
		return nil
	})
	if err != nil {
		return v, err
	}
	return v, o.check(ctx, h)
}

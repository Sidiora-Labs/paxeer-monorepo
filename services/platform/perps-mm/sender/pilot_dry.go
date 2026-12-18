package sender

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math/big"
	"os"
	"path/filepath"
	"time"

	c "github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/contract"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/observer/read"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/quote"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/risk"
	"github.com/ethereum/go-ethereum/common/hexutil"
	"golang.org/x/sync/errgroup"
)

type dryMarket struct {
	Config c.GetMarketConfigResultConfig
	Feed   c.FeedGetPriceResultValue
	Mark   c.GetMarkPriceDetailsResult
}
type dryLevel struct {
	Symbol, Side           string
	Level                  int
	Fair, Limit, Base, USD string
	Refusal                string
}
type dryReport struct {
	Head            pilotHead
	AtMS            int64
	Capital         int64
	Markets         []dryMarket
	Levels          []dryLevel
	Reads           uint64
	Problem         string
	Places, Cancels int
}

func sample(ctx context.Context, r *read.Client, n, maxOpen int) (dryReport, error) {
	var d dryReport
	if err := r.CallContext(ctx, &d.Head, "eth_getBlockByNumber", "latest", false); err != nil {
		return d, err
	}
	if d.Head.Number == 0 || d.Head.Timestamp == 0 || d.Head.Hash == [32]byte{} {
		return d, ErrInvalid
	}
	h := uint64(d.Head.Number)
	d.Markets = make([]dryMarket, n)
	ids := make([]*big.Int, n)
	var g errgroup.Group
	g.SetLimit(maxOpen)
	for i := range n {
		ids[i] = big.NewInt(int64(i))
		g.Go(func() error {
			v, _, err := r.View(ctx, h, c.GetMarketConfigArgs{MarketId: ids[i]})
			if err == nil {
				d.Markets[i].Config = v.(c.GetMarketConfigResult).Config
			}
			return err
		})
		g.Go(func() error {
			v, _, err := r.View(ctx, h, c.GetMarkPriceDetailsArgs{MarketId: ids[i]})
			if err == nil {
				d.Markets[i].Mark = v.(c.GetMarkPriceDetailsResult)
			}
			return err
		})
	}
	g.Go(func() error {
		v, _, err := r.View(ctx, h, c.FeedGetPricesArgs{MarketIds: ids})
		if err != nil {
			return err
		}
		feeds := v.(c.FeedGetPricesResult).Value
		if len(feeds) != n {
			return ErrInvalid
		}
		for i, f := range feeds {
			d.Markets[i].Feed = c.FeedGetPriceResultValue(f)
		}
		return nil
	})
	if err := g.Wait(); err != nil {
		return d, err
	}
	var check pilotHead
	if err := r.CallContext(ctx, &check, "eth_getBlockByNumber", hexutil.EncodeUint64(h), false); err != nil {
		return d, err
	}
	if check != d.Head {
		return d, errors.New("changed head")
	}
	return d, nil
}

// A hypothetical deposit does not borrow any incumbent orders or balances.
func (d *dryReport) decide(cfg PilotConfig) {
	cap := risk.Units(cfg.CapitalUSD)
	f := risk.Frame{Complete: true, Epoch: "dry", Hash: d.Head.Hash.Hex(), Height: int64(d.Head.Number), NowMS: d.AtMS, ExpiresMS: d.AtMS + 1000, Account: risk.Account{Valued: true, Collateral: cap, Allocation: cap, DayMinimum: cap, DayOpen: cap, Original: cap, UTC: cap, Inception: cap, Trailing: cap, Peak: cap, Economic: cap, Available: cap}}
	for id, m := range d.Markets {
		fair, mark := m.Feed.IndexPrice, m.Mark.MarkPrice
		gate := quote.PilotIndex(id, uint64(d.Head.Number), uint64(d.Head.Timestamp)*1000, uint64(d.AtMS), cfg.PriceSeconds*1000, m.Config, m.Feed, m.Mark)
		if gate == nil {
			f.Markets = append(f.Markets, pilotMarket(id, fair, mark))
		}
		for l := 1; l <= cfg.Levels; l++ {
			for _, buy := range []bool{true, false} {
				row := dryLevel{Symbol: m.Config.Symbol, Level: l, Side: "ask", Fair: fair.String()}
				if buy {
					row.Side = "bid"
				}
				price, base, err := cfg.level(id, buy, cfg.FirstBP+(l-1)*cfg.StepBP, fair, mark)
				if err == nil {
					usd, e := c.RequestUSD(base, price)
					if e != nil || usd.Cmp(dollars(10)) < 0 {
						err = ErrInvalid
					} else {
						row.Limit, row.Base, row.USD = price.String(), base.String(), usd.String()
					}
				}
				if gate != nil {
					err = gate
				}
				if err == nil {
					candidate := f
					candidate.Orders = append(f.Orders, risk.Order{Market: id, Buy: buy, Base: risk.Raw(base), Limit: risk.Raw(price), Leverage: risk.Units(1)})
					var p risk.Portfolio
					p, err = risk.Reduce(risk.Defaults(), candidate)
					if err == nil {
						err = risk.PilotAdmission(p, cap, risk.Units(cfg.MaxPositionUSD))
					}
					if err == nil {
						f = candidate
					}
				}
				if err != nil {
					row.Refusal = err.Error()
				}
				d.Levels = append(d.Levels, row)
			}
		}
	}
}

func RunDry(ctx context.Context, cfg PilotConfig, n int) error {
	if cfg.MaxOpen < 1 || cfg.MaxOpen > 3 || n < 1 || n > 3 || cfg.CapitalUSD <= 0 || cfg.KeyFile != "" {
		return ErrInvalid
	}
	r := read.New(cfg.RPC)
	var chain hexutil.Uint64
	if err := r.CallContext(ctx, &chain, "eth_chainId"); err != nil {
		return err
	}
	if chain != 125 {
		return ErrInvalid
	}
	file, err := os.OpenFile(filepath.Join(cfg.Directory, "dry.jsonl"), os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0600)
	if err != nil {
		return err
	}
	defer file.Close()
	var resting int
	var renew int64
	for ctx.Err() == nil {
		d, err := sample(ctx, r, n, cfg.MaxOpen)
		if ctx.Err() != nil {
			break
		}
		d.Reads = r.Calls.Load()
		d.AtMS = time.Now().UnixMilli()
		d.Capital = cfg.CapitalUSD
		if err != nil {
			d.Problem = err.Error()
		} else {
			d.decide(cfg)
		}
		approved := 0
		for _, row := range d.Levels {
			if row.Refusal == "" {
				approved++
			}
		}
		if approved != resting || d.AtMS >= renew {
			d.Places, d.Cancels = approved, resting
			resting = approved
			renew = d.AtMS + int64(cfg.QuoteSeconds-cfg.renewLead())*1000
		}
		if err := json.NewEncoder(file).Encode(d); err != nil {
			return err
		}
		if err := file.Sync(); err != nil {
			return err
		}
		fmt.Printf("dry height=%d approved=%d refused=%d places=%d cancels=%d reads=%d error=%q\n", d.Head.Number, approved, len(d.Levels)-approved, d.Places, d.Cancels, d.Reads, d.Problem)
		if err != nil {
			read.Wait(ctx, time.Second)
		}
	}
	return nil
}

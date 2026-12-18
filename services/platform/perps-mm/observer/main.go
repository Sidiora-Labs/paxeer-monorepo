package main

import (
	"context"
	"errors"
	"fmt"
	c "github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/contract"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/observer/read"
	r "github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/recorder"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/runner/dry"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/common/hexutil"
	"net/url"
	"os"
	"os/signal"
	"path/filepath"
	"strconv"
	"sync"
	"sync/atomic"
	"syscall"
	"time"
)

func setting(k, d string) string {
	if v := os.Getenv(k); v != "" {
		return v
	}
	return d
}
func main() {
	ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer cancel()
	if err := run(ctx); err != nil && ctx.Err() == nil {
		fmt.Println("stopped", err)
		os.Exit(1)
	}
}
func run(ctx context.Context) error {
	endpoint := setting("MM_RPC", "https://api9.mainnet-beta.paxeer.network")
	u, err := url.Parse(endpoint)
	if err != nil || u.Scheme != "https" || u.Host == "" || u.User != nil || u.RawQuery != "" || u.Fragment != "" {
		return errors.New("invalid MM_RPC")
	}
	house := setting("MM_HOUSE", "0x42d59d050510fb089a3e91b9fe47f369694113b3")
	if !common.IsHexAddress(house) || common.HexToAddress(house) == (common.Address{}) {
		return errors.New("invalid MM_HOUSE")
	}
	o := observer{Client: read.New(endpoint), house: common.HexToAddress(house), dir: setting("MM_DATA", "data"), start: time.Now()}
	if err = os.MkdirAll(o.dir, 0700); err != nil {
		return err
	}
	j, err := r.Open(filepath.Join(o.dir, "dry.mmj"))
	if err != nil {
		return err
	}
	defer j.Close()
	start, err := strconv.ParseUint(setting("MM_EVENT_FROM", "0"), 10, 64)
	if err != nil {
		return errors.New("invalid MM_EVENT_FROM")
	}
	var height atomic.Uint64
	ctx, cancel := context.WithCancel(ctx)
	var wg sync.WaitGroup
	defer func() { cancel(); wg.Wait() }()
	go func() {
		tick := time.NewTicker(time.Minute)
		defer tick.Stop()
		var prev uint64
		for {
			select {
			case <-ctx.Done():
				return
			case <-tick.C:
				count := o.Calls.Load()
				fmt.Printf("health dry height=%d reads_min=%d retries_total=%d elapsed_ms=%d\n", height.Load(), count-prev, o.Retries.Load(), time.Since(o.start).Milliseconds())
				prev = count
			}
		}
	}()
	var chain hexutil.Uint64
	if err = o.CallContext(ctx, &chain, "eth_chainId"); err != nil {
		return err
	}
	if chain != c.ChainID {
		return errors.New("wrong chain")
	}
	if start == 0 {
		first, err := o.latest(ctx)
		if err != nil {
			return err
		}
		start = first.Height
	}
	wg.Go(func() {
		for ctx.Err() == nil {
			if failure := o.events(ctx, start); failure != nil && ctx.Err() == nil {
				fmt.Println("events interrupted", failure)
				if read.Wait(ctx, 15*time.Second) != nil {
					return
				}
			}
		}
	})
	var s dry.Runner
	for {
		n := 18
		if height.Load() == 0 {
			n = 1
		}
		h, err := o.latest(ctx)
		if err == nil {
			var v dry.View
			v, err = o.snapshot(ctx, h, n)
			if err == nil {
				records := s.Decide(v, o.clock())
				if _, err = j.Append(r.Batch{Records: records}); err != nil {
					return err
				}
				if height.Load() == 0 {
					wg.Go(func() {
						for ctx.Err() == nil {
							if failure := o.follow(ctx, v); failure != nil && ctx.Err() == nil {
								fmt.Println("audit paused", failure)
								if read.Wait(ctx, 15*time.Second) != nil {
									return
								}
							}
						}
					})
				}
				height.Store(h.Height)
				fmt.Printf("report dry height=%d markets=%d orders=%d positions=%d BTC_index18=%s age_ms=%s risk=%q candidates=%d reads=%d elapsed_ms=%d\n", h.Height, n, len(v.Orders), len(v.Positions), v.Markets[0].Feed.IndexPrice, records[2].Intent.Features["age_ms"], records[2].Intent.Stop, len(records)-2-n, o.Calls.Load(), time.Since(o.start).Milliseconds())
			}
		}
		if err != nil {
			if ctx.Err() != nil {
				return ctx.Err()
			}
			fmt.Println("read interrupted", err)
			if read.Wait(ctx, 5*time.Second) != nil {
				return ctx.Err()
			}
		}
	}
}
func (o *observer) clock() r.Clock {
	return r.Clock{UTC: time.Now().UnixNano(), Elapsed: time.Since(o.start).Nanoseconds(), Session: o.start.UTC().Format(time.RFC3339Nano)}
}

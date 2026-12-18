package sender

import (
	"context"
	"fmt"
	"math/big"
	"strings"
	"time"

	c "github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/contract"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/observer/read"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/common/hexutil"
)

func watchAmount(x *big.Int) string {
	s := new(big.Rat).SetFrac(x, dollars(1)).FloatString(18)
	return strings.TrimSuffix(strings.TrimRight(s, "0"), ".")
}

// The public observer allowlist and rate limiter also apply to watch.
func RunWatch(ctx context.Context, cfg PilotConfig) error {
	if !common.IsHexAddress(cfg.Account) || common.HexToAddress(cfg.Account) == (common.Address{}) || cfg.KeyFile != "" {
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
	ticker := time.NewTicker(time.Minute)
	defer ticker.Stop()
	for {
		step, cancel := context.WithTimeout(ctx, 50*time.Second)
		line, err := watchFrame(step, r, cfg)
		cancel()
		if ctx.Err() != nil {
			return nil
		}
		if err != nil {
			fmt.Printf("watch unavailable error=%q\n", err)
		} else {
			fmt.Println(line)
		}
		select {
		case <-ctx.Done():
			return nil
		case <-ticker.C:
		}
	}
}

func watchFrame(ctx context.Context, r *read.Client, cfg PilotConfig) (string, error) {
	var h, check pilotHead
	if err := r.CallContext(ctx, &h, "eth_getBlockByNumber", "latest", false); err != nil {
		return "", err
	}
	if h.Number == 0 || h.Timestamp == 0 || h.Hash == (common.Hash{}) {
		return "", ErrInvalid
	}
	n := uint64(h.Number)
	owner := common.HexToAddress(cfg.Account)
	raw, _, err := r.View(ctx, n, c.GetAccountArgs{Account: owner})
	if err != nil {
		return "", err
	}
	a := raw.(c.GetAccountResult).State
	raw, _, err = r.View(ctx, n, c.GetUserPositionIdsArgs{User: owner})
	if err != nil {
		return "", err
	}
	positions := raw.(c.GetUserPositionIdsResult).PositionIds
	if len(positions) > 1 || a.PositionCount.Int64() != int64(len(positions)) {
		return "", ErrInvalid
	}
	pos := new(big.Int)
	for _, id := range positions {
		v, _, err := r.View(ctx, n, c.GetPositionDetailsArgs{PositionId: id})
		if err != nil {
			return "", err
		}
		p := v.(c.GetPositionDetailsResult).Details
		if p.User != owner || p.MarketId.Sign() != 0 {
			return "", ErrInvalid
		}
		pos.Set(p.SizeBase)
		if !p.IsLong {
			pos.Neg(pos)
		}
	}
	raw, _, err = r.View(ctx, n, c.GetUserOrderIdsArgs{User: owner})
	if err != nil {
		return "", err
	}
	ids := raw.(c.GetUserOrderIdsResult).OrderIds
	if a.OpenOrderCount.Int64() != int64(len(ids)) {
		return "", ErrInvalid
	}
	var orders []string
	var newest uint64
	for _, id := range ids {
		v, _, err := r.View(ctx, n, c.GetOrderDetailsArgs{OrderId: id})
		if err != nil {
			return "", err
		}
		o := v.(c.GetOrderDetailsResult).Details
		if o.User != owner || o.OrderId.Cmp(id) != 0 || o.MarketId.Sign() != 0 || o.TimeInForce != 3 || o.Deadline < cfg.QuoteSeconds {
			return "", ErrInvalid
		}
		side := "ask"
		if o.IsLong {
			side = "bid"
		}
		orders = append(orders, fmt.Sprintf("%s@%s/%s", side, watchAmount(o.LimitPrice), watchAmount(new(big.Int).Sub(o.SizeBase, o.FilledBase))))
		newest = max(newest, o.Deadline-cfg.QuoteSeconds)
	}
	if err := r.CallContext(ctx, &check, "eth_getBlockByNumber", hexutil.EncodeUint64(n), false); err != nil {
		return "", err
	}
	if check != h || newest > uint64(h.Timestamp) {
		return "", ErrInvalid
	}
	age := "none"
	if newest > 0 {
		age = fmt.Sprint(uint64(h.Timestamp) - newest)
	}
	collateral, err := c.USDFromCollateral(a.Collateral)
	if err != nil {
		return "", err
	}
	delta := new(big.Int).Sub(a.EquityUsd, dollars(cfg.CapitalUSD))
	return fmt.Sprintf("watch height=%d account=%s orders=%d [%s] position_BTC=%s collateral=%s equity=%s open=%d change=%s newest_quote_age_s=%s", n, owner, len(ids), strings.Join(orders, " "), watchAmount(pos), watchAmount(collateral), watchAmount(a.EquityUsd), cfg.CapitalUSD, watchAmount(delta), age), nil
}

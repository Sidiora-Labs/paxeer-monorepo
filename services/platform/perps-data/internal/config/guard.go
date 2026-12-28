package config

import (
	"errors"
	"math/big"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

type GuardConfig struct {
	HistoryRPCURLs    []string `json:"-"`
	HistoryStaleLimit time.Duration
	MoveBPS           uint64
	MarketBPS         map[uint64]uint64
	Window            time.Duration
	MaxLoss           *big.Int
	StateDir          string               `json:"-"`
	Clear             map[uint64]time.Time `json:"-"`
	ClearLoss         time.Time            `json:"-"`
}

func (g GuardConfig) Enabled() bool {
	return g.MoveBPS != 0 || len(g.MarketBPS) > 0 || g.MaxLoss != nil || g.StateDir != ""
}

func (g GuardConfig) Threshold(id uint64) uint64 {
	if bps, ok := g.MarketBPS[id]; ok {
		return bps
	}
	return g.MoveBPS
}

func (g *GuardConfig) load() error {
	if raw, ok := os.LookupEnv(quoterPrefix + "HISTORY_RPC_URLS"); ok {
		g.HistoryRPCURLs = splitList(raw)
		if len(g.HistoryRPCURLs) != len(strings.Split(raw, ",")) {
			return errors.New("invalid PERPS_QUOTER_HISTORY_RPC_URLS")
		}
	}
	if raw, ok := os.LookupEnv(quoterPrefix + "HISTORY_STALE_LIMIT"); ok {
		d, err := time.ParseDuration(raw)
		if err != nil || d <= 0 {
			return errors.New("invalid PERPS_QUOTER_HISTORY_STALE_LIMIT")
		}
		g.HistoryStaleLimit = d
	}
	g.StateDir = os.Getenv(quoterPrefix + "GUARD_STATE_DIR")
	var err error
	if raw, ok := os.LookupEnv(quoterPrefix + "GUARD_MOVE_BPS"); ok {
		if g.MoveBPS, err = strconv.ParseUint(raw, 10, 64); err != nil {
			return errors.New("invalid PERPS_QUOTER_GUARD_MOVE_BPS")
		}
	}
	if raw, ok := os.LookupEnv(quoterPrefix + "GUARD_WINDOW"); ok {
		if g.Window, err = time.ParseDuration(raw); err != nil {
			return errors.New("invalid PERPS_QUOTER_GUARD_WINDOW")
		}
	}
	if raw, ok := os.LookupEnv(quoterPrefix + "MAX_LOSS_24H_USD"); ok && raw != "0" {
		if g.MaxLoss, err = ParseUSD(raw); err != nil {
			return errors.New("invalid PERPS_QUOTER_MAX_LOSS_24H_USD")
		}
	}
	if raw := os.Getenv(quoterPrefix + "GUARD_CLEAR_LOSS"); raw != "" {
		if g.ClearLoss, err = time.Parse(time.RFC3339Nano, raw); err != nil {
			return errors.New("invalid PERPS_QUOTER_GUARD_CLEAR_LOSS")
		}
	}
	g.MarketBPS = map[uint64]uint64{}
	g.Clear = map[uint64]time.Time{}
	for _, name := range []string{"GUARD_MARKET_BPS", "GUARD_CLEAR"} {
		raw := os.Getenv(quoterPrefix + name)
		if raw == "" {
			continue
		}
		for _, part := range strings.Split(raw, ",") {
			key, val, ok := strings.Cut(strings.TrimSpace(part), "=")
			id, err := strconv.ParseUint(key, 10, 64)
			if !ok || err != nil {
				return errors.New("expected unsigned market id and value in " + quoterPrefix + name)
			}
			if name == "GUARD_MARKET_BPS" {
				_, dup := g.MarketBPS[id]
				n, err := strconv.ParseUint(val, 10, 64)
				if dup || err != nil {
					return errors.New("invalid PERPS_QUOTER_GUARD_MARKET_BPS")
				}
				g.MarketBPS[id] = n
			} else {
				_, dup := g.Clear[id]
				at, err := time.Parse(time.RFC3339Nano, val)
				if dup || err != nil || at.IsZero() {
					return errors.New("invalid PERPS_QUOTER_GUARD_CLEAR")
				}
				g.Clear[id] = at
			}
		}
	}
	return nil
}

func (g GuardConfig) validate() error {
	if g.HistoryRPCURLs != nil {
		if err := validateList(quoterPrefix+"HISTORY_RPC_URLS", g.HistoryRPCURLs); err != nil {
			return err
		}
	}
	if g.HistoryStaleLimit < 0 {
		return errors.New("invalid PERPS_QUOTER_HISTORY_STALE_LIMIT")
	}
	if !g.Enabled() && len(g.Clear) == 0 && g.ClearLoss.IsZero() {
		return nil
	}
	if !filepath.IsAbs(g.StateDir) {
		return errors.New("PERPS_QUOTER_GUARD_STATE_DIR must name an absolute persistent directory")
	}
	if g.Window <= 0 || g.Window > 24*time.Hour {
		return errors.New("PERPS_QUOTER_GUARD_WINDOW must be positive and at most 24h")
	}
	if g.MoveBPS >= 10000 {
		return errors.New("PERPS_QUOTER_GUARD_MOVE_BPS must be in [0,9999]")
	}
	for _, n := range g.MarketBPS {
		if n >= 10000 {
			return errors.New("PERPS_QUOTER_GUARD_MARKET_BPS values must be in [0,9999]")
		}
	}
	if g.MaxLoss != nil && (g.MaxLoss.Sign() <= 0 || g.MaxLoss.BitLen() > 128) || g.MaxLoss == nil && !g.ClearLoss.IsZero() {
		return errors.New("invalid PERPS_QUOTER_MAX_LOSS_24H_USD for loss guard")
	}
	return nil
}

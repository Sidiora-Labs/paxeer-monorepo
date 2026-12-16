// Package controls implements offline, fail-closed house supervision.
package controls

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"math"
	"slices"

	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/contract"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/reference"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/risk"
)

var ErrUnsafe = errors.New("controls: incomplete or unsafe evidence")
var ErrCommand = errors.New("controls: unauthorized or invalid command")

// Config pins the prior healthy median and the independently fenced epoch.
// ScaleBP is the approved capital multiplier in ten-thousandths of U.
type Config struct {
	House                                                                 string
	Epoch                                                                 uint64
	Markets                                                               []int
	HeadMS, DecisionMS, ClockMS, AggregateMS, CheckMS, ExpiresMS, ScaleBP int64
}

func Defaults(house string, epoch uint64, markets []int, headMS, expiresMS int64) Config {
	r := reference.Defaults("BTC")
	return Config{house, epoch, slices.Clone(markets), headMS, min(100, headMS/4), r.ClockMS, r.AggregateAge.Trip, r.CheckAge.Trip, expiresMS, 10000}
}

func (c Config) Valid() bool {
	r := reference.Defaults("BTC")
	if c.House == "" || c.Epoch == 0 || c.HeadMS <= 0 || c.HeadMS > math.MaxInt64/2 || c.DecisionMS <= 0 || c.DecisionMS > min(100, c.HeadMS/4) || c.ClockMS < 0 || c.ClockMS > r.ClockMS || c.ExpiresMS <= 0 ||
		c.AggregateMS <= r.AggregateAge.Warn || c.AggregateMS > r.AggregateAge.Trip || c.CheckMS <= r.CheckAge.Warn || c.CheckMS > r.CheckAge.Trip || c.ScaleBP <= 0 || c.ScaleBP > risk.Defaults().MaxUnits*10000 || len(c.Markets) == 0 {
		return false
	}
	for i, id := range c.Markets {
		if id < 0 || id >= len(contract.Seed()) || risk.Defaults().Tier[id] == risk.Network || slices.Contains(c.Markets[:i], id) {
			return false
		}
	}
	return true
}

func (c Config) change(name string, value int64) (Config, error) {
	switch name {
	case "transport.decisionMS":
		c.DecisionMS = value
	case "age.aggregateMS":
		c.AggregateMS = value
	case "age.checkMS":
		c.CheckMS = value
	case "clock":
		c.ClockMS = value
	default:
		return c, ErrCommand
	}
	if !c.Valid() {
		return c, ErrCommand
	}
	return c, nil
}

func digest(x any) string {
	b, err := json.Marshal(x)
	if err != nil {
		panic(err)
	} // internal wire structs only
	h := sha256.Sum256(b)
	return hex.EncodeToString(h[:])
}

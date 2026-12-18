package quote

import (
	"errors"
	c "github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/contract"
	ref "github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/reference"
	"math/big"
)

// PilotIndex verifies the venue's crypto index at a pinned block. Both
// keepers share a source, so agreement is not independent price evidence.
func PilotIndex(id int, height, block, now, age uint64, m c.GetMarketConfigResultConfig, f c.FeedGetPriceResultValue, v c.GetMarkPriceDetailsResult) error {
	if id < 0 || id > 2 {
		return errors.New("unsupported market")
	}
	wire := c.Seed()[id]
	tick, lot, err := wire.Steps()
	if err != nil || !m.Enabled || m.MarketId.Cmp(big.NewInt(int64(id))) != 0 || m.Symbol != wire.Symbol || m.OracleSymbol != m.Symbol || tick.Cmp(m.TickSize) != 0 || lot.Cmp(m.LotSize) != 0 {
		return errors.New("registry mismatch")
	}
	if !v.Fresh || !f.Fresh || f.Sources == 0 || f.Height <= 0 || uint64(f.Height) > height || f.IndexPrice.Sign() <= 0 || f.MarkPrice.Sign() <= 0 || v.MarkPrice.Sign() <= 0 || v.IndexPrice.Cmp(f.IndexPrice) != 0 {
		return errors.New("invalid venue prices")
	}
	if !ref.PilotAge(ref.Clock{WallMS: int64(now), ChainMS: int64(block)}, int64(f.TimestampMs), int64(age)) {
		return errors.New("stale or future price")
	}
	return nil
}

// PilotLevel uses the sender's fixed distance schedule. Reserve the same
// fraction of the shocked position ceiling for each level; never round up.
func PilotLevel(id int, buy bool, bp int, fair, mark, budget, share *Int, shock int64) (limit, base *Int, err error) {
	m := c.Seed()[id]
	if buy {
		bp = -bp
	}
	limit, err = m.RoundPrice(new(Int).Mul(fair, big.NewInt(int64(10000+bp))), big.NewInt(10000), buy)
	if err != nil {
		return
	}
	value := fair
	if mark.Cmp(value) > 0 {
		value = mark
	}
	cap := new(Int).Quo(new(Int).Mul(share, big.NewInt(10000)), big.NewInt(10000+shock))
	maxBase, e := m.Base(cap, value)
	if e != nil {
		return nil, nil, e
	}
	base, err = m.Base(budget, limit)
	if err == nil && base.Cmp(maxBase) > 0 {
		base = maxBase
	}
	return
}

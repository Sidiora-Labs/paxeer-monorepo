package sim

import (
	"fmt"
	"math/big"
	"strings"

	"github.com/Sidiora-Labs/Paxeer-X-Network/modules/perps/types"
)

func decimal(n *big.Int) string {
	s := n.String()
	if len(s) <= 18 {
		s = strings.Repeat("0", 19-len(s)) + s
	}
	return strings.TrimRight(strings.TrimRight(s[:len(s)-18]+"."+s[len(s)-18:], "0"), ".")
}

// Symmetric is deliberately naive: refresh BTC at 10 and 20 bp on each side.
func Symmetric(account string, obs Frame) ([]Call, error) {
	m := obs.Markets[0]
	if m == nil {
		return nil, fmt.Errorf("example strategy requires BTC")
	}
	var calls []Call
	for _, o := range obs.Orders {
		if o.Account == obs.Accounts[account].Record.Address && o.MarketID == 0 && (o.Status == types.OrderStatusResting || o.Status == types.OrderStatusUntriggered) {
			calls = append(calls, Call{Op: "cancel", ID: o.ID.Dec()})
		}
	}
	if obs.Paused || !m.State.Fresh || !m.Config.Enabled {
		return calls, nil
	}
	tick := new(big.Int).Exp(big.NewInt(10), big.NewInt(18-int64(m.Config.PxDecimals)), nil)
	divisor := new(big.Int).Mul(tick, big.NewInt(10000))
	for _, offset := range []int64{-10, 10, -20, 20} {
		p := new(big.Int).Mul(m.State.IndexPrice.ToBig(), big.NewInt(10000+offset))
		if offset > 0 {
			p.Add(p, new(big.Int).Sub(divisor, big.NewInt(1)))
		}
		p.Quo(p, divisor).Mul(p, tick)
		calls = append(calls, Call{Op: "place", Buy: offset < 0, TIF: 3, Limit: decimal(p), USD: "25"})
	}
	return calls, nil
}

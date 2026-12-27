package store

import (
	"strconv"
	"testing"
	"time"

	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-data/internal/decode"
)

// Fixed mark = entry = $1, no deficit, pending funding or unrealised PnL.
// Sizes and balance are in micro-dollars. Include positions the indexer has
// not discovered yet in the getter's denominator.
type marginModel struct {
	balance int64
	sizes   [3]int64
}

const usdUnit = 1_000_000_000_000

func decimal(n int64) string { return strconv.FormatInt(n, 10) }

func (m marginModel) seed(c *chain, i int) {
	c.t.Helper()
	total := m.sizes[0] + m.sizes[1] + m.sizes[2]
	usd := m.balance * usdUnit * m.sizes[i] / total
	s := decode.Seed{
		Kind: "position", ID: decimal(int64(i + 1)), Block: c.block, Height: c.block - 1, Path: decode.LookupAtHeight,
		Account: traderA, MarketID: decimal(int64(i)), IsLong: true, SizeUSD: decimal(m.sizes[i] * usdUnit),
		Position: &decode.PositionSeed{
			CollateralUSD: decimal(usd), CollateralAmount: decimal(usd / usdUnit),
			CollateralToken: USDL, EntryPrice: "1000000000000000000", Leverage: "10000000000000000000",
		},
	}
	if err := writeSeeds(c.ctx, c.tx, Block{Number: c.block}, []decode.Seed{s}); err != nil {
		c.t.Fatal(err)
	}
	c.modified(s.ID, traderA, s.SizeUSD, s.Position.CollateralUSD, s.Position.CollateralAmount)
}

func TestStaggeredMargin(t *testing.T) {
	db := testDB(t)
	migrate(t, db)
	for _, scenario := range []string{
		"transfer", "fee", "loss", "reduction", "opened", "closed", "three", "same_block",
		"rebuild", "rollback", "subsequent_resize", "seed_block_changes", "pruned", "modified",
	} {
		t.Run(scenario, func(t *testing.T) {
			c := newChain(t, db)
			next := func(n uint64) {
				c.next(n, time.Unix(int64(n), 0))
				c.blockRow(n, c.at)
			}
			check := func(balance int64) {
				t.Helper()
				c.want("SELECT balance::text FROM perps.account_margin WHERE account=$1 AND token=$2",
					[]string{decimal(balance)}, traderA.Bytes(), usdlBytes)
			}
			m := marginModel{balance: 100, sizes: [3]int64{120, 120}}
			if scenario == "opened" {
				m.sizes[1] = 0
			}
			if scenario == "three" {
				m.sizes[2] = 120
			}
			next(100)
			m.seed(c, 0)
			if scenario == "same_block" {
				m.seed(c, 1)
				c.project()
				check(m.balance)
				return
			}
			c.project()
			next(110)
			switch scenario {
			case "fee":
				c.fee("1", traderA, 0, decimal(7*usdUnit), "7")
				m.balance -= 7
			case "loss":
				c.settled("1", traderA, decimal(30*usdUnit), decimal(-11*usdUnit), "0", "0", "0")
				m.balance -= 11
			case "reduction":
				c.adl("1", traderA, decimal(60*usdUnit))
				m.sizes[0] -= 60
			case "modified":
				c.adl("1", traderA, decimal(30*usdUnit))
				c.modified("1", traderA, decimal(60*usdUnit), decimal(33*usdUnit), "33")
				c.adl("1", traderA, decimal(20*usdUnit))
				m.sizes[0] = 40
			case "opened":
				m.sizes[1] = 120
				c.opened("2", traderA, "1", decimal(120*usdUnit), "1000000000000000000", decimal(m.balance))
				c.project()
				check(m.balance)
				return
			case "closed":
				c.closed("1", traderA, decimal(120*usdUnit), "0", true)
				m.sizes[0] = 0
			default:
				c.transferred(traderB, traderA, "50")
				m.balance += 50
			}
			c.project()
			if scenario == "transfer" {
				check(100) // Only P's 50 plus the transfer is visible.
			}
			next(120)
			m.seed(c, 1)
			if scenario == "pruned" {
				if _, err := c.tx.Exec("UPDATE perps.projection_seeds SET path='latest' WHERE id=2"); err != nil {
					t.Fatal(err)
				}
			}
			if scenario == "seed_block_changes" {
				c.adl("2", traderA, decimal(60*usdUnit))
				m.sizes[1] -= 60
				c.transferred(traderB, traderA, "3")
				m.balance += 3
			}
			c.project()
			switch scenario {
			case "pruned":
				check(175) // No reliable observation at 119. Retain the prior fallback.
				return
			case "three":
				// With the third size still missing the two estimates disagree.
				// Keep the previous 33+50+50 instead of scaling Q's 50 to 100.
				check(133)
				next(130)
				m.seed(c, 2)
				c.project()
			case "subsequent_resize":
				next(130)
				c.adl("1", traderA, decimal(40*usdUnit))
				m.sizes[0] -= 40
				c.project()
			case "rebuild":
				if err := Rebuild(c.ctx, c.tx, 100, 120); err != nil {
					t.Fatal(err)
				}
			case "rollback":
				recovery, err := CaptureRecovery(c.ctx, c.tx, 120, 120)
				if err != nil {
					t.Fatal(err)
				}
				if _, err = c.tx.Exec(`DELETE FROM perps.position_events WHERE block=120;
					DELETE FROM perps.projection_seeds WHERE block=120;
					DELETE FROM perps.blocks WHERE number=120`); err != nil {
					t.Fatal(err)
				}
				if err = Rebuild(c.ctx, c.tx, 120, 120, recovery); err != nil {
					t.Fatal(err)
				}
				check(100)
				c.want("SELECT count(*) FROM perps.positions_current", []string{"1"})
				return
			}
			check(m.balance)
			for i, size := range m.sizes {
				if size > 0 {
					total := m.sizes[0] + m.sizes[1] + m.sizes[2]
					c.want(positionMarginReadSQL, []string{decimal(m.balance * usdUnit * size / total),
						decimal(m.balance * size / total), "open"}, decimal(int64(i+1)))
				}
			}
		})
	}
}

package keeper_test

import (
	"fmt"
	"testing"

	"github.com/Sidiora-Labs/Paxeer-X-Network/modules/perps/keeper"
	"github.com/Sidiora-Labs/Paxeer-X-Network/modules/perps/types"
	sdk "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/types"
	"github.com/holiman/uint256"
	"github.com/stretchr/testify/require"
)

// Odd IDs are tagged. Each pair alternates between bid and ask.
func TestPullLease(t *testing.T) {
	e := leaseEnv(t)
	k := e.k
	arm(t, e, traderA)
	for i := 1; i <= 8; i++ {
		p := passive(i)
		if (i-1)%4 >= 2 {
			p.IsLong = false
			p.LimitPrice = e18(61000)
		}
		if i%2 == 1 {
			_, err := k.PlaceLeasedOrder(e.ctx, traderA, p, 1)
			require.NoError(t, err)
		} else {
			_, err := k.PlaceOrder(e.ctx, traderA, p)
			require.NoError(t, err)
		}
	}
	e.ctx = e.ctx.WithBlockHeight(11)
	require.NoError(t, k.BeginQuotes(e.ctx))
	for _, mode := range []string{"pullThenExpiry", "expiryThenPull", "pullBeforePass", "page", "revoke"} {
		for scope := uint8(0); scope <= 2; scope++ {
			for sides := uint8(1); sides <= 3; sides++ {
				t.Run(fmt.Sprintf("%s/scope%d/side%d", mode, scope, sides), func(t *testing.T) {
					c, _ := e.ctx.CacheContext()
					ref, _ := e.ctx.CacheContext()
					check := func() {
						t.Helper()
						require.Equal(t, leaseRows(ref, e.perpsKey), leaseRows(c, e.perpsKey))
						for _, ctx := range []sdk.Context{c, ref} {
							_, _, err := k.QuoteCounts(ctx)
							require.NoError(t, err)
						}
						want, err := k.AccountMargin(ref, traderA)
						require.NoError(t, err)
						got, err := k.AccountMargin(c, traderA)
						require.NoError(t, err)
						require.Equal(t, want, got)
						oi, err := k.OpenInterest(ref, 0)
						require.NoError(t, err)
						actual, err := k.OpenInterest(c, 0)
						require.NoError(t, err)
						require.Equal(t, oi, actual)
					}
					closed := map[int]bool{}
					cancel := func(i int, expired bool) {
						id := *uint256.NewInt(uint64(i))
						_, err := k.CancelOrder(ref, traderA, id)
						require.NoError(t, err)
						closed[i] = true
						if expired {
							o, err := k.GetOrder(ref, id)
							require.NoError(t, err)
							require.Equal(t, types.OrderStatusCancelled, o.Status)
							o.Status = types.OrderStatusExpired
							ref.KVStore(e.perpsKey).Set(types.OrderKey(id), o.Marshal())
						}
					}
					retire := func(expired bool) {
						for i := 1; i <= 8; i += 2 {
							if !closed[i] {
								cancel(i, expired)
							}
						}
						_, err := k.RevokeQuoteLease(ref, traderA, 1)
						require.NoError(t, err)
						if expired {
							c = c.WithBlockHeight(12)
							ref = ref.WithBlockHeight(12)
							require.NoError(t, k.BeginQuotes(c))
							require.NoError(t, k.BeginQuotes(ref))
						} else {
							_, err = k.RevokeQuoteLease(c, traderA, 1)
							require.NoError(t, err)
						}
						check()
					}
					pull := func(after, last int) {
						r := keeper.PullRequest{Scope: scope, Sides: sides, MaxScan: uint16(last - after)}
						if mode == "page" {
							r.Page = true
							r.After.SetUint64(uint64(after))
							r.Through.SetUint64(8)
						}
						got, err := k.PullOrders(c, traderA, r, nil)
						require.NoError(t, err)
						n := 0
						for i := after + 1; i <= last; i++ {
							side := uint8(1 + (i-1)%4/2)
							if closed[i] || side&sides == 0 || scope == 2 && i%2 == 0 {
								continue
							}
							cancel(i, false)
							n++
						}
						require.Len(t, got.Events, n)
						require.Equal(t, last < 8, got.More)
						require.EqualValues(t, last, got.Last.Uint64())
						check()
					}
					switch mode {
					case "revoke":
						retire(false)
						pull(0, 8)
					case "page":
						pull(0, 3)
						retire(true)
						pull(3, 8)
					case "expiryThenPull":
						retire(true)
						pull(0, 8)
					case "pullBeforePass":
						// Keeper-only reverse order. The real hook always precedes transactions.
						c = c.WithBlockHeight(12)
						pull(0, 8)
						retire(true)
					default:
						pull(0, 8)
						retire(true)
					}
				})
			}
		}
	}
}

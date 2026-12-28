package quoter

import (
	"context"
	"errors"
	"math/big"
	"testing"
	"time"

	"github.com/ethereum/go-ethereum/accounts/abi"
	"github.com/stretchr/testify/require"

	pricetypes "github.com/Sidiora-Labs/Paxeer-X-Network/modules/pricefeed/types"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-data/internal/config"
)

// sweepChain also reads all markets at once, as the RPC transport does.
type sweepChain struct {
	*keeperChain
	sweeps int
	err    error
	after  func()
	// the engine's own reads and orders, in their order
	read   func(id uint64)
	placed []uint64
}

func (s *sweepChain) Snapshot(ctx context.Context, id uint64) (Snapshot, error) {
	if s.read != nil {
		s.read(id)
	}
	return s.keeperChain.Snapshot(ctx, id)
}

func (s *sweepChain) Place(ctx context.Context, o Order) error {
	s.placed = append(s.placed, o.Market)
	return s.keeperChain.Place(ctx, o)
}

func (s *sweepChain) Sweep(ctx context.Context, ids []uint64) ([]Order, map[uint64]Snapshot, error) {
	s.sweeps++
	if s.err != nil {
		return nil, nil, s.err
	}
	counts := s.snapshots
	defer func() { s.snapshots = counts }()
	s.snapshots = nil
	list, err := s.keeperChain.Orders(ctx)
	if err != nil {
		return nil, nil, err
	}
	out := map[uint64]Snapshot{}
	for _, id := range ids {
		if out[id], err = s.keeperChain.Snapshot(ctx, id); err != nil {
			return nil, nil, err
		}
	}
	if s.after != nil {
		s.after()
	}
	return list, out, nil
}

// sweepEngine quotes two markets, and the first round has placed both ladders.
func sweepEngine(t *testing.T) (*Engine, *sweepChain) {
	t.Helper()
	c := newKeeperChain(t)
	c.fund(t, c.account, 50_000)
	market, err := c.k.GetMarket(c.ctx, 0)
	require.NoError(t, err)
	market.ID, market.Symbol, market.Name, market.OracleSymbol = 1, "ETH", "Ethereum", "ETH"
	require.NoError(t, c.k.SetMarket(c.ctx, c.k.Authority(), market))
	e, _ := testEngine(t, c, func(q *config.QuoterConfig) { q.MaxTransactionsPerRound = 72 })
	s := &sweepChain{keeperChain: c}
	e.chain = s
	s.second(t, "60000")
	round(t, e, c)
	require.Equal(t, 1, s.sweeps)
	require.Len(t, orders(t, c), 8)
	s.snapshots = nil
	return e, s
}

// second sets the price of the second market and keeps the first where it is.
func (s *sweepChain) second(t *testing.T, price string) {
	t.Helper()
	s.both(t, "60000", price)
}

func (s *sweepChain) both(t *testing.T, zero, one string) {
	t.Helper()
	store := s.ctx.KVStore(s.pfKey)
	s.price(t, one, s.ctx.BlockTime())
	store.Set(pricetypes.AggregateKey(1), store.Get(pricetypes.AggregateKey(0)))
	s.price(t, zero, s.ctx.BlockTime())
	_, err := s.k.UpdatePrices(s.ctx)
	require.NoError(t, err)
	for id, value := range map[uint64]string{0: zero, 1: one} {
		state, err := s.k.GetMarketState(s.ctx, id)
		require.NoError(t, err)
		state.MarkPrice = word(usd(t, value))
		s.k.SetMarketState(s.ctx, state)
	}
}

func TestSweepLeavesQuietMarketsAlone(t *testing.T) {
	e, s := sweepEngine(t)
	plans := round(t, e, s.keeperChain)
	require.Empty(t, s.snapshots, "a market in order is not read again")
	require.Zero(t, e.Health().TransactionsLastRound)
	require.Len(t, plans, 2)
	requirePlan(t, s, append(plans[0], plans[1]...))
	for _, market := range e.Health().Markets {
		require.Len(t, market.Orders, 4)
	}
}

func TestSweepSendsOnlyTheMovedMarketTheFullWay(t *testing.T) {
	e, s := sweepEngine(t)
	s.second(t, "60600")
	plans := round(t, e, s.keeperChain)
	require.Zero(t, s.snapshots[0])
	require.NotZero(t, s.snapshots[1])
	require.NotZero(t, e.Health().TransactionsLastRound)
	requirePlan(t, s, append(plans[0], plans[1]...))
}

func TestSweepNoticesALostAndAStrayOrder(t *testing.T) {
	for _, stray := range []bool{false, true} {
		e, s := sweepEngine(t)
		var own Order
		for _, o := range orders(t, s) {
			if o.Market == 1 && o.Buy {
				own = o
			}
		}
		if stray {
			own.Cloid = ClientID(1, true, 9, 7)
			require.NoError(t, s.Place(context.Background(), own))
		} else {
			require.NoError(t, s.Cancel(context.Background(), own))
		}
		plans := round(t, e, s.keeperChain)
		require.Zero(t, s.snapshots[0])
		require.NotZero(t, s.snapshots[1])
		requirePlan(t, s, append(plans[0], plans[1]...))
	}
}

func TestSweepIsNeverTheGroundForATransaction(t *testing.T) {
	e, s := sweepEngine(t)
	s.second(t, "60600")
	s.after = func() { s.second(t, "61200") }
	plans := round(t, e, s.keeperChain)
	requirePlan(t, s, append(plans[0], plans[1]...))
	for _, o := range plans[1] {
		distance := new(big.Int).Abs(new(big.Int).Sub(o.Price, usd(t, "61200")))
		require.Negative(t, distance.Cmp(usd(t, "400")), "the ladder follows the later price")
	}
}

func TestSweepFailureReadsEveryMarketOnItsOwn(t *testing.T) {
	e, s := sweepEngine(t)
	s.err = errors.New("no answer")
	round(t, e, s.keeperChain)
	require.Equal(t, map[uint64]int{0: 1, 1: 1}, s.snapshots)
	require.Zero(t, e.Health().TransactionsLastRound)
	require.Len(t, orders(t, s), 8)
}

func TestSweepWithdrawsStalePrices(t *testing.T) {
	e, s := sweepEngine(t)
	s.ctx = s.ctx.WithBlockTime(s.ctx.BlockTime().Add(time.Minute))
	round(t, e, s.keeperChain)
	require.NotZero(t, s.snapshots[0])
	require.NotZero(t, s.snapshots[1])
	require.Empty(t, orders(t, s))
}

func TestSweepReadsWhatSingleSnapshotsRead(t *testing.T) {
	r, n := newReadWaveRPC(t)
	n.ids = []*big.Int{big.NewInt(1), big.NewInt(2), big.NewInt(3)}
	n.orders["1"], n.orders["2"], n.orders["3"] = waveOrder(r.account, 1, 0), waveOrder(r.account, 2, 1), waveOrder(r.account, 3, 7)
	n.position = big.NewInt(99)
	at := uint64(time.Now().UnixMilli())
	n.alter = func(method *abi.Method, values []any) []any {
		if method.RawName == "getPrice" {
			price := values[0].(priceTuple)
			price.TimestampMs = at
			return []any{price}
		}
		return values
	}
	list, swept, err := r.Sweep(context.Background(), []uint64{0, 1})
	require.NoError(t, err)
	require.Len(t, list, 3, "orders on other markets are reported too")
	require.Len(t, swept, 2)
	n.mu.Lock()
	// four of the account, five and a position for each market, three orders
	require.Len(t, n.calls, 4+2*6+3)
	for _, call := range n.calls {
		require.Equal(t, "0xc", call.block)
	}
	require.LessOrEqual(t, n.maximum, r.openReadLimit())
	n.mu.Unlock()
	for _, id := range []uint64{0, 1} {
		single, err := r.Snapshot(context.Background(), id)
		require.NoError(t, err)
		require.Len(t, single.Orders, 1)
		require.Equal(t, single, swept[id])
	}
}

func TestSweepLeavesOutAMarketWithoutASensibleAnswer(t *testing.T) {
	r, n := newReadWaveRPC(t)
	calls := 0
	n.alter = func(method *abi.Method, values []any) []any {
		if method.RawName == "getPrice" {
			if calls++; calls == 1 {
				price := values[0].(priceTuple)
				price.TimestampMs = ^uint64(0)
				return []any{price}
			}
		}
		return values
	}
	_, swept, err := r.Sweep(context.Background(), []uint64{0, 1, 2})
	require.NoError(t, err)
	require.Len(t, swept, 2)
}

func TestFirstMarketIsLookedAtAgainAfterEveryOther(t *testing.T) {
	for _, chosen := range []bool{false, true} {
		e, s := sweepEngine(t)
		// Keep this ordering test inside the ordinary renewal band.
		e.cfg.MaxIndexGapBPS = 300
		if chosen {
			first := uint64(1)
			e.cfg.FirstMarket = &first
		}
		// Both markets have moved, and the second one moves on while market 0
		// is being worked on.
		s.both(t, "60600", "60600")
		s.placed = nil
		moved := false
		s.read = func(id uint64) {
			if id == 0 && !moved {
				moved = true
				s.both(t, "60600", "61200")
			}
		}
		plans := round(t, e, s.keeperChain)
		requirePlan(t, s, append(plans[0], plans[1]...))
		for _, o := range plans[1] {
			distance := new(big.Int).Abs(new(big.Int).Sub(o.Price, usd(t, "61200")))
			require.Negative(t, distance.Cmp(usd(t, "400")), "the ladder follows the later price")
		}
		if chosen {
			require.Equal(t, uint64(1), s.placed[0], "the first market goes first")
			require.Equal(t, uint64(1), s.placed[len(s.placed)-1], "and is brought up to date after market 0")
		} else {
			require.Equal(t, uint64(0), s.placed[0])
		}
	}
}

func TestFirstMarketInOrderCostsOneLookAndNoTransaction(t *testing.T) {
	e, s := sweepEngine(t)
	first := uint64(1)
	e.cfg.FirstMarket = &first
	s.both(t, "60600", "60000")
	s.placed = nil
	round(t, e, s.keeperChain)
	require.Equal(t, 1, s.snapshots[1])
	require.NotContains(t, s.placed, uint64(1))
	s.snapshots = nil
	round(t, e, s.keeperChain)
	require.Empty(t, s.snapshots, "a round without a transaction looks at nothing again")
}

func TestFirstMarketThatIsNotQuotedChangesNothing(t *testing.T) {
	e, s := sweepEngine(t)
	first := uint64(9)
	e.cfg.FirstMarket = &first
	s.both(t, "60600", "60600")
	plans := round(t, e, s.keeperChain)
	require.Len(t, plans, 2)
	requirePlan(t, s, append(plans[0], plans[1]...))
}

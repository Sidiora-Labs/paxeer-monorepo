package quoter

import (
	"context"
	"encoding/hex"
	"encoding/json"
	"errors"
	"log/slog"
	"math/big"
	"net/http"
	"slices"
	"sync"
	"time"

	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-data/internal/config"
)

type RestingOrder struct {
	ID       string `json:"id"`
	ClientID string `json:"clientId"`
	Side     string `json:"side"`
	Price    string `json:"price"`
	Base     string `json:"sizeBase"`
}
type MarketPrices struct {
	Market     uint64  `json:"market"`
	Index      string  `json:"index"`
	Mark       string  `json:"mark"`
	MarkGapBPS float64 `json:"markGapBps"`
	BestBid    string  `json:"bestBid"`
	BestAsk    string  `json:"bestAsk"`
}
type MarketHealth struct {
	MarketPrices
	Orders      []RestingOrder `json:"restingOrders"`
	Position    string         `json:"positionBase"`
	LastRefusal string         `json:"lastRefusal,omitempty"`
	Refusals    uint64         `json:"refusals"`
	Consecutive int            `json:"consecutiveRefusals"`
	RestUntil   time.Time      `json:"restUntil,omitempty"`
	LastError   string         `json:"lastError,omitempty"`
	LastRound   time.Time      `json:"lastRound"`
}
type Health struct {
	Guard                 *GuardHealth   `json:"guard,omitempty"`
	Mode                  string         `json:"mode"`
	LastRound             time.Time      `json:"lastRound"`
	Markets               []MarketHealth `json:"markets"`
	Stopped               bool           `json:"stopped"`
	OrdersLeft            int            `json:"ordersLeft"`
	TransactionsLastRound int            `json:"transactionsLastRound"`
}
type marketRound struct {
	started      bool
	apart        bool
	warned       time.Time
	readFailures int
	takeRound    uint64
	lastPrice    Price
	lastOrders   []Order
	lastIndex    *big.Int
	indexOnly    bool
	futureRound  uint64
	shifts       shifts
	moved        map[[16]byte]*big.Int
	sampleRound  uint64
	agreeing     int
	anchor       *big.Int
	offset       int64
	born         time.Time
	round        uint64
	seen         map[[16]byte]bool
	health       MarketHealth
}

// Engine serializes rounds and shutdown while allowing concurrent health reads.
type Engine struct {
	guard            *guard
	chain            Chain
	cfg              config.QuoterConfig
	maxCrossedGapBPS uint64
	log              *slog.Logger
	work             sync.Mutex
	mu               sync.RWMutex
	health           Health
	states           map[uint64]*marketRound
	roundID          uint64
	roundStarted     time.Time
	generation       uint64
	nextMarket       *uint64
}

func New(chain Chain, q config.QuoterConfig, logger *slog.Logger) (*Engine, error) {
	if chain == nil || logger == nil {
		return nil, errors.New("quoter requires a chain and a logger")
	}
	if err := q.Validate(); err != nil {
		return nil, err
	}
	gap, err := crossedGapSetting(q.FillCrossed)
	if err != nil {
		return nil, err
	}
	q.Markets = slices.Clone(q.Markets)
	q.LevelUSD = clone(q.LevelUSD)
	q.MaxPositionUSD = clone(q.MaxPositionUSD)
	g, err := newGuard(chain, q)
	if err != nil {
		return nil, err
	}
	return &Engine{guard: g, chain: chain, cfg: q, maxCrossedGapBPS: gap, log: logger, states: map[uint64]*marketRound{}, health: Health{Guard: g.health(), Mode: q.Mode, Markets: []MarketHealth{}, OrdersLeft: -1}}, nil
}
func (e *Engine) state(id uint64) *marketRound {
	s := e.states[id]
	if s == nil {
		s = &marketRound{health: MarketHealth{MarketPrices: MarketPrices{Market: id}, Orders: []RestingOrder{}, Position: "0"}}
		e.states[id] = s
	}
	return s
}
func (e *Engine) renew(s *marketRound, snap Snapshot, now time.Time) {
	generation := uint64(now.UnixMilli())
	if generation <= e.generation {
		generation = e.generation + 1
	}
	e.generation = generation
	s.shifts = nil
	s.anchor = clone(snap.Price.Index)
	s.offset = inventoryOffset(snap.PositionBase, snap.Price.Index, e.cfg.MaxPositionUSD, e.cfg.InventoryOffsetBPS)
	s.born = now
	s.round = generation
	s.seen = map[[16]byte]bool{}
}

// needsRenewal reports that the ladder no longer stands for the price, its age
// or the orders on the book.
func (e *Engine) needsRenewal(state *marketRound, snap Snapshot, now time.Time) bool {
	if state.anchor == nil || now.Sub(state.born) >= e.cfg.MaxQuoteAge || priceMoved(state.anchor, snap.Price.Index, e.cfg.RefreshBPS) {
		return true
	}
	for cloid := range state.seen {
		if !slices.ContainsFunc(snap.Orders, func(o Order) bool { return o.Cloid == cloid }) {
			return true
		}
	}
	ladder := e.ladder(state, snap)
	for _, o := range snap.Orders {
		if o.Round == state.round && slices.ContainsFunc(ladder, func(target Order) bool { return o.Cloid == target.Cloid && !sameOrder(o, target) }) {
			return true
		}
	}
	return false
}

// settled reports that this market needs no transaction, and the ladder it
// keeps. It changes nothing; every other market takes the full way.
func (e *Engine) settled(ctx context.Context, state *marketRound, snap Snapshot, at, now time.Time) ([]Order, int, bool) {
	selected := len(e.cfg.Markets) == 0 || slices.Contains(e.cfg.Markets, snap.Market.ID)
	if !state.started || !state.health.RestUntil.IsZero() || !selected || !e.quotable(state, snap, at) || e.needsRenewal(state, snap, now) {
		return nil, 0, false
	}
	if len(state.shifts) > 0 {
		if _, changed, err := e.bookShifts(ctx, state, snap); err != nil || changed || !e.quotable(state, snap, now.Add(time.Since(e.roundStarted))) {
			return nil, 0, false
		}
	}
	ladder := e.ladder(state, snap)
	wanted := withinCap(ladder, snap.PositionBase, snap.Price.risk(), e.cfg.MaxPositionUSD)
	if len(wanted) != len(snap.Orders) {
		return nil, 0, false
	}
	for _, target := range wanted {
		if !slices.ContainsFunc(snap.Orders, func(o Order) bool { return sameOrder(o, target) }) {
			return nil, 0, false
		}
	}
	return wanted, len(ladder) - len(wanted), true
}
func (e *Engine) publish(now time.Time) {
	e.mu.Lock()
	defer e.mu.Unlock()
	e.health.LastRound = now
	e.health.Markets = nil
	ids := make([]uint64, 0, len(e.states))
	for id := range e.states {
		ids = append(ids, id)
	}
	slices.Sort(ids)
	for _, id := range ids {
		h := e.states[id].health
		h.Orders = slices.Clone(h.Orders)
		e.health.Markets = append(e.health.Markets, h)
	}
}
func (e *Engine) observe(s *marketRound, snap Snapshot, now time.Time) {
	e.guardIndex(s, snap, now.Add(time.Since(e.roundStarted)))
	e.sampleIndex(s, snap, now.Add(time.Since(e.roundStarted)))
	if e.maxCrossedGapBPS > 0 && !s.started && s.anchor == nil && len(snap.Orders) > 0 && e.quotable(s, snap, now.Add(time.Since(e.roundStarted))) {
		e.restoreMoved(s, snap, now)
	}
	e.prices(s, snap, now)
	s.lastPrice = snap.Price
	s.lastOrders = slices.Clone(snap.Orders)
	s.readFailures = 0
	s.health.Position = snap.PositionBase.String()
	s.health.LastRound = now
	s.reportOrders()
}
func (s *marketRound) reportOrders() {
	s.health.Orders = []RestingOrder{}
	for _, o := range s.lastOrders {
		side := "sell"
		if o.Buy {
			side = "buy"
		}
		s.health.Orders = append(s.health.Orders, RestingOrder{ID: o.ID.String(), ClientID: hex.EncodeToString(o.Cloid[:]), Side: side, Price: o.Price.String(), Base: o.Base.String()})
	}
}
func (e *Engine) record(s *marketRound, err error, now time.Time) {
	r := reason(err)
	s.health.LastError = r
	if isRefusal(err) {
		s.health.Refusals++
		s.health.LastRefusal = r
		if !isPriceRefusal(err) {
			s.health.Consecutive++
			if s.health.Consecutive >= e.cfg.RefusalLimit {
				s.health.RestUntil = now.Add(e.cfg.Cooldown)
			}
		}
	}
	e.log.Warn("quoter market request refused", "market", s.health.Market, "reason", r, "refusals", s.health.Refusals, "consecutive", s.health.Consecutive)
}
func fresh(s Snapshot, now time.Time, maxAge time.Duration) bool {
	return s.Market.Enabled && s.Price.fresh(now, maxAge)
}

// Allow a slow host clock without extending the lifetime of old chain data.
const clockSkew = 2 * time.Second

func (p Price) ahead(now time.Time) bool {
	return p.Time.After(now) || p.BlockTime.After(now)
}

func (p Price) fresh(now time.Time, maxAge time.Duration) bool {
	return p.Fresh && valid(p.Index) && (valid(p.Mark) || p.Mark == nil || p.Mark.Sign() == 0) &&
		!p.ahead(now.Add(clockSkew)) && now.Sub(p.Time) <= maxAge && now.Sub(p.BlockTime) <= maxAge &&
		p.BlockTime.Sub(p.Time) <= maxAge
}

func busyResponses(chain Chain) uint64 {
	if counter, ok := chain.(interface{ BusyResponses() uint64 }); ok {
		return counter.BusyResponses()
	}
	return 0
}

// sweeper reads every market of the account at one block. The orders include
// those on markets outside ids.
type sweeper interface {
	Sweep(ctx context.Context, ids []uint64) ([]Order, map[uint64]Snapshot, error)
}

// sweep finds the markets that need nothing, so that the others do not wait
// for them. Without an answer each market is read on its own.
func (e *Engine) sweep(ctx context.Context, ids []uint64) ([]Order, map[uint64]Snapshot) {
	chain, ok := e.chain.(sweeper)
	if !ok {
		return nil, nil
	}
	ctx, cancel := context.WithTimeout(ctx, sweepTimeout)
	defer cancel()
	orders, snaps, err := chain.Sweep(ctx, ids)
	if err != nil {
		e.log.Warn("quoter sweep failed", "reason", reason(err))
		return nil, nil
	}
	return orders, snaps
}

// Round reads the account on every market and before every live placement. A
// market the sweep finds in order is not read again, and nothing is sent on
// the sweep's word: a market that needs a transaction is read afresh first.
// The result is the planned ladder, including orders already resting.
func (e *Engine) Round(ctx context.Context, now time.Time) (map[uint64][]Order, error) {
	e.work.Lock()
	defer e.work.Unlock()
	e.roundID++
	started := time.Now()
	e.roundStarted = started
	busy := busyResponses(e.chain)
	transactions := 0
	positionLimited := 0
	quiet := 0
	defer func() {
		e.mu.Lock()
		e.health.TransactionsLastRound = transactions
		markets := make([]MarketPrices, len(e.health.Markets))
		for i, h := range e.health.Markets {
			markets[i] = h.MarketPrices
		}
		e.mu.Unlock()
		e.log.Info("quoter round", "markets", markets, "mode", e.cfg.Mode, "transactions", transactions, "busy", busyResponses(e.chain)-busy, "quiet", quiet, "position_limited", positionLimited, "seconds", time.Since(started).Seconds())
	}()
	e.mu.RLock()
	stopped := e.health.Stopped
	e.mu.RUnlock()
	if stopped {
		return nil, errors.New("quoter is stopped")
	}
	if e.guard != nil {
		defer e.guard.unlock()
		e.startGuard(ctx, now)
		if e.guard.busy {
			// The other process owns this round, including cancellations.
			return nil, errGuardState
		}
		if e.guard.blocksAll() {
			return nil, e.drainGuard(ctx, now, &transactions)
		}
		defer func() {
			if !e.guardFresh(now.Add(time.Since(started))) {
				e.guard.resultFailed = true
				e.guard.state.Reason = "historyUnavailable"
				e.log.Error("quoter guard account expired", "reason", e.guard.state.Reason)
				e.persistGuard()
				e.reportGuard()
			}
			if e.guard.blocksAll() {
				_ = e.drainGuard(ctx, now, &transactions)
			}
		}()
	}
	ids := slices.Clone(e.cfg.Markets)
	var result error
	if len(ids) == 0 {
		var err error
		ids, err = e.chain.ActiveMarkets(ctx)
		if err != nil {
			return nil, e.accountReadFailed(ctx, err, now, &transactions)
		}
	}
	// Include markets removed from the active set so their orders are withdrawn.
	plans := map[uint64][]Order{}
	all, swept := e.sweep(ctx, ids)
	if swept == nil {
		var err error
		all, err = e.chain.Orders(ctx)
		if err != nil {
			return nil, e.accountReadFailed(ctx, err, now, &transactions)
		}
	}
	withOrders := map[uint64]bool{}
	for _, o := range all {
		withOrders[o.Market] = true
		if !slices.Contains(ids, o.Market) {
			ids = append(ids, o.Market)
		}
	}
	if e.nextMarket != nil {
		if index := slices.Index(ids, *e.nextMarket); index >= 0 {
			ids = append(slices.Clone(ids[index:]), ids[:index]...)
		}
	}
	first := e.cfg.FirstMarket
	if first != nil && e.nextMarket == nil {
		if index := slices.Index(ids, *first); index >= 0 {
			ids = slices.Insert(slices.Delete(ids, index, index+1), 0, *first)
		}
	}
	e.nextMarket = nil
	// Inspect every resting market before spending the budget on placements.
	// An unavailable sweep falls back to one individual read per resting market.
	initial := map[uint64]Snapshot{}
	at := func() time.Time { return now.Add(time.Since(started)) }
	if e.guard != nil {
		e.guard.batch = true
	}
	for id, snap := range swept {
		state := e.state(id)
		e.observe(state, snap, now)
		state.health.LastError = ""
	}
	// A hold already proved by the sweep or recovered from disk does
	// not need a working market snapshot to cancel known account orders.
	if e.guard != nil {
		e.guard.batch = false
		if e.guard.dirty {
			e.persistGuard()
			e.reportGuard()
		}
		for _, id := range ids {
			if !e.guard.blocked(id) {
				continue
			}
			if _, ok := swept[id]; !ok && !e.guard.blocksAll() {
				if w := e.guard.state.Markets[id]; w != nil && e.guard.cfg.Clear[id].Equal(w.Since) {
					if snap, err := e.snapshot(ctx, id); err == nil {
						e.observe(e.state(id), snap, now)
						if !e.guard.blocked(id) {
							continue
						}
					}
				}
			}
			plans[id] = nil
			if !withOrders[id] {
				continue
			}
			state := e.state(id)
			orders := slices.DeleteFunc(slices.Clone(all), func(o Order) bool { return o.Market != id })
			state.lastOrders = orders
			before := transactions
			result = errors.Join(result, e.withdrawUnsafe(ctx, state, orders, now, &transactions))
			if transactions > before {
				result = errors.Join(result, e.closeMarket(ctx, id, state, now, &transactions))
			}
		}
	}
	for _, id := range ids {
		if _, ok := plans[id]; ok {
			continue
		}
		snap, fromSweep := swept[id]
		if !fromSweep && !withOrders[id] {
			continue
		}
		state := e.state(id)
		if fromSweep && len(e.unsafeOrders(state, snap, at())) == 0 {
			if wanted, capped, ok := e.settled(ctx, state, snap, at(), now); ok {
				plans[id] = wanted
				positionLimited += capped
				quiet++
			}
			continue
		}
		// Once the budget runs out, finish checking the resting markets
		// without delaying the next round for redundant individual reads.
		if fromSweep && e.nextMarket != nil {
			continue
		}
		before := transactions
		snap, err := e.snapshot(ctx, id)
		if err != nil {
			result = errors.Join(result, e.readFailed(ctx, state, err, now, at(), &transactions))
			if fromSweep && transactions == before {
				// The sweep already showed an unsafe order. A failed refresh cannot make it safe.
				result = errors.Join(result, e.withdrawUnsafe(ctx, state, e.unsafeOrders(state, swept[id], at()), now, &transactions))
			}
			plans[id] = nil
		} else {
			e.observe(state, snap, now)
			state.health.LastError = ""
			bad := e.unsafeOrders(state, snap, at())
			if len(bad) == 0 {
				initial[id] = snap
				continue
			}
			state.started = true
			err = e.withdrawUnsafe(ctx, state, bad, now, &transactions)
			if e.cfg.Mode == "dry" {
				snap.Orders = slices.DeleteFunc(slices.Clone(snap.Orders), func(o Order) bool { return e.outside(o, snap.Price.Index) })
				initial[id] = snap
			}
			result = errors.Join(result, err)
			if err != nil || !e.quotable(state, snap, at()) {
				plans[id] = nil
			}
		}
		if transactions > before {
			result = errors.Join(result, e.closeMarket(ctx, id, state, now, &transactions))
		}
	}
	if e.nextMarket != nil {
		e.publish(now)
		return plans, result
	}
	drySpent := new(big.Int)
	again := false
markets:
	for i := 0; i < len(ids); i++ {
		id := ids[i]
		if _, ok := plans[id]; ok && !again {
			continue
		}
		again = false
		marketTransactions := transactions
		state := e.state(id)
		starting := !state.started
		state.started = true
		snap, cached := initial[id]
		delete(initial, id)
		var err error
		if !cached {
			snap, err = e.snapshot(ctx, id)
		}
		if err != nil {
			result = errors.Join(result, e.readFailed(ctx, state, err, now, at(), &transactions))
			if transactions > marketTransactions {
				result = errors.Join(result, e.closeMarket(ctx, id, state, now, &transactions))
			}
			if e.nextMarket != nil {
				break
			}
			continue
		}
		if !cached {
			e.observe(state, snap, now)
		}
		state.health.LastError = ""
		selected := len(e.cfg.Markets) == 0 || slices.Contains(e.cfg.Markets, id)
		cooling := now.Before(state.health.RestUntil)
		if !cooling && !state.health.RestUntil.IsZero() {
			state.health.RestUntil = time.Time{}
			state.health.Consecutive = 0
			state.anchor = nil
			state.offset = 0
		}
		var wanted []Order
		if selected && e.quotable(state, snap, at()) && !cooling {
			if starting && state.anchor == nil {
				if anchor, offset, generation, ok := e.carryOver(snap, now); ok {
					state.anchor = anchor
					state.offset = offset
					state.round = generation
					state.born = time.UnixMilli(int64(generation)).UTC()
					state.seen = map[[16]byte]bool{}
					for _, o := range snap.Orders {
						state.seen[o.Cloid] = true
					}
					e.generation = max(e.generation, generation)
					e.log.Info("quoter keep", "market", id, "round", generation, "orders", len(snap.Orders))
				}
			}
			if e.needsRenewal(state, snap, now) {
				e.renew(state, snap, now)
			}
			if e.maxCrossedGapBPS != 0 {
				// The snapshot may expire during the read-only search.
				err := e.alignBook(ctx, state, snap, now)
				if err != nil || !e.quotable(state, snap, at()) {
					if err != nil {
						result = errors.Join(result, e.readFailed(ctx, state, err, now, at(), &transactions))
					} else {
						result = errors.Join(result, e.withdrawUnsafe(ctx, state, snap.Orders, now, &transactions))
					}
					if transactions > marketTransactions {
						result = errors.Join(result, e.closeMarket(ctx, id, state, now, &transactions))
					}
					if e.nextMarket != nil {
						break
					}
					continue
				}
			}
			ladder := e.ladder(state, snap)
			wanted = withinCap(ladder, snap.PositionBase, snap.Price.risk(), e.cfg.MaxPositionUSD)
			positionLimited += len(ladder) - len(wanted)
		} else {
			state.anchor = nil
			state.offset = 0
		}
		plans[id] = wanted
		limited, err := e.replace(ctx, id, state, snap, wanted, now, started, &transactions, &positionLimited, drySpent)
		result = errors.Join(result, err)
		if limited {
			if transactions > marketTransactions {
				result = errors.Join(result, e.closeMarket(ctx, id, state, now, &transactions))
			}
			break markets
		}
		if now.Before(state.health.RestUntil) && e.cfg.Mode == "live" {
			cancelErr := e.cancelMarket(ctx, id, now, &transactions)
			result = errors.Join(result, cancelErr)
		}
		// Refresh the book after a transaction, including a refused submission.
		if transactions == marketTransactions {
			if e.nextMarket != nil {
				break
			}
			continue
		}
		result = errors.Join(result, e.closeMarket(ctx, id, state, now, &transactions))
		if e.nextMarket != nil {
			break
		}
		// Every market with transactions takes seconds. The first market does not
		// wait for the end of the round when its price moves meanwhile.
		if first != nil && id != *first && slices.Contains(ids, *first) {
			ids = slices.Insert(ids, i+1, *first)
			again = true
		}
	}
	e.publish(now)
	return plans, result
}

func fitsPosition(s Snapshot, target Order, capUSD *big.Int) bool {
	capBase := new(big.Int).Quo(new(big.Int).Mul(capUSD, unit), s.Price.risk())
	exposure := clone(s.PositionBase)
	if !target.Buy {
		exposure.Neg(exposure)
	}
	exposure.Add(exposure, target.Base)
	for _, o := range s.Orders {
		if o.Buy == target.Buy {
			exposure.Add(exposure, o.Base)
		}
	}
	return exposure.Cmp(capBase) <= 0
}

func (e *Engine) cancelMarket(ctx context.Context, id uint64, now time.Time, transactions *int) error {
	state := e.state(id)
	orders, err := e.chain.Orders(ctx)
	if err != nil {
		return errors.Join(failed(reason(err)), e.withdrawUnsafe(ctx, state, state.lastOrders, now, transactions))
	}
	orders = slices.DeleteFunc(slices.Clone(orders), func(o Order) bool { return o.Market != id })
	return e.withdrawUnsafe(ctx, state, orders, now, transactions)
}

// Stop ignores selection, staleness and cooldown. A successful live shutdown
// requires an independent read showing zero orders across the whole account.
func (e *Engine) Stop(ctx context.Context) (StopResult, error) {
	e.work.Lock()
	defer e.work.Unlock()
	result := StopResult{OrdersLeft: -1}
	var last error
	for pass := 0; pass < 3 && ctx.Err() == nil; pass++ {
		orders, err := e.chain.Orders(ctx)
		if err != nil {
			last = failed(reason(err))
			continue
		}
		result.OrdersLeft = len(orders)
		if len(orders) == 0 {
			last = nil
			break
		}
		for _, o := range orders {
			e.log.Info("quoter stop cancel", "mode", e.cfg.Mode, "order", orderText(o))
			if e.cfg.Mode == "live" {
				if err := e.chain.Cancel(ctx, o); err != nil {
					last = failed(reason(err))
					e.record(e.state(o.Market), err, time.Now())
				}
			}
		}
		if e.cfg.Mode == "dry" {
			break
		}
	}
	if orders, err := e.chain.Orders(ctx); err != nil {
		result.OrdersLeft = -1
		last = failed(reason(err))
	} else {
		result.OrdersLeft = len(orders)
		if len(orders) == 0 {
			last = nil
		}
	}
	if result.OrdersLeft != 0 {
		last = errors.Join(last, ErrOrdersRemain)
	}
	e.publish(time.Now())
	e.mu.Lock()
	e.health.Stopped = true
	e.health.OrdersLeft = result.OrdersLeft
	if result.OrdersLeft == 0 {
		for i := range e.health.Markets {
			e.health.Markets[i].Orders = []RestingOrder{}
			e.health.Markets[i].BestBid = ""
			e.health.Markets[i].BestAsk = ""
		}
	}
	e.mu.Unlock()
	e.log.Info("quoter stopped", "mode", e.cfg.Mode, "ordersLeft", result.OrdersLeft)
	return result, last
}

func (e *Engine) Health() Health {
	e.mu.RLock()
	defer e.mu.RUnlock()
	h := e.health
	if h.Guard != nil {
		g := *h.Guard
		g.Held = slices.Clone(g.Held)
		if g.AsOf != nil {
			at := *g.AsOf
			g.AsOf = &at
		}
		if g.LossSince != nil {
			at := *g.LossSince
			g.LossSince = &at
		}
		h.Guard = &g
	}
	h.Markets = slices.Clone(h.Markets)
	for i := range h.Markets {
		h.Markets[i].Orders = slices.Clone(h.Markets[i].Orders)
	}
	return h
}
func (e *Engine) Handler() http.Handler {
	mux := http.NewServeMux()
	handler := func(w http.ResponseWriter, r *http.Request) {
		h := e.Health()
		w.Header().Set("Content-Type", "application/json")
		if r.URL.Path == "/healthz/ready" && (h.Stopped || h.LastRound.IsZero() || time.Since(h.LastRound) > 2*e.cfg.Interval+time.Minute) {
			w.WriteHeader(http.StatusServiceUnavailable)
		}
		_ = json.NewEncoder(w).Encode(h)
	}
	mux.HandleFunc("GET /healthz", handler)
	mux.HandleFunc("GET /healthz/live", handler)
	mux.HandleFunc("GET /healthz/ready", handler)
	return mux
}

// Run checks the stop variable before each round and uses a fresh context for
// cancellation after the signal context has ended. An optional signal predicate
// distinguishes a signal from cancellation caused by the health server.
func (e *Engine) Run(ctx context.Context, stop func() bool, signal ...func() bool) error {
	if e.guard != nil {
		logCtx, stopLog := context.WithCancel(ctx)
		defer stopLog()
		go e.guardLog(logCtx)
	}
	ticker := time.NewTicker(e.cfg.Interval)
	defer ticker.Stop()
	for ctx.Err() == nil && !e.cfg.Stop && (stop == nil || !stop()) {
		if _, err := e.Round(ctx, time.Now().UTC()); err != nil {
			e.log.Warn("quoter round incomplete", "reason", reason(err))
		}
		select {
		case <-ctx.Done():
		case <-ticker.C:
		}
	}
	cleanup, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()
	stopping := e.cfg.Stop || (stop != nil && stop())
	signalled := ctx.Err() != nil
	if len(signal) > 0 {
		signalled = signalled && signal[0]()
	}
	if e.cfg.Handover && signalled && !stopping {
		return e.handover(cleanup)
	}
	_, err := e.Stop(cleanup)
	return err
}

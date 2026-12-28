package quoter

import (
	"context"
	"crypto/sha256"
	"errors"
	"math/big"
	"os"
	"slices"
	"strings"
	"time"

	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-data/internal/config"
	"github.com/ethereum/go-ethereum/common"
)

var errGuardState = errors.New("quoter guard history unavailable")

type HeldMarket struct {
	Market   uint64    `json:"market"`
	Since    time.Time `json:"since"`
	Low      string    `json:"low"`
	LowTime  time.Time `json:"lowTime"`
	High     string    `json:"high"`
	HighTime time.Time `json:"highTime"`
}

type GuardHealth struct {
	Reason              string       `json:"reason"`
	HistoryShort        bool         `json:"historyShort"`
	HistorySeconds      int64        `json:"historySeconds"`
	HistoryStale        bool         `json:"historyStale"`
	HistoryStaleSeconds int64        `json:"historyStaleSeconds"`
	Held                []HeldMarket `json:"held"`
	LossSince           *time.Time   `json:"lossSince,omitempty"`
	Result              string       `json:"result24hUsd"`
	Limit               string       `json:"limitUsd"`
	AsOf                *time.Time   `json:"asOf,omitempty"`
	Unreadable          bool         `json:"unreadable"`
	HistoryUnreadable   bool         `json:"historyUnreadable"`
}

type guard struct {
	cfg                         config.GuardConfig
	owner                       [32]byte
	dir                         *os.File
	state                       guardState
	historyFailed, resultFailed bool
	batch, dirty, busy          bool
	result                      *big.Int
}

func newGuard(chain Chain, q config.QuoterConfig) (*guard, error) {
	if !q.Guard.Enabled() {
		return nil, nil
	}
	if !q.Stop && (len(q.Guard.MarketBPS) > 0 || len(q.Guard.Clear) > 0) {
		ctx, cancel := context.WithTimeout(context.Background(), requestTimeout)
		defer cancel()
		ids, err := chain.ActiveMarkets(ctx)
		if err != nil {
			return nil, errors.New("cannot validate guard market ids")
		}
		for id := range q.Guard.MarketBPS {
			if !slices.Contains(ids, id) {
				return nil, errors.New("unknown PERPS_QUOTER_GUARD_MARKET_BPS market")
			}
		}
		for id := range q.Guard.Clear {
			if !slices.Contains(ids, id) {
				return nil, errors.New("unknown PERPS_QUOTER_GUARD_CLEAR market")
			}
		}
	}
	var account common.Address
	if rpc, ok := chain.(interface{ Account() common.Address }); ok {
		account = rpc.Account()
	}
	return &guard{cfg: q.Guard, owner: sha256.Sum256(append(account.Bytes(), q.Mode...)), historyFailed: true}, nil
}

func usdText(n *big.Int) string {
	if n == nil {
		return ""
	}
	s := new(big.Rat).SetFrac(n, unit).FloatString(18)
	return strings.TrimRight(strings.TrimRight(s, "0"), ".")
}

func (w *marketWindow) held(id uint64) HeldMarket {
	lo, hi := w.Lows[0], w.Highs[0]
	return HeldMarket{id, w.Since, usdText(lo.Index), lo.Time, usdText(hi.Index), hi.Time}
}

func (g *guard) health() *GuardHealth {
	if g == nil {
		return nil
	}
	h := &GuardHealth{Held: []HeldMarket{}, Limit: "0", Unreadable: g.historyFailed || g.resultFailed, HistoryUnreadable: g.historyFailed}
	h.Reason = g.state.Reason
	if current, base := g.state.LastAccount, g.state.History.Base; current != nil && base != nil {
		age := current.Time.Sub(base.Time)
		h.HistorySeconds = int64(age / time.Second)
		h.HistoryShort = g.state.History.Short && age < day
		if age >= day+time.Minute {
			h.HistoryStale = true
			h.HistoryStaleSeconds = int64((age - day) / time.Second)
		}
	}
	if g.cfg.MaxLoss != nil {
		h.Limit = usdText(g.cfg.MaxLoss)
	}
	for id, w := range g.state.Markets {
		if !w.Since.IsZero() {
			h.Held = append(h.Held, w.held(id))
		}
	}
	slices.SortFunc(h.Held, func(a, b HeldMarket) int {
		if a.Market < b.Market {
			return -1
		}
		if a.Market > b.Market {
			return 1
		}
		return 0
	})
	if !g.state.LossSince.IsZero() {
		at := g.state.LossSince
		h.LossSince = &at
	}
	if !h.Unreadable && g.result != nil {
		at := g.state.LastAccount.Time
		h.AsOf = &at
		h.Result = usdText(g.result)
	}
	return h
}

func (e *Engine) reportGuard() {
	e.mu.Lock()
	e.health.Guard = e.guard.health()
	e.mu.Unlock()
}

func (e *Engine) guardLog(ctx context.Context) {
	ticker := time.NewTicker(time.Minute)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			e.log.Info("quoter guard", "guard", e.Health().Guard)
		}
	}
}

type accountReader interface {
	accountResult(context.Context, *accountPoint, time.Duration) (accountPoint, *big.Int, error)
}

type recordReader interface {
	recordResult(context.Context, *guardState, time.Duration) (accountPoint, *big.Int, error)
}

func (e *Engine) startGuard(ctx context.Context, now time.Time) {
	g := e.guard
	g.result = nil
	g.resultFailed = false
	g.historyFailed = g.load() != nil
	if g.historyFailed {
		g.state.Reason = "stateUnavailable"
		e.log.Error("quoter guard history unavailable", "reason", g.state.Reason)
	} else if g.cfg.MaxLoss != nil {
		if !e.readLoss(ctx, now) {
			g.resultFailed = true
			g.state.Reason = "historyUnavailable"
			e.log.Error("quoter guard account unreadable", "reason", g.state.Reason)
		}
		e.persistGuard()
	}
	e.reportGuard()
}

func (e *Engine) readLoss(ctx context.Context, now time.Time) bool {
	g := e.guard
	ctx, cancel := context.WithTimeout(ctx, requestTimeout)
	defer cancel()
	var p accountPoint
	var result *big.Int
	var err error
	next := g.state
	switch reader := e.chain.(type) {
	case recordReader:
		p, result, err = reader.recordResult(ctx, &next, e.cfg.MaxPriceAge)
	case accountReader:
		p, result, err = reader.accountResult(ctx, next.Reset, e.cfg.MaxPriceAge)
	default:
		return false
	}
	at := now.Add(time.Since(e.roundStarted))
	prev := g.state.LastAccount
	if err != nil || result == nil || p.Equity == nil || p.Time.After(at.Add(clockSkew)) || at.Sub(p.Time) > e.cfg.MaxPriceAge || prev != nil && (p.Height < prev.Height || p.Time.Before(prev.Time)) {
		return false
	}
	g.state = next
	g.result = result
	g.state.LastAccount = &p
	g.state.Reason = ""
	if base := g.state.History.Base; base != nil {
		age := p.Time.Sub(base.Time)
		switch {
		case g.state.History.Short && age < time.Hour:
			g.state.Reason = "historyTooShort"
			g.resultFailed = true
		case age >= day+time.Minute:
			limit := g.cfg.HistoryStaleLimit
			if limit == 0 {
				limit = 2 * time.Hour
			}
			g.state.Reason = "historyStale"
			if age-day > limit {
				g.state.Reason = "historyExpired"
				g.resultFailed = true
			}
		}
		if g.state.Reason != "" {
			e.log.Warn("quoter guard history degraded", "reason", g.state.Reason, "historySeconds", int64(age/time.Second))
		}
	}
	if !g.state.LossSince.IsZero() {
		if !g.resultFailed && g.cfg.ClearLoss.Equal(g.state.LossSince) {
			g.state.LossSince = time.Time{}
			g.state.Reset = &p
			if g.state.History.Base != nil {
				g.state.History.advance(&p)
			}
			g.result = new(big.Int)
		}
	} else if result.Cmp(new(big.Int).Neg(g.cfg.MaxLoss)) <= 0 {
		g.state.LossSince = at.UTC()
		e.log.Error("quoter guard loss hold", "reason", "loss", "since", g.state.LossSince, "result24hUsd", usdText(result), "limitUsd", usdText(g.cfg.MaxLoss))
	}
	if !g.state.LossSince.IsZero() && !g.resultFailed {
		g.state.Reason = "loss"
	}
	return true
}

func (e *Engine) persistGuard() {
	if e.guard.batch {
		e.guard.dirty = true
		return
	}
	e.guard.dirty = false
	if e.guard.save() != nil {
		e.guard.historyFailed = true
		e.guard.state.Reason = "stateUnavailable"
		e.log.Error("quoter guard cannot store history", "reason", e.guard.state.Reason)
	}
}

func (e *Engine) guardIndex(s *marketRound, snap Snapshot, at time.Time) {
	g := e.guard
	if g == nil || g.historyFailed || !fresh(snap, at, e.cfg.MaxPriceAge) {
		return
	}
	id := snap.Market.ID
	bps := g.cfg.Threshold(id)
	w := g.state.Markets[id]
	if bps == 0 {
		return
	}
	if w == nil {
		w = &marketWindow{}
		g.state.Markets[id] = w
	}
	p := indexPoint{clone(snap.Price.Index), snap.Price.Time.UTC()}
	if n := len(w.Lows); n > 0 {
		last := w.Lows[n-1]
		if p.Time.Before(last.Time) || snap.Price.BlockTime.Before(w.BlockTime) {
			g.historyFailed = true
			e.log.Error("quoter guard regressed snapshot", "market", id)
			e.reportGuard()
			return
		}
		if !w.Since.IsZero() {
			if !g.cfg.Clear[id].Equal(w.Since) {
				return
			}
			*w = marketWindow{}
			s.anchor = nil
			s.lastIndex = nil
			s.agreeing = 0
		} else if last.Time.Equal(p.Time) && last.Index.Cmp(p.Index) == 0 {
			return
		}
	}
	w.BlockTime = snap.Price.BlockTime.UTC()
	if w.add(p, g.cfg.Window, bps) {
		w.Since = at.UTC()
		e.log.Error("quoter guard market hold", "hold", w.held(id), "index", usdText(p.Index), "timeIndex", p.Time)
	}
	e.persistGuard()
	if !g.batch {
		e.reportGuard()
	}
}

func (g *guard) blocksAll() bool {
	return g != nil && (g.historyFailed || g.resultFailed || !g.state.LossSince.IsZero())
}

func (g *guard) blocked(id uint64) bool {
	if g == nil {
		return false
	}
	w := g.state.Markets[id]
	return g.blocksAll() || w != nil && !w.Since.IsZero()
}

func (e *Engine) guardFresh(at time.Time) bool {
	g := e.guard
	return g == nil || g.cfg.MaxLoss == nil || g.state.LastAccount != nil && at.Sub(g.state.LastAccount.Time) <= e.cfg.MaxPriceAge
}

// Account-wide failures drain on the first round, including unselected
// markets. A missing book leaves the previous confirmed ids as a fallback.
func (e *Engine) drainGuard(ctx context.Context, now time.Time, transactions *int) error {
	defer e.publish(now)
	orders, err := e.chain.Orders(ctx)
	var result error
	if err != nil {
		result = failed(reason(err))
		for _, s := range e.states {
			orders = append(orders, s.lastOrders...)
		}
	} else {
		for _, s := range e.states {
			s.lastOrders = nil
		}
		for _, o := range orders {
			s := e.state(o.Market)
			s.lastOrders = append(s.lastOrders, o)
		}
		for _, s := range e.states {
			s.reportOrders()
			e.prices(s, Snapshot{Price: s.lastPrice, Orders: s.lastOrders}, now)
		}
	}
	for _, o := range orders {
		result = errors.Join(result, e.withdrawUnsafe(ctx, e.state(o.Market), []Order{o}, now, transactions))
	}
	if e.guard.historyFailed || e.guard.resultFailed {
		result = errors.Join(result, errGuardState)
	}
	return result
}

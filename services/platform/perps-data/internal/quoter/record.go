package quoter

import (
	"context"
	"math/big"
	"slices"
	"sort"
	"time"

	"github.com/ethereum/go-ethereum/core/types"
)

const (
	maxGuardBytes = 16 << 20
	maxChanges    = 8192
	maxSamples    = 26*60 + 1
	day           = 24 * time.Hour
)

type flowChange struct {
	Height uint64
	Amount *big.Int
}

// LastAccount is the high-water mark for both samples and log coverage.
// Base survives a gap even if the minute that supplied it rolls off disk.
type lossRecord struct {
	Base    *accountPoint
	Short   bool
	Samples []accountPoint
	Changes []flowChange
}

func validPoint(p *accountPoint) bool {
	return p != nil && p.Height > 0 && !p.Time.IsZero() && p.Equity != nil && p.Flows != nil
}

func (h *lossRecord) valid(last, reset *accountPoint) bool {
	if h.Base == nil {
		// A version-one guard written before sampling has no cumulative flows.
		return len(h.Samples) == 0 && len(h.Changes) == 0 && !h.Short && (last == nil || last.Flows == nil)
	}
	if !validPoint(last) || !validPoint(h.Base) || h.Base.Height > last.Height || h.Base.Time.After(last.Time) || len(h.Samples) == 0 || len(h.Samples) > maxSamples || len(h.Changes) > maxChanges {
		return false
	}
	prev := uint64(0)
	for i, p := range h.Samples {
		if !validPoint(&p) || p.Height <= prev || p.Height > last.Height || p.Time.After(last.Time) || i > 0 && p.Time.Sub(h.Samples[i-1].Time) < time.Minute {
			return false
		}
		prev = p.Height
	}
	prev = h.Base.Height
	for _, c := range h.Changes {
		if c.Height <= prev || c.Height > last.Height || c.Amount == nil {
			return false
		}
		prev = c.Height
	}
	if reset != nil && (!validPoint(reset) || reset.Height > last.Height || reset.Time.After(last.Time)) {
		return false
	}
	return h.sum(last.Height).Cmp(last.Flows) == 0
}

func (h *lossRecord) sum(at uint64) *big.Int {
	total := clone(h.Base.Flows)
	for _, c := range h.Changes {
		if c.Height > at {
			break
		}
		total.Add(total, c.Amount)
	}
	return total
}

func (h *lossRecord) advance(base *accountPoint) {
	h.Base = base
	h.Short = false
	n := sort.Search(len(h.Changes), func(i int) bool { return h.Changes[i].Height > base.Height })
	h.Changes = h.Changes[n:]
}

func (h *lossRecord) sample(p accountPoint) {
	n := len(h.Samples)
	if n == 0 || p.Time.Sub(h.Samples[n-1].Time) >= time.Minute {
		h.Samples = append(h.Samples, p)
	}
	i := 0
	for i < len(h.Samples) && p.Time.Sub(h.Samples[i].Time) > 26*time.Hour {
		i++
	}
	h.Samples = h.Samples[i:]
}

// Prefer a complete day. Retain a short candidate only for an initial start,
// never to bridge missing history or to shorten an existing loss window.
func (r *RPC) bootstrap(ctx context.Context, head *types.Header, cutoff time.Time, maxAge time.Duration, allowShort bool) (lossRecord, error) {
	type option struct {
		reader *RPC
		point  *accountPoint
	}
	var short []option
	scan := func(o option) (lossRecord, error) {
		h := lossRecord{Base: o.point, Short: o.point.Time.After(cutoff)}
		err := o.reader.scanFlows(ctx, &h, o.point.Height, head.Number.Uint64())
		return h, err
	}
	for _, c := range r.sources() {
		reader, p, err := r.candidate(ctx, c, head, cutoff, maxAge)
		if err != nil {
			continue
		}
		o := option{reader, p}
		if p.Time.After(cutoff) {
			if allowShort {
				short = append(short, o)
			}
			continue
		}
		if h, err := scan(o); err == nil {
			return h, nil
		}
	}
	sort.SliceStable(short, func(i, j int) bool { return short[i].point.Height < short[j].point.Height })
	for _, o := range short {
		if h, err := scan(o); err == nil {
			return h, nil
		}
	}
	return lossRecord{}, errGuardState
}

// Only a missing minute at the trailing edge needs historical equity.
// Intermediate cash flows are already on disk, including after handover.
func (r *RPC) roll(ctx context.Context, h *lossRecord, head *types.Header, cutoff time.Time, maxAge time.Duration) {
	i := sort.Search(len(h.Samples), func(i int) bool { return h.Samples[i].Time.After(cutoff) })
	if i > 0 && h.Samples[i-1].Time.After(h.Base.Time) {
		base := h.Samples[i-1]
		h.advance(&base)
	}
	if h.Base.Time.After(cutoff) {
		return
	}
	h.Short = false
	if cutoff.Sub(h.Base.Time) < time.Minute {
		return
	}
	for _, c := range r.sources() {
		_, p, err := r.candidate(ctx, c, head, cutoff, maxAge)
		if err != nil || p.Time.After(cutoff) || p.Height < h.Base.Height {
			continue
		}
		p.Flows = h.sum(p.Height)
		h.advance(p)
		return
	}
}

func (r *RPC) extend(ctx context.Context, h *lossRecord, through uint64, head *types.Header) error {
	to := head.Number.Uint64()
	if through > to {
		return errGuardState
	}
	n := len(h.Changes)
	if r.scanFlows(ctx, h, through, to) == nil {
		return nil
	}
	for _, c := range r.sources() {
		if c == r.client {
			continue
		}
		peer, err := r.historyReader(ctx, c, head)
		if err != nil {
			continue
		}
		h.Changes = h.Changes[:n]
		if peer.scanFlows(ctx, h, through, to) == nil {
			return nil
		}
	}
	return errGuardState
}

func (r *RPC) accountResult(ctx context.Context, reset *accountPoint, maxAge time.Duration) (accountPoint, *big.Int, error) {
	return r.recordResult(ctx, &guardState{Reset: reset}, maxAge)
}

func (r *RPC) recordResult(ctx context.Context, state *guardState, maxAge time.Duration) (accountPoint, *big.Int, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	var p accountPoint
	if err := r.settle(ctx); err != nil {
		return p, nil, err
	}
	readHead := func() (*types.Header, error) {
		head, err := r.client.HeaderByNumber(ctx, nil)
		if err != nil || head.Number == nil || !head.Number.IsUint64() || head.Number.Sign() == 0 || head.Time < 86400 {
			return nil, errGuardState
		}
		p.Height = head.Number.Uint64()
		p.Time = time.Unix(int64(head.Time), 0).UTC()
		return head, nil
	}
	started := time.Now()
	head, err := readHead()
	if err != nil {
		return p, nil, err
	}
	cutoff := p.Time.Add(-day)
	h := state.History
	h.Changes = slices.Clone(h.Changes)
	last := state.LastAccount
	reset := state.Reset
	if last != nil && (p.Height < last.Height || p.Time.Before(last.Time)) {
		return p, nil, errGuardState
	}
	cold := h.Base == nil
	if cold {
		if reset != nil && reset.Time.After(cutoff) {
			if reset.Height > p.Height || reset.Time.After(p.Time) || reset.Equity == nil {
				return p, nil, errGuardState
			}
			base := *reset
			if base.Flows == nil {
				base.Flows = new(big.Int)
			}
			h.Base = &base
			reset = &base
			err = r.extend(ctx, &h, base.Height, head)
		} else {
			h, err = r.bootstrap(ctx, head, cutoff, maxAge, last == nil)
			reset = nil
		}
	} else {
		err = r.extend(ctx, &h, last.Height, head)
	}
	if err != nil {
		return p, nil, errGuardState
	}
	if !cold && (reset == nil || !reset.Time.After(cutoff)) {
		r.roll(ctx, &h, head, cutoff, maxAge)
		reset = nil
	}
	// A cold scan can outlive the price freshness bound. Pin a fresh live
	// head and include the tail before reading current equity.
	if cold || time.Since(started) > maxAge/2 {
		through := p
		head, err = readHead()
		if err != nil || p.Time.Before(through.Time) || r.extend(ctx, &h, through.Height, head) != nil {
			return p, nil, errGuardState
		}
	}
	p.Equity, err = r.indexEquity(ctx, head, maxAge)
	if err != nil {
		return p, nil, err
	}
	p.Flows = h.sum(p.Height)
	h.sample(p)
	base := h.Base
	if reset != nil {
		base = reset
	}
	result := new(big.Int).Sub(p.Equity, base.Equity)
	result.Sub(result, new(big.Int).Sub(p.Flows, base.Flows))
	state.History = h
	state.Reset = reset
	return p, result, nil
}

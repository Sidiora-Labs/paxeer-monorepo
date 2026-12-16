package controls

import (
	"fmt"
	"math/big"
	"slices"
	"strings"
	"time"

	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/contract"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/risk"
)

func usd(a Amount) string {
	return strings.TrimRight(strings.TrimRight(new(big.Rat).SetFrac(a.Raw(), big.NewInt(contract.Scale)).FloatString(18), "0"), ".")
}

type score struct {
	last                              Health
	gap, maximum, up, excluded, known int64
	depth                             [5]Amount
	independent                       Amount
	cancels                           []int64
}

func (s *score) interval(start, end int64) {
	h := s.last
	from := max(start, h.AtMS)
	if from >= end {
		return
	}
	span := end - from
	valid := max(int64(0), min(end, h.UntilMS)-from)
	s.known += valid
	if h.Excluded {
		s.excluded += valid
	}
	if h.Ready && !h.Excluded && valid > 0 {
		s.up += valid
		s.gap = 0
		span -= valid
	}
	s.gap += span
	s.maximum = max(s.maximum, s.gap)
	if h.Ready {
		for i := range bands {
			weak := h.Bid[i]
			if weak.Raw().Cmp(h.Ask[i].Raw()) > 0 {
				weak = h.Ask[i]
			}
			s.depth[i] = sum(s.depth[i], mul(weak, risk.Raw(big.NewInt(valid))))
		}
	}
	s.independent = sum(s.independent, mul(h.IndependentDepth, risk.Raw(big.NewInt(valid))))
}

type incident struct {
	when, end          int64
	scope, action, why string
}

// Page replays the complete audit to preserve latches across midnight.
// Missing intervals earn no service. The short sample lease prevents a
// final healthy frame from being extrapolated across a stalled process.
func Page(path, day string, c Config) (string, error) {
	date, err := time.Parse(time.DateOnly, day)
	if err != nil || !c.Valid() {
		return "", ErrUnsafe
	}
	start, end := date.UnixMilli(), date.AddDate(0, 0, 1).UnixMilli()
	scores := map[int]*score{}
	for _, id := range c.Markets {
		scores[id] = &score{}
	}
	var items []*incident
	var lines []string
	active := map[string]*incident{}
	trip := func(ms int64, scope, action, why string) {
		key := scope + "/" + action + "/" + why
		if active[key] != nil {
			return
		}
		v := &incident{ms, end, scope, action, why}
		active[key] = v
		items = append(items, v)
	}
	var bridge *Bridge
	var proof *Proof
	type request struct {
		at     int64
		market int
	}
	requested := map[string]request{}
	var worst, budget, headroom Amount
	var observed bool
	var failures []string
	var volume Amount
	var configHash string
	err = replay(path, func(e event) error {
		if configHash == "" {
			configHash = digest(c)
		}
		if e.OldHash != configHash {
			return ErrUnsafe
		}
		configHash = e.NewHash
		if e.Ledger != nil && e.Ledger.Day == day {
			b := Reconcile(*e.Ledger)
			if digest(b) != digest(e.Bridge) {
				return ErrUnsafe
			}
			bridge = &b
			if b.Stop {
				trip(min(end, e.MS), "account", "stop", b.Gap)
			}
		}
		if e.MS >= end {
			return nil
		}
		if e.Bridge != nil && e.Bridge.Stop {
			trip(e.MS, "account", "stop", e.Bridge.Gap)
		}
		if e.Kind == "recovery" {
			trip(e.MS, "account", "stop", e.Reason)
		}
		if e.Command != nil || e.Kind == "recovery" || e.Bridge != nil && e.Bridge.Stop {
			for _, s := range scores {
				s.last.UntilMS = min(s.last.UntilMS, e.MS)
			}
		}
		if e.Command != nil {
			q := *e.Command
			switch q.Kind {
			case "resume":
				for _, v := range active {
					v.end = e.MS
				}
				clear(active)
			case "pull":
				trip(e.MS, contract.Seed()[q.Market].Symbol, "pull", q.Reason+" by "+q.Person)
			case "set":
				c, _ = c.change(q.Name, q.Value)
			default:
				trip(e.MS, "account", q.Kind, q.Reason+" by "+q.Person)
			}
			if e.MS >= start && (q.Kind == "set" || q.Kind == "resume") {
				lines = append(lines, fmt.Sprintf("%s %s %s by %s (%s)", stamp(e.MS), q.ID, q.Kind, q.Person, q.Reason))
			}
		}
		if e.Proof != nil {
			proof = e.Proof
			if proof.Digest != "" && proof.Next != "repeat read" {
				for id, when := range requested {
					if !slices.ContainsFunc(proof.Orders, func(o Survivor) bool { return o.ID == id }) {
						if s := scores[when.market]; s != nil && e.MS >= start {
							s.cancels = append(s.cancels, e.MS-when.at)
						}
						delete(requested, id)
					}
				}
				for _, o := range proof.Orders {
					if o.ID == proof.CancelID {
						requested[o.ID] = request{e.MS, int(o.Market)}
					}
				}
			}
			if e.MS >= start {
				lines = append(lines, fmt.Sprintf("%s residual count %d, pending %d, %s", stamp(e.MS), proof.Count, proof.Pending, proof.Next))
			}
		}
		for _, h := range e.Health {
			s := scores[h.Market]
			if s == nil {
				return ErrUnsafe
			}
			s.interval(start, e.MS)
			symbol := contract.Seed()[h.Market].Symbol
			for _, why := range h.Causes {
				if why != "latched" {
					trip(e.MS, symbol, h.Action, why)
				}
			}
			if e.MS >= start {
				for _, rule := range h.Limits {
					if !slices.Contains(s.last.Limits, rule) {
						lines = append(lines, stamp(e.MS)+" "+symbol+" limit "+rule)
					}
				}
				if !observed || h.Loss.Raw().Cmp(worst.Raw()) > 0 {
					worst = h.Loss
					budget = h.Budget
				}
				if !observed || h.Headroom.Raw().Cmp(headroom.Raw()) < 0 {
					headroom = h.Headroom
				}
				observed = true
				for _, f := range h.StressFailures {
					if !slices.Contains(failures, f) {
						failures = append(failures, f)
					}
				}
			}
			s.last = h
		}
		return nil
	})
	if err != nil {
		return "", err
	}
	var out strings.Builder
	print := func(format string, args ...any) { fmt.Fprintf(&out, format+"\n", args...) }
	print("# House liquidity | %s UTC\n", day)
	status := "No active latch"
	if len(active) > 0 {
		status = "Restricted, review before reset"
	}
	for _, v := range active {
		if v.action == "stop" {
			status = "STOP, reconcile and review before reset"
		}
	}
	print("**%s**. Worst observed loss $%s against $%s.\n", status, usd(worst), usd(budget))
	if proof != nil {
		print("Last drain read at %s UTC with %d orders and %d pending (%s).", stamp(proof.TimeMS), proof.Count, proof.Pending, proof.Next)
		var ids []uint64
		for id := range proof.Positions {
			ids = append(ids, id)
		}
		slices.Sort(ids)
		for _, id := range ids {
			symbol := fmt.Sprint(id)
			if id < uint64(len(contract.Seed())) {
				symbol = contract.Seed()[id].Symbol
			}
			print("Inventory still open. %s %s base.", symbol, usd(proof.Positions[id]))
		}
		for _, o := range proof.Orders {
			print("Unresolved order %s on market %d, %s base.", o.ID, o.Market, usd(o.Remaining))
		}
		print("")
	} else {
		print("No independent drain proof.\n")
	}
	print("Two-sided uptime in ms. Depth is time-weighted weaker-side USD / target at 10, 25, 50, 100 and 200 bp from fair. Unknown time earns zero.\n")
	print("|Market|Scheduled|Eligible|Max gap ms|Depth|Independent USD|p99 removal ms|Fills|Inventory USD|Execution less fees USD|Missing ms|")
	print("|---|---|---|---|---|---|---|---|---|---|---|")
	gaps := false
	for _, id := range c.Markets {
		s := scores[id]
		s.interval(start, end)
		total := end - start
		gaps = gaps || s.known < total
		avg := func(x Amount) string { return usd(risk.Raw(new(big.Int).Quo(x.Raw(), big.NewInt(total)))) }
		targets := [5]int64{}
		switch risk.Defaults().Tier[id] {
		case risk.Major:
			targets = [5]int64{100, 200, 300, 400, 500}
		case risk.Alt:
			targets = [5]int64{0, 50, 100, 150, 200}
		case risk.Session:
			targets = [5]int64{0, 30, 60, 100, 150}
		case risk.Tail:
			targets = [5]int64{0, 0, 20, 20, 20}
		}
		var depth []string
		for i, n := range targets {
			depth = append(depth, avg(s.depth[i])+"/"+usd(risk.Raw(new(big.Int).Quo(mul(risk.Units(n), risk.Raw(big.NewInt(c.ScaleBP))).Raw(), big.NewInt(10000)))))
		}
		var a Attribution
		if bridge != nil {
			a = bridge.Markets[id]
			volume = sum(volume, a.Volume)
		}
		p99 := "unknown"
		if n := len(s.cancels); n > 0 {
			slices.Sort(s.cancels)
			p99 = fmt.Sprint(s.cancels[(99*n-1)/100])
		}
		print("|%s|%d/%d|%d/%d|%d|%s|%s|%s|%d|%s|%s|%d|", contract.Seed()[id].Symbol, s.up, total, s.up, total-s.excluded, s.maximum, strings.Join(depth, ", "), avg(s.independent), p99, a.Fills, usd(a.Inventory), usd(sum(a.Spread, neg(a.Fees))), total-s.known)
	}
	print("\n## Equity bridge (USD)\n")
	if b := bridge; b != nil {
		print("Opening %s + realised spread %s + inventory %s - fees %s + funding %s + mark basis change %s + transfers %s + collateral %s - deficit change %s + documented rounding %s + residue %s = closing %s.", usd(b.Opening), usd(b.Spread), usd(b.Inventory), usd(b.Fees), usd(b.Funding), usd(b.Basis), usd(b.Transfers), usd(b.Collateral), usd(b.Deficit), usd(b.Rounding), usd(b.Residue), usd(b.Closing))
		print("Residue bound 0 raw USD. External gas %s, hedge %s, economic net %s.", usd(b.Gas), usd(b.Hedge), usd(b.Net))
		if b.Gap != "" {
			print("%s", b.Gap)
		}
		if volume.Raw().Sign() > 0 {
			print("Fees plus gas per filled dollar %s.", new(big.Rat).SetFrac(sum(b.Fees, b.Gas).Raw(), volume.Raw()).RatString())
		}
	} else {
		print("Missing ledger. Reconcile before release.")
	}
	print("Minimum observed headroom $%s. Stress failures %v.\n", usd(headroom), failures)
	print("## Controls and limits\n")
	for _, v := range items {
		if v.end < start {
			continue
		}
		print("- %s %s %s, %s, %d ms", stamp(max(start, v.when)), v.scope, v.action, v.why, v.end-max(start, v.when))
	}
	for _, line := range lines {
		print("- %s", line)
	}
	gates := []string{}
	if proof != nil && len(proof.Positions) > 0 {
		gates = append(gates, "inventory requires review")
	}
	if gaps {
		gates = append(gates, "incomplete service evidence")
	}
	if bridge == nil || bridge.Stop {
		gates = append(gates, "ledger")
	}
	if len(active) > 0 {
		gates = append(gates, "active latch")
	}
	if len(failures) > 0 {
		gates = append(gates, "stress")
	}
	if proof == nil || !proof.Clear {
		gates = append(gates, "residuals unverified")
	}
	if len(gates) > 0 {
		print("\n**Disable** until cleared. Failed gates include %s.", strings.Join(gates, ", "))
	} else {
		print("\n**Hold** pending independent rollout evidence.")
	}
	return out.String(), nil
}
func stamp(ms int64) string { return time.UnixMilli(ms).UTC().Format("15:04:05.000") }

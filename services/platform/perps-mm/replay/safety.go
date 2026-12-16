package replay

// Incidents are externally supplied facts. Report policy consequences without
// constructing orders, guessing a safe predecessor, or implementing risk.
type Incident struct {
	AtMS                                          int64
	SafetyTrip, LedgerGap, Unresolved, FailedGate bool
	Reason                                        string
}
type Action struct {
	AtMS             int64
	Decision, Reason string
}

// Review records the earliest mandatory action. A missed proof or a safety
// incident preempts quality timers. No output grants authority to trade.
func (f Frozen) Review(o Report, safetyProven bool, incidents []Incident) Action {
	start := f.m.Test.Start
	if !safetyProven || o.ManifestHash != f.Hash() {
		return Action{start, "pull", "missing safety proof or plan mismatch"}
	}
	if len(o.Differences) > 0 || o.Pending > 0 {
		return Action{start, "pull", "ledger difference or unresolved intent"}
	}
	next := Action{f.m.Test.End, "hold", "separate review required"}
	consider := func(at int64, action, reason string) {
		if at < next.AtMS || at == next.AtMS && (action == "pull" || next.Decision == "hold") {
			next = Action{at, action, reason}
		}
	}
	for _, x := range incidents {
		if x.AtMS < start || x.AtMS >= f.m.Test.End {
			continue
		}
		if x.SafetyTrip || x.LedgerGap || x.Unresolved {
			consider(x.AtMS, "pull", x.Reason)
		} else if x.FailedGate {
			consider(x.AtMS, "freeze", x.Reason)
		}
	}
	for _, p := range o.Points {
		if p.MS >= start && p.MS < f.m.Test.End && !p.Valid && !contains(f.m.Closed, p.MS) {
			consider(p.MS, "pull", "invalid state")
		}
	}
	if f.m.Stage == "hold" {
		for _, x := range o.Fills {
			if x.TimeMS >= start && x.TimeMS < f.m.Test.End {
				consider(x.TimeMS, "pull", "hold-only first fill")
			}
		}
	}
	for _, w := range o.Windows {
		if w.Action != "" && w.Action != "partial" {
			consider(w.Start+quarter, w.Action, "two consecutive failed quality windows")
		}
	}
	return next
}

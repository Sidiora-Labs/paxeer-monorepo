package risk

// Persist one lock per (market, cause, side) across restarts and UTC rolls.
type Lock struct {
	Market                            int // -1 for account
	Rule                              Rule
	SinceMS, LastMS                   int64
	TechnicalReset, WindDown, Retired bool
	RestartBP                         int64
}
type Review struct {
	OldHash, NewHash, Reason, Evidence, Rollback string
	ExpiresMS                                    int64
	Owner, Tested, Reset                         bool
}

func (r Review) approved(now int64) bool {
	return r.ExpiresMS > now && r.Owner && r.Tested && r.OldHash != "" && r.NewHash != "" && r.Reason != "" && r.Evidence != "" && r.Rollback != ""
}

type Metric struct {
	Value, Warning Amount
	Distance       bool
}
type Clearance struct {
	NowMS                                                                                              int64
	Continuous, Warm, Reconciled, Cancels, Writer, Nonce, Acks, Clocks, Sessions, Incident, CauseClear bool
	Permanent, ExitUnavailable, Flat, Terminal                                                         bool
	Metrics                                                                                            []Metric
	Review                                                                                             Review
}

// Recover consumes affirmative evidence for this cause only. No account,
// P&L anchor or other lock can be changed by a reset.
func Recover(c Config, l Lock, h Clearance) Lock {
	if l.Retired || l.Rule.Action == Normal {
		return l
	}
	if !c.Valid() || h.NowMS <= 0 || h.NowMS < l.LastMS {
		l.SinceMS = 0
		return l
	}
	l.LastMS = h.NowMS
	healthy := h.Continuous && h.Warm && h.Reconciled && h.Cancels && h.Writer && h.Nonce && h.Acks && h.Clocks && h.Sessions && h.Incident
	if l.WindDown || h.Permanent || h.ExitUnavailable {
		l.WindDown = true
		l.Rule.Action = Stop
		l.SinceMS = 0
		l.Retired = healthy && h.Flat && h.Terminal && h.Review.approved(h.NowMS)
		return l
	}
	below := h.CauseClear
	for _, m := range h.Metrics {
		if m.Warning.sign() <= 0 {
			below = false
			continue
		}
		if m.Distance {
			below = below && m.Value.mul(integer(c.RecoveryBP)).cmp(m.Warning.mul(integer(10000))) > 0
		} else {
			below = below && !reaches(m.Value, m.Warning, c.RecoveryBP)
		}
	}
	hard := l.Rule.Action == Stop
	if !healthy || !below && !hard {
		l.SinceMS = 0
		return l
	}
	if l.SinceMS == 0 {
		l.SinceMS = h.NowMS
	}
	if hard {
		if !l.TechnicalReset && h.NowMS-l.SinceMS >= c.ResetMS && h.Review.approved(h.NowMS) && h.Review.Reset {
			l.TechnicalReset = true
			l.SinceMS = h.NowMS
		}
		if !below || !l.TechnicalReset {
			if l.TechnicalReset {
				l.SinceMS = 0
			}
			return l
		}
	}
	if h.NowMS-l.SinceMS < c.ResumeMS {
		return l
	}
	l.SinceMS = 0
	l.Rule.Action--
	if l.Rule.Action < OneSide {
		l.Rule.BlockBuy = false
		l.Rule.BlockSell = false
	}
	if l.Rule.Action == OneSide && !l.Rule.BlockBuy && !l.Rule.BlockSell {
		// No directional evidence for a side. Retain the no-additions mask.
		l.Rule.BlockBuy = true
		l.Rule.BlockSell = true
	}
	if l.Rule.Action == Normal {
		l.RestartBP = c.RestartBP
	}
	return l
}

// Capture retains each active cause independently. Call after recovery on
// every wake. Only current observations can restart a cleared dwell timer.
func Capture(c Config, f Frame, p Portfolio) []Lock {
	locks := append([]Lock(nil), f.Locks...)
	f.Locks = nil
	observed := Controls(c, f, p)
	for _, m := range f.Markets {
		for _, rule := range observed[m.ID].Rules {
			if rule.Action == Normal {
				continue
			}
			found := false
			for i := range locks {
				l := &locks[i]
				if l.Market != m.ID || l.Rule.Reason != rule.Reason || l.Rule.BlockBuy != rule.BlockBuy || l.Rule.BlockSell != rule.BlockSell {
					continue
				}
				found = true
				if rule.Action >= l.Rule.Action {
					if l.Rule.Action != Stop || rule.Action > l.Rule.Action {
						l.SinceMS = 0
						l.TechnicalReset = false
					}
					l.Rule = rule
				}
				break
			}
			if !found {
				locks = append(locks, Lock{Market: m.ID, Rule: rule})
			}
		}
	}
	return locks
}

// CarryForward applies the previous checkpoint before reducing the next
// frame. The caller persists this state atomically with the frame version.
// A reviewed new UTC day may raise C. Only a new enrollment can raise units.
func CarryForward(previous Frame, p Portfolio, next Frame, reviewedDay bool, enrolled map[int]bool) (Frame, error) {
	if next.NowMS < previous.NowMS || next.Height < previous.Height || next.Epoch == "" {
		return Frame{}, ErrFrame
	}
	next.Markets = append([]Market(nil), next.Markets...)
	a := &next.Account
	old := previous.Account
	a.Inception, a.Original = old.Inception, old.Original
	a.Peak = hi(a.Peak, old.Peak, old.Economic, a.Economic)
	const dayMS = 86400000
	if previous.NowMS/dayMS == next.NowMS/dayMS {
		a.DayOpen, a.UTC = old.DayOpen, old.UTC
		a.DayMinimum = lo(a.DayMinimum, p.C)
	} else if !reviewedDay {
		a.DayMinimum = lo(a.DayMinimum, p.C)
	}
	for i, m := range next.Markets {
		if enrolled[m.ID] {
			continue
		}
		x, ok := p.Markets[m.ID]
		if !ok {
			return Frame{}, ErrFrame
		}
		next.Markets[i].FrozenUnits = lo(m.FrozenUnits, x.Units)
		before, _ := previous.market(m.ID)
		if m.Trial.ID != "" && m.Trial.ID == before.Trial.ID {
			t := &next.Markets[i].Trial
			t.SpentBuy = t.SpentBuy || before.Trial.SpentBuy || x.Buy.sign() > 0
			t.SpentSell = t.SpentSell || before.Trial.SpentSell || x.Sell.sign() > 0
			t.Fill = t.Fill || before.Trial.Fill || m.q().sign() != 0
			t.Failed = t.Failed || before.Trial.Failed
			t.Safety = t.Safety || before.Trial.Safety
			t.RenewalMS = min(t.RenewalMS, before.Trial.RenewalMS)
		}
	}
	for id, x := range p.Markets {
		if _, ok := next.market(id); !ok && (x.Q.sign() != 0 || len(x.Orders) != 0) {
			return Frame{}, ErrFrame
		}
	}
	next.Locks = append([]Lock(nil), previous.Locks...)
	return next, nil
}

package risk

import "errors"

// PilotAdmission checks all remaining orders plus the proposed addition.
// The position limit is directional per market, margin is account-wide.
func PilotAdmission(p Portfolio, equity, limit Amount) error {
	if p.Keeper.cmp(equity) != 0 || p.IM.cmp(p.E) >= 0 || p.IM.cmp(p.C) >= 0 {
		return errors.New("equity or margin veto")
	}
	for _, x := range p.Markets {
		if x.TierInvalid || x.Shocked.Gross().cmp(limit) > 0 {
			return errors.New("position or leverage veto")
		}
	}
	return nil
}

package replay

import (
	"fmt"
	"reflect"
	"slices"

	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/sim"
)

// Bind literal cancel/execute IDs to their original placement. An omitted
// house request can shift every ID allocated afterwards. The simulator
// rebinds account-scoped labels on successful placement, or refuses ID 0.
func relabel(s sim.Scenario, placements []sim.Receipt) ([]sim.Block, error) {
	blocks := slices.Clone(s.Blocks)
	targets := map[string]bool{}
	used := map[string]bool{}
	for i, b := range blocks {
		blocks[i].Calls = slices.Clone(b.Calls)
		for _, c := range b.Calls {
			if c.Account == "house" {
				continue
			}
			used[c.Label] = true
			if c.ID != "" {
				targets[c.ID] = true
			}
		}
	}
	if len(targets) == 0 {
		return blocks, nil
	}
	labels := map[[2]string]string{}
	for _, rc := range placements {
		if !targets[rc.OrderID] {
			continue
		}
		label := rc.Call.Label
		if label == "" {
			label = "replay/" + rc.OrderID
			for used[label] {
				label += "/"
			}
			used[label] = true
			b := &blocks[rc.Sent-1]
			j := slices.IndexFunc(b.Calls, func(c sim.Call) bool { return reflect.DeepEqual(c, rc.Call) })
			if j < 0 {
				return nil, fmt.Errorf("unmatched placement %s", rc.OrderID)
			}
			b.Calls[j].Label = label
		}
		labels[[2]string{rc.Call.Account, rc.OrderID}] = label
	}
	for _, b := range blocks {
		for i := range b.Calls {
			c := &b.Calls[i]
			if c.Account == "house" || c.ID == "" {
				continue
			}
			label := labels[[2]string{c.Account, c.ID}]
			if label == "" || c.Op != "cancel" && c.Op != "execute" {
				return nil, fmt.Errorf("unresolved external %s target %s", c.Op, c.ID)
			}
			c.Label, c.ID = label, ""
		}
	}
	return blocks, nil
}

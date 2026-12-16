package app

import (
	"encoding/json"
	"fmt"
	"io"
	"strings"

	pricefeedtypes "github.com/Sidiora-Labs/Paxeer-X-Network/modules/pricefeed/types"
	"github.com/Sidiora-Labs/Paxeer-X-Network/precompiles"
	sdk "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/types"
	"github.com/Sidiora-Labs/Paxeer-X-Network/sdk/types/module"
	upgradetypes "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/x/upgrade/types"
)

const GOAL2_PLAN_NAME = precompiles.GOAL2_PLAN_NAME

// Empty info and an empty object leave first-in-block aggregation disabled.
// Reject duplicate and unknown fields so every signer approves one meaning.
func goal2FirstInBlock(info string) (bool, error) {
	if strings.TrimSpace(info) == "" {
		return false, nil
	}
	d := json.NewDecoder(strings.NewReader(info))
	token, err := d.Token()
	if err != nil || token != json.Delim('{') {
		return false, fmt.Errorf("goal-2 plan info must be an object")
	}
	seen, enabled := false, false
	for d.More() {
		key, err := d.Token()
		if err != nil || key != "first_in_block" || seen {
			return false, fmt.Errorf("goal-2 plan info requires a unique first_in_block field")
		}
		seen = true
		value, err := d.Token()
		var ok bool
		enabled, ok = value.(bool)
		if err != nil || !ok {
			return false, fmt.Errorf("goal-2 first_in_block must be a boolean")
		}
	}
	if _, err := d.Token(); err != nil {
		return false, fmt.Errorf("goal-2 plan info: %w", err)
	}
	if _, err := d.Token(); err != io.EOF {
		return false, fmt.Errorf("goal-2 plan info has trailing data")
	}
	return enabled, nil
}

func (app *App) runGoal2Upgrade(ctx sdk.Context, plan upgradetypes.Plan, fromVM module.VersionMap) (module.VersionMap, error) {
	if plan.Name != GOAL2_PLAN_NAME || plan.Height <= 0 || plan.Height != ctx.BlockHeight() {
		return nil, fmt.Errorf("goal-2 plan requires matching name and block height")
	}
	open, err := goal2FirstInBlock(plan.Info)
	if err != nil {
		return nil, err
	}
	app.PricefeedKeeper.SetGoal2Flags(ctx, pricefeedtypes.Goal2Flags{V2Live: true, OpenAggregationLive: open})
	app.RefreshPrecompiles(ctx)
	return fromVM, nil
}

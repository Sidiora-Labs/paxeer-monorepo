package app

import (
	"fmt"

	"github.com/Sidiora-Labs/Paxeer-X-Network/precompiles/perps"
	sdk "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/types"
	"github.com/Sidiora-Labs/Paxeer-X-Network/sdk/types/module"
	upgradetypes "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/x/upgrade/types"
	"github.com/ethereum/go-ethereum/common"
)

const PerpsPullUpgrade = perps.PullUpgrade

func (app *App) runPerpsPullUpgrade(ctx sdk.Context, plan upgradetypes.Plan, from module.VersionMap) (module.VersionMap, error) {
	if plan.Height != ctx.BlockHeight() || !app.v6120LiveInState(ctx) || from["perps"] != 1 || app.UpgradeKeeper.GetDoneHeight(ctx, V6120Upgrade) >= plan.Height || app.PerpsKeeper.PullEnabled(ctx) {
		return nil, fmt.Errorf("%s requires initialized V1 perps at a later plan height", PerpsPullUpgrade)
	}
	app.PerpsKeeper.EnablePull(ctx)
	return from, nil
}

func (app *App) installVenueSet(xweb, live bool) {
	set := v6120PrecompileSet(app.customPrecompiles, app.v6120Next, xweb, live)
	addr := common.HexToAddress(perps.PerpsAddress)
	if live && app.perpsV2 != nil && set[addr] != nil {
		set[addr][PerpsPullUpgrade] = app.perpsV2
	}
	app.EvmKeeper.SetCustomPrecompiles(set, LatestUpgrade)
}

func (app *App) exchangeVersion(ctx sdk.Context) (common.Address, string) {
	addr := common.HexToAddress(perps.PerpsAddress)
	if !app.v6120Live {
		return addr, ActivationUpgrade
	}
	h := ctx.BlockHeight()
	v1 := app.UpgradeKeeper.GetDoneHeight(ctx, V6120Upgrade)
	if v1 > h || (v1 == 0 && !app.v6120LiveInState(ctx)) {
		return addr, ActivationUpgrade
	}
	done := app.UpgradeKeeper.GetDoneHeight(ctx, PerpsPullUpgrade)
	if (done > 0 && h >= done) || (done == 0 && app.PerpsKeeper.PullEnabled(ctx)) {
		return addr, PerpsPullUpgrade
	}
	// Initialized V1 genesis has no fork record. Preserve its historical alias.
	if v1 == 0 {
		return addr, LatestUpgrade
	}
	return addr, V6120Upgrade
}

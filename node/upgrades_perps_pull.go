package app

import (
	"fmt"
	"maps"

	perps "github.com/Sidiora-Labs/Paxeer-X-Network/modules/perps"
	"github.com/Sidiora-Labs/Paxeer-X-Network/modules/perps/types"
	venue "github.com/Sidiora-Labs/Paxeer-X-Network/precompiles/perps"
	sdk "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/types"
	"github.com/Sidiora-Labs/Paxeer-X-Network/sdk/types/module"
	upgradetypes "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/x/upgrade/types"
	"github.com/ethereum/go-ethereum/common"
)

// Scheduled SDK plan only. No disk plan activation and no new store.
const PerpsV2Upgrade = "v7.2.0"

func (app *App) runPerpsV2Upgrade(ctx sdk.Context, plan upgradetypes.Plan, from module.VersionMap) (module.VersionMap, error) {
	if plan.Height != ctx.BlockHeight() || from[types.ModuleName] != 1 ||
		!app.v6120LiveInState(ctx) || app.PerpsKeeper.PullEnabled(ctx) || app.UpgradeKeeper.GetDoneHeight(ctx, V6120Upgrade) >= plan.Height || app.PerpsKeeper.QuoteRules(ctx) {
		return nil, fmt.Errorf("%s requires active perps V1 at scheduled height", PerpsV2Upgrade)
	}
	target := module.NewManager(perps.QuoteModule{AppModule: perps.NewAppModule(app.PerpsKeeper)})
	c, write := ctx.CacheContext()
	updated, err := target.RunMigrations(c, app.configurator, from)
	if err != nil {
		return nil, err
	}
	result := maps.Clone(from)
	result[types.ModuleName] = updated[types.ModuleName]
	write()
	return result, nil
}

func (app *App) installVenueSet(xweb, live bool) {
	set := v6120PrecompileSet(app.customPrecompiles, app.v6120Next, xweb, live)
	addr := common.HexToAddress(venue.PerpsAddress)
	if live && app.perpsV2 != nil && set[addr] != nil {
		set[addr][PerpsV2Upgrade] = app.perpsV2
	}
	app.EvmKeeper.SetCustomPrecompiles(set, LatestUpgrade)
}

func (app *App) exchangeVersion(ctx sdk.Context) (common.Address, string) {
	addr := common.HexToAddress(venue.PerpsAddress)
	if !app.v6120Live {
		return addr, ActivationUpgrade
	}
	h := ctx.BlockHeight()
	v1 := app.UpgradeKeeper.GetDoneHeight(ctx, V6120Upgrade)
	if v1 > h || (v1 == 0 && !app.v6120LiveInState(ctx)) {
		return addr, ActivationUpgrade
	}
	done := app.UpgradeKeeper.GetDoneHeight(ctx, PerpsV2Upgrade)
	if (done > 0 && h >= done) || (done == 0 && app.PerpsKeeper.QuoteRules(ctx) && app.PerpsKeeper.PullEnabled(ctx)) {
		return addr, PerpsV2Upgrade
	}
	// Initialized V1 genesis has no fork record. Preserve its historical alias.
	if v1 == 0 {
		return addr, LatestUpgrade
	}
	return addr, V6120Upgrade
}

func (app *App) beginQuotes(ctx sdk.Context) {
	// Check the authenticated layer even if a prior speculative open reset
	// the installed table. A missing hook or stale table is a block failure.
	if !app.v6120Live {
		if app.UpgradeKeeper.IsUpgradeActiveAtHeight(ctx, PerpsV2Upgrade, ctx.BlockHeight()) {
			panic("missing V2 venue")
		}
		return
	}
	_, version := app.exchangeVersion(ctx)
	active := version == PerpsV2Upgrade
	if active != app.PerpsKeeper.QuoteRules(ctx) || active != app.PerpsKeeper.PullEnabled(ctx) {
		panic("inconsistent quote lease activation")
	}
	if active {
		if err := app.PerpsKeeper.BeginQuotes(ctx); err != nil {
			panic(err)
		}
	}
}

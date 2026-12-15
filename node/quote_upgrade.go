package app

import (
	"fmt"
	"maps"

	perps "github.com/Sidiora-Labs/Paxeer-X-Network/modules/perps"
	"github.com/Sidiora-Labs/Paxeer-X-Network/modules/perps/types"
	perpsprecompile "github.com/Sidiora-Labs/Paxeer-X-Network/precompiles/perps"
	sdk "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/types"
	"github.com/Sidiora-Labs/Paxeer-X-Network/sdk/types/module"
	upgradetypes "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/x/upgrade/types"
	"github.com/ethereum/go-ethereum/common"
)

// Scheduled SDK plan only. No disk plan activation and no new store.
const QuoteLeaseUpgrade = "v7.2.0"

func (app *App) runQuoteUpgrade(ctx sdk.Context, plan upgradetypes.Plan, from module.VersionMap) (module.VersionMap, error) {
	if plan.Height != ctx.BlockHeight() || from[types.ModuleName] != 1 ||
		!app.v6120LiveInState(ctx) || app.PerpsKeeper.QuoteRules(ctx) {
		return nil, fmt.Errorf("%s requires active perps V1 at scheduled height", QuoteLeaseUpgrade)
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

var quoteVenue = common.HexToAddress(perpsprecompile.PerpsAddress)

// Resolve from this context even when the installed table came from a newer
// head. A genesis with no plan history must carry explicit V2 state.
func (app *App) venueVersion(ctx sdk.Context) string {
	h := ctx.BlockHeight()
	v1 := app.UpgradeKeeper.GetDoneHeight(ctx, V6120Upgrade)
	if (v1 > 0 && v1 > h) || (v1 == 0 && !app.v6120LiveInState(ctx)) {
		return ActivationUpgrade
	}
	d := app.UpgradeKeeper.GetDoneHeight(ctx, QuoteLeaseUpgrade)
	if d > 0 {
		if d <= h {
			return QuoteLeaseUpgrade
		}
	} else if app.PerpsKeeper.QuoteRules(ctx) {
		return QuoteLeaseUpgrade
	}
	if v1 == 0 {
		return LatestUpgrade
	}
	return V6120Upgrade
}

func (app *App) installVenueSet(xweb, live bool) {
	set := v6120PrecompileSet(app.customPrecompiles, app.v6120Next, xweb, live)
	if versions := set[quoteVenue]; live && versions[V6120Upgrade] != nil {
		v2, err := perpsprecompile.NewV2(app.PerpsKeeper, versions[V6120Upgrade])
		if err != nil {
			panic(err)
		}
		versions[QuoteLeaseUpgrade] = v2
	}
	app.EvmKeeper.SetCustomPrecompiles(set, LatestUpgrade)
}

func (app *App) beginQuotes(ctx sdk.Context) {
	// Check the authenticated layer even if a prior speculative open reset
	// the installed table. A missing hook or stale table is a block failure.
	if !app.v6120Live {
		if app.UpgradeKeeper.IsUpgradeActiveAtHeight(ctx, QuoteLeaseUpgrade, ctx.BlockHeight()) {
			panic("missing V2 venue")
		}
		return
	}
	active := app.venueVersion(ctx) == QuoteLeaseUpgrade
	if active != app.PerpsKeeper.QuoteRules(ctx) {
		panic("inconsistent quote lease activation")
	}
	if active {
		if err := app.PerpsKeeper.BeginQuotes(ctx); err != nil {
			panic(err)
		}
	}
}

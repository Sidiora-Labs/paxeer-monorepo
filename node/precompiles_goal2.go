package app

import (
	"maps"

	evmkeeper "github.com/Sidiora-Labs/Paxeer-X-Network/modules/evm/keeper"
	pricefeedtypes "github.com/Sidiora-Labs/Paxeer-X-Network/modules/pricefeed/types"
	"github.com/Sidiora-Labs/Paxeer-X-Network/precompiles/pmmmath"
	"github.com/Sidiora-Labs/Paxeer-X-Network/precompiles/pricefeed"
	putils "github.com/Sidiora-Labs/Paxeer-X-Network/precompiles/utils"
	sdk "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/types"
	"github.com/ethereum/go-ethereum/common"
)

func goal2PrecompileGate() evmkeeper.CustomPrecompileActivation {
	return evmkeeper.CustomPrecompileActivation{
		Upgrade: GOAL2_PLAN_NAME,
		Modules: map[common.Address][]string{
			common.HexToAddress(pmmmath.PmmMathAddress): {pricefeedtypes.ModuleName},
		},
	}
}

func (app *App) goal2LiveInState(ctx sdk.Context) bool {
	ctx = ctx.WithGasMeter(sdk.NewInfiniteGasMeter(1, 1))
	// Load and state sync supply a zero-height header for the committed tip.
	if ctx.BlockHeight() == 0 {
		ctx = ctx.WithBlockHeight(app.LastBlockHeight())
	}
	height := app.UpgradeKeeper.GetDoneHeight(ctx, GOAL2_PLAN_NAME)
	return (height == 0 || ctx.BlockHeight() >= height) && app.PricefeedKeeper.IsV2Live(ctx)
}

// Keep the existing version table and its historical aliases intact. Only
// the active branch needs a new latest version for the keeper.
func (app *App) installGoal2Set(set map[common.Address]putils.VersionedPrecompiles) {
	if !app.goal2Live {
		app.EvmKeeper.SetCustomPrecompiles(set, LatestUpgrade)
		return
	}
	for address, versions := range set {
		copy := maps.Clone(versions)
		copy[GOAL2_PLAN_NAME] = versions[LatestUpgrade]
		set[address] = copy
	}
	if versions := set[common.HexToAddress(pricefeed.PriceFeedAddress)]; versions != nil {
		versions[GOAL2_PLAN_NAME] = app.goal2Pricefeed
	}
	set[common.HexToAddress(pmmmath.PmmMathAddress)] = putils.VersionedPrecompiles{GOAL2_PLAN_NAME: app.goal2Math}
	app.EvmKeeper.SetCustomPrecompiles(set, GOAL2_PLAN_NAME)
}

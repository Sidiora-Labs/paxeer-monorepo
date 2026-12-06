package app

import (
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
	height := app.UpgradeKeeper.GetDoneHeight(ctx, GOAL2_PLAN_NAME)
	return (height == 0 || ctx.BlockHeight() >= height) && app.PricefeedKeeper.IsV2Live(ctx)
}

func (app *App) goal2PrecompileSet(set map[common.Address]putils.VersionedPrecompiles) map[common.Address]putils.VersionedPrecompiles {
	mathAddress := common.HexToAddress(pmmmath.PmmMathAddress)
	feedAddress := common.HexToAddress(pricefeed.PriceFeedAddress)
	// Retain the former latest version for historical tracing after the new tag.
	for address, versions := range set {
		if address == mathAddress {
			continue
		}
		copy := make(putils.VersionedPrecompiles, len(versions)+1)
		for version, contract := range versions {
			copy[version] = contract
		}
		if _, ok := copy[MergeUpgrade]; !ok {
			copy[MergeUpgrade] = copy[LatestUpgrade]
		}
		set[address] = copy
	}
	if !app.goal2Live {
		delete(set, mathAddress)
		return set
	}
	if versions, ok := set[feedAddress]; ok {
		versions[GOAL2_PLAN_NAME] = app.goal2Pricefeed
		versions[LatestUpgrade] = app.goal2Pricefeed
	}
	return set
}

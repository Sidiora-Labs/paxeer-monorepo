package l16

import (
	"github.com/Sidiora-Technologies/KindleLaunch/core/pnl-tracker/internal/production/settlement"

	"github.com/Sidiora-Technologies/KindleLaunch/shared/accounting"
)

const nativeExecutionAddress = settlement.NativeExecution

var launchpadModuleAddress = settlement.Module

func settlementAssetHolder(fill accounting.FillV1) string {
	if fill.ActualEmitter == nativeExecutionAddress {
		return launchpadModuleAddress
	}
	return fill.PoolAddress
}

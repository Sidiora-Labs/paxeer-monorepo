package launchpad

import (
	launchpadkeeper "github.com/Sidiora-Labs/Paxeer-X-Network/modules/launchpad/keeper"
	upgradekeeper "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/x/upgrade/keeper"
)

// CallerPaymentUpgrade must be recorded by the node's upgrade handler.
// A missing plan, including on an unupgraded chain, keeps allowance semantics.
const CallerPaymentUpgrade = "v7.1.0"

// Decide per entry, including each child of multicall. Never opt a permit
// selector, a prepaid pool swap or a role-directed creation into this path.
func (p PrecompileExecutor) orderCaller(c *call, nested launchpadkeeper.NestedCaller) launchpadkeeper.NestedCaller {
	switch c.method.RawName {
	case "buy", "sell", "swapTokenForToken", "createMarket", "launchChain":
	default:
		return nested
	}
	source, ok := p.evmKeeper.(interface{ UpgradeKeeper() *upgradekeeper.Keeper })
	if !ok {
		return nested
	}
	upgrades := source.UpgradeKeeper()
	if upgrades == nil || !upgrades.IsUpgradeActiveAtHeight(c.ctx, CallerPaymentUpgrade, c.ctx.BlockHeight()) {
		return nested
	}
	return launchpadkeeper.OrderPayment{NestedCaller: nested, Payer: c.caller}
}

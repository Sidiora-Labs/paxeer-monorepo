package app

import (
	"testing"
	"time"

	"github.com/Sidiora-Labs/Paxeer-X-Network/sdk/crypto/keys/secp256k1"
	"github.com/Sidiora-Labs/Paxeer-X-Network/sdk/x/upgrade"
	upgradetypes "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/x/upgrade/types"
	"github.com/stretchr/testify/require"
)

func TestCallerPaymentPlan(t *testing.T) {
	require.Equal(t, "v7.1.0", CallerPaymentUpgrade)
	for _, cancel := range []bool{false, true} {
		name := "apply"
		if cancel {
			name = "cancel"
		}
		t.Run(name, func(t *testing.T) {
			w := NewTestWrapper(t, time.Now().UTC(), secp256k1.GenPrivKey().PubKey(), true)
			t.Cleanup(func() { require.NoError(t, w.App.Close()) })
			a := w.App
			k := a.UpgradeKeeper
			require.True(t, k.HasHandler(CallerPaymentUpgrade))
			ctx := w.Ctx.WithBlockHeight(100)
			a.setV6120Live(true)
			recordV6120TestHeights(a, ctx)
			before := k.GetModuleVersionMap(ctx)
			plan := upgradetypes.Plan{Name: CallerPaymentUpgrade, Height: 2000, Info: `{"upgradeType":"minor"}`}
			require.NoError(t, k.ScheduleUpgrade(ctx, plan))
			below := ctx.WithBlockHeight(plan.Height - 1)
			upgrade.BeginBlocker(k, below)
			require.Zero(t, k.GetDoneHeight(ctx, plan.Name))
			if cancel {
				k.ClearUpgradePlan(below)
			}
			at := ctx.WithBlockHeight(plan.Height)
			upgrade.BeginBlocker(k, at)
			upgrade.BeginBlocker(k, at.WithBlockHeight(plan.Height+1))
			_, pending := k.GetUpgradePlan(ctx)
			require.False(t, pending)
			require.Equal(t, before, k.GetModuleVersionMap(ctx))
			require.Equal(t, V6120Upgrade, a.EvmKeeper.GetCustomPrecompilesVersions(below)[v6120TestLaunchpad])
			if cancel {
				require.Zero(t, k.GetDoneHeight(ctx, plan.Name))
				require.Equal(t, V6120Upgrade, a.EvmKeeper.GetCustomPrecompilesVersions(at)[v6120TestLaunchpad])
				return
			}
			require.Equal(t, plan.Height, k.GetDoneHeight(ctx, plan.Name))
			require.Equal(t, plan.Name, a.EvmKeeper.GetCustomPrecompilesVersions(at)[v6120TestLaunchpad])
			require.Equal(t, V6120Upgrade, a.EvmKeeper.GetCustomPrecompilesVersions(at)[v6120TestExchange])
		})
	}
}

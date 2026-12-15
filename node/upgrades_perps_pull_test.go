package app

import (
	"github.com/Sidiora-Labs/Paxeer-X-Network/precompiles/perps"
	"github.com/Sidiora-Labs/Paxeer-X-Network/sdk/crypto/keys/secp256k1"
	sdk "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/types"
	upgradetypes "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/x/upgrade/types"
	"github.com/ethereum/go-ethereum/common"
	"github.com/stretchr/testify/require"
	"testing"
	"time"
)

func TestPullHeight(t *testing.T) {
	w := NewTestWrapper(t, time.Unix(1700000000, 0), secp256k1.GenPrivKey().PubKey(), true)
	a, ctx := w.App, w.Ctx.WithBlockHeight(2000)
	t.Cleanup(func() { require.NoError(t, a.Close()) })
	check := func(c sdk.Context, version string) {
		t.Helper()
		for _, trace := range []bool{false, true} {
			at := c.WithIsTracing(trace)
			got := a.EvmKeeper.CustomPrecompiles(at)[v6120TestExchange]
			require.NotNil(t, got)
			require.Equal(t, version, a.EvmKeeper.GetCustomPrecompilesVersions(at)[v6120TestExchange])
			_, v2 := got.(*perps.V2)
			require.Equal(t, version == PerpsPullUpgrade, v2)
			require.Equal(t, v2, got.RequiredGas(common.FromHex("c35e492b")) == 1000)
		}
	}
	check(ctx, LatestUpgrade)
	recordV6120TestHeights(a, ctx)
	check(ctx.WithBlockHeight(999), ActivationUpgrade)
	check(ctx.WithBlockHeight(1000), V6120Upgrade)
	plan := upgradetypes.Plan{Name: PerpsPullUpgrade, Height: 2000}
	speculative, _ := ctx.CacheContext()
	a.UpgradeKeeper.ApplyUpgrade(speculative, plan)
	check(speculative.WithBlockHeight(1999), V6120Upgrade)
	check(speculative, PerpsPullUpgrade)
	check(speculative.WithBlockHeight(2001), PerpsPullUpgrade)
	a.RefreshPrecompiles(speculative)
	check(speculative, PerpsPullUpgrade)
	check(ctx, V6120Upgrade)
	require.False(t, a.PerpsKeeper.PullEnabled(ctx))
	require.True(t, a.PerpsKeeper.ExportGenesis(speculative).PullV2)
	require.False(t, a.PerpsKeeper.ExportGenesis(ctx).PullV2)
}

package app

import (
	"encoding/json"
	"os"
	"testing"
	"time"

	pricefeedtypes "github.com/Sidiora-Labs/Paxeer-X-Network/modules/pricefeed/types"
	"github.com/Sidiora-Labs/Paxeer-X-Network/sdk/crypto/keys/secp256k1"
	upgradetypes "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/x/upgrade/types"
	"github.com/stretchr/testify/require"
)

func TestGoal2PlanIdentityAndFlags(t *testing.T) {
	require.Equal(t, "v7.1.0", GOAL2_PLAN_NAME)
	require.NotEqual(t, "v7.0", GOAL2_PLAN_NAME)
	require.Equal(t, GOAL2_PLAN_NAME, LatestUpgrade)
	w := NewTestWrapper(t, time.Unix(1_800_000_000, 0).UTC(), secp256k1.GenPrivKey().PubKey(), true)
	a, ctx := w.App, w.Ctx.WithBlockHeight(42)
	t.Cleanup(func() { require.NoError(t, a.Close()) })
	require.True(t, a.UpgradeKeeper.HasHandler(GOAL2_PLAN_NAME))
	require.Nil(t, ctx.KVStore(a.GetKey(pricefeedtypes.StoreKey)).Get(pricefeedtypes.Goal2FlagsKey))
	versions := a.UpgradeKeeper.GetModuleVersionMap(ctx)
	for _, tc := range []struct {
		info string
		open bool
	}{
		{"", false}, {"{}", false}, {`{"first_in_block":false}`, false}, {`{"first_in_block":true}`, true},
	} {
		t.Run(tc.info, func(t *testing.T) {
			branch, _ := ctx.CacheContext()
			a.UpgradeKeeper.ApplyUpgrade(branch, upgradetypes.Plan{Name: GOAL2_PLAN_NAME, Height: 42, Info: tc.info})
			require.Equal(t, pricefeedtypes.Goal2Flags{V2Live: true, OpenAggregationLive: tc.open}, a.PricefeedKeeper.Goal2Flags(branch))
			require.Equal(t, int64(42), a.UpgradeKeeper.GetDoneHeight(branch, GOAL2_PLAN_NAME))
			require.Equal(t, versions, a.UpgradeKeeper.GetModuleVersionMap(branch))
			_, scheduled := a.UpgradeKeeper.GetUpgradePlan(branch)
			require.False(t, scheduled)
		})
	}
}

func TestGoal2RefusesBadPlanWithoutWrites(t *testing.T) {
	w := NewTestWrapper(t, time.Unix(1_800_000_000, 0).UTC(), secp256k1.GenPrivKey().PubKey(), true)
	a, ctx := w.App, w.Ctx.WithBlockHeight(42)
	t.Cleanup(func() { require.NoError(t, a.Close()) })
	versions := a.UpgradeKeeper.GetModuleVersionMap(ctx)
	for _, info := range []string{
		"null", "[]", "true", "{", `{"first_in_block":null}`, `{"first_in_block":1}`,
		`{"first_in_block":"true"}`, `{"first_in_block":true,"extra":false}`,
		`{"first_in_block":true,"first_in_block":false}`, `{} {}`, `{"First_In_Block":true}`,
	} {
		t.Run(info, func(t *testing.T) {
			_, err := a.runGoal2Upgrade(ctx, upgradetypes.Plan{Name: GOAL2_PLAN_NAME, Height: 42, Info: info}, versions)
			require.Error(t, err)
			require.Nil(t, ctx.KVStore(a.GetKey(pricefeedtypes.StoreKey)).Get(pricefeedtypes.Goal2FlagsKey))
			require.Equal(t, versions, a.UpgradeKeeper.GetModuleVersionMap(ctx))
			require.Zero(t, a.UpgradeKeeper.GetDoneHeight(ctx, GOAL2_PLAN_NAME))
		})
	}
	for _, plan := range []upgradetypes.Plan{{Name: MergeUpgrade, Height: 42}, {Name: GOAL2_PLAN_NAME, Height: 41}, {Name: GOAL2_PLAN_NAME}} {
		_, err := a.runGoal2Upgrade(ctx, plan, versions)
		require.Error(t, err)
	}
	require.False(t, a.PricefeedKeeper.IsV2Live(ctx))
}

func TestGoal2OperatorPlanPreservesInfo(t *testing.T) {
	w := NewTestWrapper(t, time.Unix(1_800_000_000, 0).UTC(), secp256k1.GenPrivKey().PubKey(), false)
	a, ctx := w.App, w.Ctx.WithBlockHeight(42)
	t.Cleanup(func() { require.NoError(t, a.Close()) })
	require.NoError(t, a.UpgradeKeeper.DumpUpgradeInfoToDisk(42, GOAL2_PLAN_NAME))
	path, err := a.UpgradeKeeper.GetUpgradeInfoPath()
	require.NoError(t, err)
	plan := upgradetypes.Plan{Name: GOAL2_PLAN_NAME, Height: 42, Info: `{"first_in_block":true}`}
	data, err := json.Marshal(plan)
	require.NoError(t, err)
	require.NoError(t, os.WriteFile(path, data, 0600))
	got, err := a.resolveNamedUpgradePlan(ctx, GOAL2_PLAN_NAME, 42)
	require.NoError(t, err)
	require.Equal(t, plan, got)
	a.applyNamedUpgrade(ctx)
	require.True(t, a.PricefeedKeeper.IsOpenAggregationLive(ctx))
	require.Equal(t, int64(42), a.UpgradeKeeper.GetDoneHeight(ctx, GOAL2_PLAN_NAME))
}

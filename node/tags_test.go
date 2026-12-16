package app_test

import (
	"testing"

	app "github.com/Sidiora-Labs/Paxeer-X-Network/node"
	"github.com/stretchr/testify/require"
	"golang.org/x/mod/semver"
)

func TestSemver_Comparison(t *testing.T) {
	require.Zero(t, semver.Compare("v6.5", "v6.5.0"))
	require.Zero(t, semver.Compare("v6.5.0", "v6.5"))
}

func TestGoal2PlanFollowsVenueWithoutChangingBaseTag(t *testing.T) {
	require.Equal(t, "v7.3.0", app.GOAL2_PLAN_NAME)
	require.Equal(t, app.MergeUpgrade, app.LatestUpgrade)
	require.Equal(t, 1, semver.Compare(app.GOAL2_PLAN_NAME, app.PerpsV2Upgrade))
}

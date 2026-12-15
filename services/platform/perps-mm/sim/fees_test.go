package sim

import (
	"testing"

	"github.com/holiman/uint256"
	"github.com/stretchr/testify/require"
)

// Populate prior volume with the same day buckets used by fills. Probe
// one atom beyond each threshold, without needing billions of USD of OI.
func TestFeeThresholds(t *testing.T) {
	d, err := New(scenario(priceBlock(0, "60000")))
	require.NoError(t, err)
	v := d.v
	addr := v.accounts["A"]
	previous := int64(0)
	for i, threshold := range []int64{5000000, 25000000, 100000000, 500000000, 2000000000, 7000000000} {
		amount := new(uint256.Int).Mul(uint256.NewInt(uint64(threshold-previous)), uint256.NewInt(1e18))
		if i != 0 {
			amount.SubUint64(amount, 1)
		}
		for j, n := range []*uint256.Int{amount, uint256.NewInt(1)} {
			require.NoError(t, v.k.RecordVolume(v.ctx, addr, v.accounts["B"], *n))
			tier, err := v.k.FeeTier(v.ctx, addr)
			require.NoError(t, err)
			require.Equal(t, []uint64{450, 400, 350, 300, 280, 260, 240}[i+j], tier.TakerFeePpm)
			require.Equal(t, []int64{150, 120, 80, 40, 0, 0, 0}[i+j], tier.MakerFeePpm)
		}
		previous = threshold
	}
}

func TestRebateShare(t *testing.T) {
	for i, share := range []uint64{50, 150, 300} {
		d, err := New(scenario(priceBlock(0, "60000")))
		require.NoError(t, err)
		v := d.v
		for _, row := range []struct {
			maker  string
			volume uint64
		}{{"A", share}, {"B", 10000 - share}} {
			n := new(uint256.Int).Mul(uint256.NewInt(row.volume), uint256.NewInt(1e18))
			require.NoError(t, v.k.RecordVolume(v.ctx, v.accounts["C"], v.accounts[row.maker], *n))
		}
		for j := 0; j < 2; j++ {
			tier, err := v.k.FeeTier(v.ctx, v.accounts["A"])
			require.NoError(t, err)
			require.Equal(t, []int64{150, -10, -20, -30}[i+j], tier.MakerFeePpm)
			if j == 0 {
				require.NoError(t, v.k.RecordVolume(v.ctx, v.accounts["C"], v.accounts["A"], *uint256.NewInt(1e18)))
			}
		}
		_, err = v.k.MakerFee(v.ctx, uint256.Int{}, v.accounts["A"], 0, *uint256.NewInt(1e18))
		require.Error(t, err, "rebate cannot be paid from an empty fee account")
	}
}

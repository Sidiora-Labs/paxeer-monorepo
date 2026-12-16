package app

import (
	"bytes"
	"crypto/sha256"
	"fmt"
	"sort"
	"testing"
	"time"

	abci "github.com/Sidiora-Labs/Paxeer-X-Network/consensus/abci/types"
	tmproto "github.com/Sidiora-Labs/Paxeer-X-Network/consensus/proto/tendermint/types"
	"github.com/Sidiora-Labs/Paxeer-X-Network/sdk/crypto/keys/ed25519"
	upgradetypes "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/x/upgrade/types"
	"github.com/stretchr/testify/require"
)

// Run this fixture unchanged on merge-20261216 and on the combined node.
// The response digest also covers gas, transaction results and event ordering.
func TestWalletPlanAbsentParity(t *testing.T) {
	at := time.Unix(1800000000, 0).UTC()
	w := NewTestWrapperWithSc(t, at, &ed25519.PubKey{Key: bytes.Repeat([]byte{7}, 32)}, true)
	a, ctx := w.App, w.Ctx
	t.Cleanup(func() { require.NoError(t, a.Close()) })
	a.UpgradeKeeper.SetDone(ctx, V6120Upgrade)
	// Committed application hashes on 21b7181711 with no wallet plan.
	want := []string{
		"54d76ace31ad5036b9f444b987ccf08ff1a58c53fe2ba57c1b085c27bd4b6300",
		"9bf82dbf21503f0e085266f63cb98c236ffed9db20f16a2c967d0217db51d3cf",
		"a89eb76eb61312cbf9f6d235c1407ffad9d27ffc1d32eb9816f3afe4d80d227e",
		"75e96592309c665e5c06d61052488eb72c52517eef141b41910c3a64aec0cd04",
		"4e24a6c4a31b701ab35dd0e8f72b817c1e6518ea6197ff18ad9f01670db6682a",
	}
	for h := int64(1); h <= int64(len(want)); h++ {
		if h == 1 {
			require.NoError(t, a.UpgradeKeeper.ScheduleUpgrade(ctx, upgradetypes.Plan{Name: CallerPaymentUpgrade, Height: 2, Info: `{"upgradeType":"minor"}`}))
		}

		req := &abci.RequestFinalizeBlock{Header: &tmproto.Header{ChainID: "pax-test", Height: h, Time: at.Add(time.Duration(h) * time.Second), AppHash: a.LastCommitID().Hash}}
		if h == 4 {
			req.Txs = [][]byte{{0xff}}
		}
		result, err := a.FinalizeBlock(t.Context(), req)
		require.NoError(t, err)
		data, err := result.Marshal()
		require.NoError(t, err)
		var contracts []string
		for addr, p := range a.EvmKeeper.CustomPrecompiles(ctx.WithBlockHeight(h)) {
			contracts = append(contracts, fmt.Sprintf("%s/%T", addr, p))
		}
		sort.Strings(contracts)
		_, err = a.Commit(t.Context())
		require.NoError(t, err)
		require.Equal(t, result.AppHash, a.LastCommitID().Hash)
		require.Equal(t, want[h-1], fmt.Sprintf("%x", result.AppHash))
		t.Logf("parity %d %x %x %x", h, result.AppHash, sha256.Sum256(data), sha256.Sum256([]byte(fmt.Sprint(contracts))))
		ctx = a.NewUncachedContext(true, *req.Header)
	}
}

package app

import (
	"context"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	dbm "github.com/tendermint/tm-db"

	abci "github.com/Sidiora-Labs/Paxeer-X-Network/consensus/abci/types"
	tmproto "github.com/Sidiora-Labs/Paxeer-X-Network/consensus/proto/tendermint/types"
	spottypes "github.com/Sidiora-Labs/Paxeer-X-Network/modules/spot/types"
	"github.com/Sidiora-Labs/Paxeer-X-Network/sdk/baseapp"
	"github.com/Sidiora-Labs/Paxeer-X-Network/sdk/snapshots"
)

func TestStateSyncFirstEndBlock(t *testing.T) {
	open := func(empty bool) *App {
		store, err := snapshots.NewStore(dbm.NewMemDB(), t.TempDir())
		require.NoError(t, err)
		a := SetupWithSc(t, empty, true, TestAppOpts{GenesisTime: time.Unix(1700000000, 0), ImportNumWorkers: 1}, baseapp.SetSnapshotStore(store))
		t.Cleanup(func() { require.NoError(t, a.Close()) })
		return a
	}
	ctx := context.Background()
	donor := open(false)
	donor.SetDeliverStateToCommit()
	_, err := donor.Commit(ctx)
	require.NoError(t, err)
	_, err = donor.SnapshotManager().Create(1)
	require.NoError(t, err)
	list, err := donor.ListSnapshots(ctx, &abci.RequestListSnapshots{})
	require.NoError(t, err)
	require.Len(t, list.Snapshots, 1)
	snap := list.Snapshots[0]

	follower := open(true)
	require.False(t, follower.v6120Live)
	offer, err := follower.OfferSnapshot(ctx, &abci.RequestOfferSnapshot{Snapshot: snap})
	require.NoError(t, err)
	require.Equal(t, abci.ResponseOfferSnapshot_ACCEPT, offer.Result)
	for i := uint32(0); i < snap.Chunks; i++ {
		chunk, err := donor.LoadSnapshotChunk(ctx, &abci.RequestLoadSnapshotChunk{
			Height: snap.Height, Format: snap.Format, Chunk: i,
		})
		require.NoError(t, err)
		resp, err := follower.ApplySnapshotChunk(ctx, &abci.RequestApplySnapshotChunk{Index: i, Chunk: chunk.Chunk})
		require.NoError(t, err)
		require.Equal(t, abci.ResponseApplySnapshotChunk_ACCEPT, resp.Result)
	}
	require.Equal(t, donor.LastCommitID(), follower.LastCommitID())

	// Exercise the real end blockers against the restored state before any restart.
	block, _ := follower.NewUncachedContext(false, tmproto.Header{Height: 2, Time: time.Unix(1700000001, 0), ChainID: "pax-test"}).CacheContext()
	require.True(t, follower.v6120LiveInState(block))
	before := snapshotMergeStores(t, follower, block)
	res := follower.EndBlock(block, 2, 0)
	after := snapshotMergeStores(t, follower, block)
	assert.NotEqual(t, before["perps"], after["perps"], "perps")
	// Spot can write the same cursor values on an empty book.
	for _, event := range res.Events {
		if event.Type == spottypes.EventTypeResting {
			return
		}
	}
	t.Error("missing spot resting event")
}

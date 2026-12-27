package rootmulti

import (
	"fmt"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/Sidiora-Labs/Paxeer-X-Network/sdk/store/types"
	"github.com/Sidiora-Labs/Paxeer-X-Network/storage/config"
	dbtypes "github.com/Sidiora-Labs/Paxeer-X-Network/storage/db_engine/types"
	"github.com/Sidiora-Labs/Paxeer-X-Network/storage/proto"
	sctypes "github.com/Sidiora-Labs/Paxeer-X-Network/storage/state_db/sc/types"
)

// Hold the queue at the history boundary. Direct metadata writes still reach
// the real databases, so any empty block bypassing the queue is visible.
type heldHistory struct {
	dbtypes.StateStore
	queue []VersionedChangesets
}

func (h *heldHistory) ApplyChangesetAsync(v int64, sets []*proto.NamedChangeSet) error {
	h.queue = append(h.queue, VersionedChangesets{Version: v, Changesets: sets})
	return nil
}

type pendingBank struct{ sctypes.Committer }

func (pendingBank) IsPendingStore(name string) bool { return name == "bank" }

func TestHistoryBlockOrder(t *testing.T) {
	for _, split := range []bool{true, false} {
		t.Run(fmt.Sprintf("split=%t", split), func(t *testing.T) {
			sc := config.DefaultStateCommitConfig()
			sc.Enable = true
			sc.MemIAVLConfig.AsyncCommitBuffer = 0
			ss := config.DefaultStateStoreConfig()
			ss.Enable = true
			ss.EVMSplit = split
			s := NewStore(t.TempDir(), sc, ss, nil)
			t.Cleanup(func() { require.NoError(t, s.Close()) })
			s.MountStoreWithDB(types.NewKVStoreKey("bank"), types.StoreTypeIAVL, nil)
			require.NoError(t, s.LoadLatestVersion())
			h := &heldHistory{StateStore: s.ssStore}
			s.ssStore = h
			key := []byte("balance")
			s.GetStoreByName("bank").(types.KVStore).Set(key, []byte("one"))
			require.Equal(t, int64(1), s.Commit(true).Version)
			require.Len(t, h.queue, 1)
			require.Zero(t, h.GetLatestVersion())
			require.Equal(t, int64(2), s.Commit(true).Version)
			s.scStore = pendingBank{s.scStore}
			s.GetStoreByName("bank").(types.KVStore).Set(key, []byte("pending"))
			require.Equal(t, int64(3), s.Commit(true).Version)
			if !split {
				require.Len(t, h.queue, 1)
				require.Equal(t, int64(3), h.GetLatestVersion())
				return
			}
			require.Zero(t, h.GetLatestVersion())
			require.Len(t, h.queue, 3)
			require.Empty(t, h.queue[1].Changesets)
			require.Empty(t, h.queue[2].Changesets)
			for i, block := range h.queue {
				require.Equal(t, int64(i+1), block.Version)
				require.NoError(t, h.StateStore.ApplyChangesetAsync(block.Version, block.Changesets))
				waitUntilSSVersion(t, s, block.Version)
				require.Equal(t, block.Version, h.GetLatestVersion())
				value, err := h.Get("bank", block.Version, key)
				require.NoError(t, err)
				require.Equal(t, []byte("one"), value)
			}
		})
	}
}

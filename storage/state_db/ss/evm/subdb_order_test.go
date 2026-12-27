package evm

import (
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/Sidiora-Labs/Paxeer-X-Network/storage/db_engine/types"
	"github.com/Sidiora-Labs/Paxeer-X-Network/storage/proto"
)

// Hold only the nonce queue. All other databases process both blocks.
type delayedNonce struct {
	types.StateStore
	versions []int64
	writes   [][]*proto.NamedChangeSet
}

func (d *delayedNonce) ApplyChangesetAsync(v int64, sets []*proto.NamedChangeSet) error {
	d.versions = append(d.versions, v)
	d.writes = append(d.writes, sets)
	return nil
}

func TestSplitDelayedNonce(t *testing.T) {
	cfg := testConfig()
	cfg.SeparateEVMSubDBs = true
	s, err := NewEVMStateStore(t.TempDir(), cfg)
	require.NoError(t, err)
	t.Cleanup(func() { require.NoError(t, s.Close()) })
	d := &delayedNonce{StateStore: s.subDBs[StoreNonce]}
	s.subDBs[StoreNonce] = d
	for i, db := range s.managedDBs {
		if db == d.StateStore {
			s.managedDBs[i] = d
		}
	}
	key := append([]byte{0x0a}, make([]byte, 20)...)
	require.NoError(t, s.ApplyChangesetAsync(1, []*proto.NamedChangeSet{
		{Name: EVMStoreKey, Changeset: proto.ChangeSet{Pairs: []*proto.KVPair{{Key: key, Value: []byte{9}}}}},
	}))
	require.NoError(t, s.ApplyChangesetAsync(2, nil))
	require.Equal(t, []int64{1, 2}, d.versions)
	for _, db := range s.managedDBs {
		if db != d {
			require.Eventually(t, func() bool { return db.GetLatestVersion() == 2 }, 10*time.Second, time.Millisecond)
		}
	}
	require.Zero(t, s.GetLatestVersion())
	for i, v := range d.versions {
		require.NoError(t, d.StateStore.ApplyChangesetAsync(v, d.writes[i]))
		require.Eventually(t, func() bool { return s.GetLatestVersion() == v }, 10*time.Second, time.Millisecond)
		value, err := s.Get(EVMStoreKey, v, key)
		require.NoError(t, err)
		require.Equal(t, []byte{9}, value)
	}
}

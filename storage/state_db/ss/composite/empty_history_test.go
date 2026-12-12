package composite

import (
	"os"
	"testing"

	"github.com/Sidiora-Labs/Paxeer-X-Network/storage/common/utils"
	"github.com/Sidiora-Labs/Paxeer-X-Network/storage/config"
	"github.com/Sidiora-Labs/Paxeer-X-Network/storage/proto"
	"github.com/stretchr/testify/require"
	tidwal "github.com/tidwall/wal"
)

func TestCrashAfterHistoryWALBeforeApply(t *testing.T) {
	for _, layout := range []string{"unified", "split", "subDBs"} {
		t.Run(layout, func(t *testing.T) {
			dir := t.TempDir()
			cfg := splitRecoveryConfig(dir, layout == "subDBs")
			cfg.EVMSplit = layout != "unified"
			db, err := NewCompositeStateStore(cfg, dir)
			require.NoError(t, err)
			changes := []*proto.NamedChangeSet{
				{Name: "distribution", Changeset: proto.ChangeSet{Pairs: []*proto.KVPair{
					{Key: []byte{0}, Value: []byte{}},
					{Key: []byte{1}, Value: []byte("live")},
				}}},
				{Name: "evm", Changeset: proto.ChangeSet{Pairs: []*proto.KVPair{
					{Key: []byte{0x15, 1}, Value: []byte{}},
				}}},
			}
			require.NoError(t, db.ApplyChangesetAsync(1, changes))
			require.NoError(t, db.ApplyChangesetAsync(2, []*proto.NamedChangeSet{
				{Name: "distribution", Changeset: proto.ChangeSet{Pairs: []*proto.KVPair{{Key: []byte{1}, Delete: true}}}},
			}))
			require.NoError(t, db.Close())

			// Recreate exactly the durable crash boundary: only the producer's
			// recovery log made it to disk. Neither MVCC batch is present.
			fresh := t.TempDir()
			path := func(root string) string { return utils.GetChangelogPath(utils.GetStateStorePath(root, cfg.Backend)) }
			require.NoError(t, os.CopyFS(path(fresh), os.DirFS(path(dir))))
			cfg.EVMDBDirectory = ""
			recovered, err := NewCompositeStateStore(cfg, fresh)
			require.NoError(t, err)
			defer func() { require.NoError(t, recovered.Close()) }()
			require.Equal(t, int64(2), recovered.GetLatestVersion())
			for _, cs := range changes {
				key := cs.Changeset.Pairs[0].Key
				for _, h := range []int64{1, 2} {
					found, err := recovered.Has(cs.Name, h, key)
					require.NoError(t, err)
					require.True(t, found, cs.Name)
					value, err := recovered.Get(cs.Name, h, key)
					require.NoError(t, err)
					require.Equal(t, []byte{}, value)
				}
			}
			value, err := recovered.Get("distribution", 1, []byte{1})
			require.NoError(t, err)
			require.Equal(t, []byte("live"), value)
			found, err := recovered.Has("distribution", 2, []byte{1})
			require.NoError(t, err)
			require.False(t, found)
		})
	}
}

func TestLegacyHistoryWALReplay(t *testing.T) {
	dir := t.TempDir()
	cfg := config.StateStoreConfig{Backend: config.PebbleDBBackend}
	path := utils.GetChangelogPath(utils.GetStateStorePath(dir, cfg.Backend))
	log, err := tidwal.Open(path, nil)
	require.NoError(t, err)
	// Frozen proto3 entry at height 1, store "s": set key 'a' to empty
	// (field 3 absent), delete key 'b' (field 1 true).
	legacy := []byte{0x08, 1, 0x12, 17, 0x0a, 12, 0x0a, 3, 0x12, 1, 'a', 0x0a, 5, 0x08, 1, 0x12, 1, 'b', 0x12, 1, 's'}
	require.NoError(t, log.Write(1, legacy))
	require.NoError(t, log.Close())
	db, err := NewCompositeStateStore(cfg, dir)
	require.NoError(t, err)
	defer func() { require.NoError(t, db.Close()) }()
	value, err := db.Get("s", 1, []byte("a"))
	require.NoError(t, err)
	require.Equal(t, []byte{}, value)
	found, err := db.Has("s", 1, []byte("b"))
	require.NoError(t, err)
	require.False(t, found)
}

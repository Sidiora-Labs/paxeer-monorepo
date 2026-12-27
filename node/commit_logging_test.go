package app

import (
	"bytes"
	"context"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"log/slog"
	"testing"

	"github.com/Sidiora-Labs/Paxeer-X-Network/sdk/store/rootmulti"
	"github.com/Sidiora-Labs/Paxeer-X-Network/sdk/store/types"
	storev2 "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/storev2/rootmulti"
	"github.com/Sidiora-Labs/Paxeer-X-Network/storage/config"
	"github.com/stretchr/testify/require"
	dbm "github.com/tendermint/tm-db"
)

func TestCommitStoreLogging(t *testing.T) {
	t.Run("legacy", func(t *testing.T) {
		checkStoreLogging(t, rootmulti.NewStore(dbm.NewMemDB()))
	})
	t.Run("storev2", func(t *testing.T) {
		sc := config.DefaultStateCommitConfig()
		sc.WriteMode = config.MemiavlOnly
		sc.MemIAVLConfig.AsyncCommitBuffer = 0
		ss := config.DefaultStateStoreConfig()
		ss.Enable = false
		checkStoreLogging(t, storev2.NewStore(t.TempDir(), sc, ss, nil))
	})
}

func checkStoreLogging(t *testing.T, stores types.CommitMultiStore) {
	keys := []*types.KVStoreKey{types.NewKVStoreKey("bank"), types.NewKVStoreKey("staking")}
	for _, key := range keys {
		stores.MountStoreWithDB(key, types.StoreTypeIAVL, nil)
	}
	require.NoError(t, stores.LoadLatestVersion())
	t.Cleanup(func() { require.NoError(t, stores.Close()) })
	for i, level := range []slog.Level{slog.LevelInfo, slog.LevelDebug} {
		for _, key := range keys {
			stores.GetCommitKVStore(key).Set([]byte("entry"), []byte(fmt.Sprint(key.Name(), i)))
		}
		committed := stores.Commit(true)
		height := committed.Version
		require.Equal(t, int64(i+1), height)
		var buf bytes.Buffer
		logger := slog.New(slog.NewJSONHandler(&buf, &slog.HandlerOptions{Level: level}))
		logCommittedStores(context.Background(), logger, height, stores)
		want := make(map[string]bool)
		if level == slog.LevelDebug {
			for _, key := range keys {
				want[key.Name()] = true
			}
		}
		summaries := 0
		logged := types.CommitInfo{Version: height}
		dec := json.NewDecoder(&buf)
		for dec.More() {
			var record struct {
				Msg, Level, Store, Hash string
				Height                  int64
				Stores                  int
			}
			require.NoError(t, dec.Decode(&record))
			switch record.Msg {
			case "committed stores":
				summaries++
				require.Equal(t, "INFO", record.Level)
				require.Equal(t, height, record.Height)
				require.Equal(t, len(keys), record.Stores, "unexpected committed store logs")
			case "committed store":
				require.Equal(t, "DEBUG", record.Level, "unexpected committed store logs")
				require.Equal(t, height, record.Height)
				require.True(t, want[record.Store], "unexpected committed store logs")
				delete(want, record.Store)
				hash, err := hex.DecodeString(record.Hash)
				require.NoError(t, err)
				require.Equal(t, fmt.Sprintf("%X", hash), record.Hash)
				logged.StoreInfos = append(logged.StoreInfos, types.StoreInfo{
					Name: record.Store, CommitId: types.CommitID{Version: height, Hash: hash},
				})
			}
		}
		require.Equal(t, 1, summaries, "unexpected committed store logs")
		require.Zero(t, len(want), "unexpected committed store logs")
		if level == slog.LevelDebug {
			// The storev2 router has no per-store RootHash. Verify the whole commit.
			require.Equal(t, committed, logged.CommitID())
		}
	}
}

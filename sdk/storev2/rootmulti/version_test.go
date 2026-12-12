package rootmulti

import (
	"context"
	"sync/atomic"
	"testing"
	"time"

	abci "github.com/Sidiora-Labs/Paxeer-X-Network/consensus/abci/types"
	"github.com/Sidiora-Labs/Paxeer-X-Network/storage/config"
	db "github.com/Sidiora-Labs/Paxeer-X-Network/storage/db_engine/types"
	"github.com/Sidiora-Labs/Paxeer-X-Network/storage/proto"
	"github.com/stretchr/testify/require"
)

type delayedHistory struct {
	db.StateStore
	latest atomic.Int64
}

func (s *delayedHistory) GetLatestVersion() int64 { return s.latest.Load() }

func TestQueryWaitsForHistory(t *testing.T) {
	store, keys := newTestRootMultiWithSS(t, t.TempDir(), memiavlOnlyConfig(), config.DefaultStateStoreConfig())
	t.Cleanup(func() { require.NoError(t, store.Close()) })
	key := []byte("balance")
	store.GetKVStore(keys["bank"]).Set(key, []byte("new"))
	height := store.Commit(true).Version
	waitUntilSSVersion(t, store, height)
	history := &delayedHistory{StateStore: store.ssStore}
	store.ssStore = history
	done := make(chan error, 1)
	go func() {
		_, err := store.CacheMultiStoreWithVersion(height)
		done <- err
	}()
	select {
	case err := <-done:
		t.Fatalf("returned before history reached %d: %v", height, err)
	case <-time.After(10 * time.Millisecond):
	}
	history.latest.Store(height)
	require.NoError(t, <-done)
	history.latest.Store(0)
	_, err := store.CacheMultiStoreWithVersion(height)
	require.ErrorContains(t, err, "watermark")
	result := store.Query(context.Background(), abci.RequestQuery{Path: "/bank/key", Data: key, Height: height})
	require.NotZero(t, result.Code)
	require.Contains(t, result.Log, "watermark")
}

type queuedHistory struct {
	db.StateStore
	queued []int64
}

func (s *queuedHistory) ApplyChangesetAsync(v int64, _ []*proto.NamedChangeSet) error {
	s.queued = append(s.queued, v)
	return nil
}

func TestEmptyCommitCannotPassQueuedHistory(t *testing.T) {
	store, keys := newTestRootMultiWithSS(t, t.TempDir(), memiavlOnlyConfig(), config.DefaultStateStoreConfig())
	t.Cleanup(func() { require.NoError(t, store.Close()) })
	history := &queuedHistory{StateStore: store.ssStore}
	store.ssStore = history
	store.GetKVStore(keys["bank"]).Set([]byte("balance"), []byte("new"))
	store.Commit(true)
	store.Commit(true)
	require.Equal(t, []int64{1, 2}, history.queued)
	require.Zero(t, history.GetLatestVersion())
}

func TestWorkingHashDoesNotPublishPartialHistory(t *testing.T) {
	store, keys := newTestRootMultiWithSS(t, t.TempDir(), memiavlOnlyConfig(), config.DefaultStateStoreConfig())
	t.Cleanup(func() { require.NoError(t, store.Close()) })
	history := &recordingHistory{StateStore: store.ssStore}
	store.ssStore = history
	key := []byte("balance")
	store.GetKVStore(keys["bank"]).Set(key, []byte("old"))
	_, err := store.GetWorkingHash()
	require.NoError(t, err)
	require.Empty(t, history.queued, "working hash published an incomplete version")
	// Finalize and Commit can both compute working hashes at this height.
	// Only the final value belongs to committed history.
	store.GetKVStore(keys["bank"]).Set(key, []byte("new"))
	_, err = store.GetWorkingHash()
	require.NoError(t, err)
	height := store.Commit(true).Version
	require.Equal(t, []int64{height}, history.queued)
	waitUntilSSVersion(t, store, height)
	value, err := store.GetStateStore().Get("bank", height, key)
	require.NoError(t, err)
	require.Equal(t, []byte("new"), value)
}

type recordingHistory struct {
	db.StateStore
	queued []int64
}

func (s *recordingHistory) ApplyChangesetAsync(v int64, changes []*proto.NamedChangeSet) error {
	s.queued = append(s.queued, v)
	return s.StateStore.ApplyChangesetAsync(v, changes)
}

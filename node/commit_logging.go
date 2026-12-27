package app

import (
	"context"
	"fmt"
	"log/slog"

	"github.com/Sidiora-Labs/Paxeer-X-Network/sdk/store/rootmulti"
	"github.com/Sidiora-Labs/Paxeer-X-Network/sdk/store/types"
	storev2_rootmulti "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/storev2/rootmulti"
)

func logCommittedStores(ctx context.Context, logger *slog.Logger, height int64, stores types.CommitMultiStore) {
	debug := logger.Enabled(ctx, slog.LevelDebug)
	count := 0
	logStore := func(name string, hash []byte) {
		count++
		if debug {
			logger.Debug("committed store", "height", height, "store", name, "hash", fmt.Sprintf("%X", hash))
		}
	}
	switch rs := stores.(type) {
	case *rootmulti.Store:
		for _, store := range rs.LastCommitInfo().StoreInfos {
			logStore(store.Name, store.CommitId.Hash)
		}
	case *storev2_rootmulti.Store:
		snapshot := rs.SnapshotSCStore()
		if snapshot == nil {
			logger.Error("committed store hashes unavailable: SC snapshot unsupported", "height", height)
			break
		}
		for _, store := range snapshot.LastCommitInfo().StoreInfos {
			logStore(store.Name, store.CommitId.Hash)
		}
		if releaser, ok := snapshot.(interface{ ReleaseSnapshotRefs() error }); ok {
			if releaseErr := releaser.ReleaseSnapshotRefs(); releaseErr != nil {
				logger.Error("release committed store hash snapshot", "height", height, "err", releaseErr)
			}
		}
	}
	logger.Info("committed stores", "height", height, "stores", count)
}

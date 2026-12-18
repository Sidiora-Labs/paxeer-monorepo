package processor

import (
	"context"
	"log/slog"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/core/indexer/internal/source"
)

type passKey struct{}

type passTimes struct {
	reads                                      source.LiveReadTimes
	lease, head, receipts, commit, publication time.Duration
}

func passFrom(ctx context.Context) *passTimes {
	times, _ := ctx.Value(passKey{}).(*passTimes)
	return times
}

func (t *passTimes) logger(log *slog.Logger, elapsed time.Duration, blocks int) *slog.Logger {
	return log.With("lastPassMs", elapsed.Milliseconds(), "lastPassBlocks", blocks,
		"headMs", t.head.Milliseconds(), "leaseMs", t.lease.Milliseconds(),
		"blocksLogsMs", t.reads.Blocks.Milliseconds(), "receiptsPinnedMs", t.receipts.Milliseconds(),
		"commitMs", t.commit.Milliseconds(), "publicationMs", t.publication.Milliseconds())
}

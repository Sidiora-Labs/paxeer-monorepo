package app

import (
	"context"
	"testing"
	"time"
)

func TestCommitRefreshBeforeNotification(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	changes := make(chan marketChange, 1)
	changes <- marketChange{"pool", "token"}
	var seen marketChange
	notified := false
	_ = refreshCommitted(ctx, changes, func(_ context.Context, c marketChange) error { seen = c; return nil }, func(context.Context) { notified = seen.pool == "pool" && seen.token == "token"; cancel() }, func() { t.Fatal("unexpected recovery") })
	if !notified {
		t.Fatal("missing post-refresh signal")
	}
}

func TestFailedRefreshDefersRankingWake(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	changes := make(chan marketChange, 1)
	changes <- marketChange{"pool", "token"}
	recovery := false
	_ = refreshCommitted(ctx, changes, func(context.Context, marketChange) error { return context.DeadlineExceeded }, func(context.Context) { t.Fatal("ranking woke before projection committed") }, func() { recovery = true; cancel() })
	if !recovery {
		t.Fatal("no recovery scheduled")
	}
}

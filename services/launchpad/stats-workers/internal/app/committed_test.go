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
	_ = refreshCommitted(ctx, changes, func(_ context.Context, c marketChange) error { seen = c; return nil }, func(context.Context) { notified = seen.pool == "pool" && seen.token == "token"; cancel() })
	if !notified {
		t.Fatal("missing post-refresh signal")
	}
}

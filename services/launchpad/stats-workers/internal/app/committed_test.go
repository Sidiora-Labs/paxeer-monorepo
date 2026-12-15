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

func TestPendingTokenDoesNotPublish(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	changes := make(chan marketChange, 2)
	changes <- marketChange{token: "token"}
	changes <- marketChange{pool: "pool", token: "token"}
	var calls int
	_ = refreshCommitted(ctx, changes, func(_ context.Context, c marketChange) error {
		calls++
		if calls == 1 && c.pool != "" {
			t.Fatal("publication overtook holder catch-up")
		}
		return nil
	}, func(context.Context) {
		if calls != 2 {
			t.Fatal("pending transfer woke ranking")
		}
		cancel()
	}, func() { t.Fatal("unexpected recovery") })
	if calls != 2 || ctx.Err() != context.Canceled {
		t.Fatal("missing committed notification")
	}
}

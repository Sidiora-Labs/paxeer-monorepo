package app

import (
	"context"
	"log/slog"
	"testing"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/core/ranking-algo/internal/internaltest"
)

func TestMarketCommitSubscriptionSignalsRefresh(t *testing.T) {
	client := internaltest.NewRedis(t)
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	runtime := nativeRankingRuntime{ctx: ctx, redis: client, logger: slog.Default()}
	wake := make(chan struct{}, 1)
	done := make(chan struct{})
	go func() { defer close(done); runtime.watchMarketCommits(wake) }()
	for {
		count, err := client.Publish(ctx, "launchpad:market:committed:v1", "refresh").Result()
		if err != nil {
			t.Fatal(err)
		}
		if count > 0 {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	select {
	case <-wake:
	case <-ctx.Done():
		t.Fatal("missing market wake")
	}
	cancel()
	select {
	case <-done:
	case <-time.After(time.Second):
		t.Fatal("subscription did not stop")
	}
}

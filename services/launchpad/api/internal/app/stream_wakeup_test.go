package app

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/core/api/internal/broker"
	"github.com/Sidiora-Technologies/KindleLaunch/core/api/internal/internaltest"
	sharedauth "github.com/Sidiora-Technologies/KindleLaunch/shared/auth"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/db"
)

func TestStreamWakeupAfterCommit(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	defer cancel()
	fixture := internaltest.NewAPIRuntimeDatabase(t, "api_rest_runtime", "api_stream", "recovery")
	admin, err := db.NewPool(ctx, fixture.AdminDSN, db.PoolOptions{MaxConns: 1})
	if err != nil {
		t.Fatal(err)
	}
	defer db.ClosePool(admin)
	pool, err := db.NewPool(ctx, fixture.RuntimeDSN, db.PoolOptions{})
	if err != nil {
		t.Fatal(err)
	}
	defer db.ClosePool(pool)
	s := &streamRelay{pool: pool}
	// Exercise the writer independently of the legacy trigger on either schema.
	if _, err := admin.Exec(ctx, "DROP TRIGGER IF EXISTS stream_delivery_wakeup ON api_stream.stream_delivery_outbox"); err != nil {
		t.Fatal(err)
	}
	conn := s.listen(ctx)
	if conn == nil {
		t.Fatal("listener unavailable")
	}
	defer closeListener(conn)
	for _, commit := range []bool{false, true} {
		tx, err := admin.Begin(ctx)
		if err != nil {
			t.Fatal(err)
		}
		if _, err = tx.Exec(db.StreamAppend(ctx), `WITH p AS (INSERT INTO api_stream.stream_projection(topic,sequence,frame) VALUES ('test',1,'x') RETURNING partition_id)
INSERT INTO api_stream.stream_delivery_outbox(partition_id,sequence,event_id,frame) SELECT partition_id,1,'wake','x' FROM p`); err != nil {
			_ = tx.Rollback(ctx)
			t.Fatal(err)
		}
		if commit {
			err = tx.Commit(ctx)
		} else {
			err = tx.Rollback(ctx)
		}
		if err != nil {
			t.Fatal(err)
		}
		timeout := 100 * time.Millisecond
		if commit {
			timeout = 2 * time.Second
		}
		wait, stop := context.WithTimeout(ctx, timeout)
		n, err := conn.WaitForNotification(wait)
		stop()
		if !commit {
			if !errors.Is(err, context.DeadlineExceeded) {
				t.Fatalf("rollback notified: %v", err)
			}
		} else if err != nil || n.Channel != "api_stream_delivery" || n.Payload != "" {
			t.Fatalf("missing or unexpected wakeup: %v", err)
		}
	}
}

func TestSocketTradeHintsOnlyWakeChangedHeads(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	defer cancel()
	fixture := internaltest.NewAPIRuntimeDatabase(t, "api_sockets_runtime", "api_stream", "recovery")
	admin, err := db.NewPool(ctx, fixture.AdminDSN, db.PoolOptions{MaxConns: 1})
	if err != nil {
		t.Fatal(err)
	}
	defer db.ClosePool(admin)
	pool, err := db.NewPool(ctx, fixture.RuntimeDSN, db.PoolOptions{})
	if err != nil {
		t.Fatal(err)
	}
	defer db.ClosePool(pool)
	reader, err := broker.NewPostgresStream(pool, "api_stream", []byte(strings.Repeat("k", 32)), sharedauth.HTTPStreamAuthority{})
	if err != nil {
		t.Fatal(err)
	}
	app := App{pool: pool, privateStream: reader, fanout: broker.NewTopicFanout()}
	topic := "market.trades.0x" + strings.Repeat("1", 40)
	topics := []string{topic, "market.trades.0x" + strings.Repeat("2", 40)}
	ch, unwatch, err := app.fanout.Watch(topics)
	if err != nil {
		t.Fatal(err)
	}
	defer unwatch()
	if _, err = admin.Exec(ctx, "INSERT INTO api_stream.stream_projection(topic,sequence,frame) VALUES($1,1,'x')", topic); err != nil {
		t.Fatal(err)
	}
	run, stop := context.WithCancel(ctx)
	done := make(chan struct{})
	go func() { defer close(done); app.followTradeHeads(run, topics) }()
	defer func() { stop(); <-done }()
	expect := func() {
		t.Helper()
		select {
		case <-ch:
		case <-done:
			t.Fatal("listener stopped")
		case <-time.After(3 * time.Second):
			t.Fatal("missing trade wake")
		}
	}
	expect()
	if _, err = admin.Exec(ctx, "NOTIFY api_stream_delivery"); err != nil {
		t.Fatal(err)
	}
	select {
	case <-ch:
		t.Fatal("unchanged projection woke subscriber")
	case <-time.After(100 * time.Millisecond):
	}
	if _, err = admin.Exec(ctx, "UPDATE api_stream.stream_projection SET sequence=2 WHERE topic=$1", topic); err != nil {
		t.Fatal(err)
	}
	if _, err = admin.Exec(ctx, "NOTIFY api_stream_delivery"); err != nil {
		t.Fatal(err)
	}
	expect()
}

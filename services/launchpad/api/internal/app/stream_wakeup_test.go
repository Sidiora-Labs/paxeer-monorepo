package app

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/core/api/internal/internaltest"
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

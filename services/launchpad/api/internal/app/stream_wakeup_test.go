package app

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/core/api/internal/internaltest"
	"github.com/jackc/pgx/v5/pgxpool"
)

func TestStreamWakeupAfterCommit(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	defer cancel()
	db := internaltest.NewAPIRuntimeDatabase(t, "api_rest_runtime", "api_stream", "recovery")
	admin, err := pgxpool.New(ctx, db.AdminDSN)
	if err != nil {
		t.Fatal(err)
	}
	defer admin.Close()
	pool, err := pgxpool.New(ctx, db.RuntimeDSN)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	s := &streamRelay{pool: pool}
	// Bootstrap installs the registered trigger. Exercise the polling fallback
	// with it disabled, then test the trigger installed by the migration.
	if _, err := admin.Exec(ctx, "ALTER TABLE api_stream.stream_delivery_outbox DISABLE TRIGGER stream_delivery_wakeup"); err != nil {
		t.Fatal(err)
	}
	if conn := s.listen(ctx); conn != nil {
		closeListener(conn)
		t.Fatal("expected polling with wakeups disabled")
	}
	if _, err := admin.Exec(ctx, "ALTER TABLE api_stream.stream_delivery_outbox ENABLE TRIGGER stream_delivery_wakeup"); err != nil {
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
		if _, err = tx.Exec(ctx, `WITH p AS (INSERT INTO api_stream.stream_projection(topic,sequence,frame) VALUES ('test',1,'x') RETURNING partition_id)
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

package fanout

import (
	"context"
	"errors"
	"sync/atomic"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	goredis "github.com/redis/go-redis/v9"
)

func refusingPool(t *testing.T, attempts *atomic.Int64) *pgxpool.Pool {
	t.Helper()
	cfg, err := pgxpool.ParseConfig("postgres://sociald_user:fixture@postgres:5432/sociald?sslmode=disable")
	if err != nil {
		t.Fatal(err)
	}
	cfg.BeforeConnect = func(context.Context, *pgx.ConnConfig) error {
		attempts.Add(1)
		return errors.New("fixture pool: no database")
	}
	pool, err := pgxpool.NewWithConfig(context.Background(), cfg)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	return pool
}

// TestBackgroundWorkersUseBatchPool shows that the connected fanout drains
// (social broker outbox, read-control outbox, live outbox) run on the batch
// pool while the hub's send path keeps the interactive durable store.
func TestBackgroundWorkersUseBatchPool(t *testing.T) {
	var interactiveAttempts, batchAttempts atomic.Int64
	interactive := refusingPool(t, &interactiveAttempts)
	batch := refusingPool(t, &batchAttempts)
	redis := goredis.NewClient(&goredis.Options{Addr: "127.0.0.1:1"})
	t.Cleanup(func() { _ = redis.Close() })
	durable := &DurableStore{Pool: interactive}
	h := New(Deps{ProtocolVersion: 2, Durable: durable, BackgroundPool: batch, Pub: redis, Sub: redis})
	if h.durable != durable || durable.Pool != interactive {
		t.Fatal("the hub send path left the interactive store")
	}
	if h.background == nil || h.background.Pool != batch || h.background.Admission == nil || h.background.MaxMessageLength != durable.MaxMessageLength {
		t.Fatal("the hub background store is not the batch-bound copy of the durable store")
	}
	h.drainConnected(context.Background(), SocialBroker{Publisher: nil, Subject: "social.chat", Stream: "SOCIAL"})
	if batchAttempts.Load() < 3 || interactiveAttempts.Load() != 0 {
		t.Fatalf("fanout drains: batch=%d interactive=%d", batchAttempts.Load(), interactiveAttempts.Load())
	}
	shared := New(Deps{ProtocolVersion: 2, Durable: &DurableStore{Pool: interactive}, Pub: redis, Sub: redis})
	if shared.background != shared.durable {
		t.Fatal("without a batch pool the drains share the durable store")
	}
}

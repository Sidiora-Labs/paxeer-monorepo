package app

import (
	"context"
	"errors"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/media/social/internal/fanout"
	"github.com/Sidiora-Technologies/KindleLaunch/media/social/internal/interactions"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/delivery"
	"github.com/jackc/pgx/v5/pgxpool"
)

// socialBackground holds the stores of the durable worker: notification
// intents, safety outbox staging, the delivery relay, erasure and replay
// pruning. They use the batch pool; the HTTP and WebSocket stores keep the
// interactive pool.
type socialBackground struct {
	pool     *pgxpool.Pool
	chat     *fanout.DurableStore
	delivery *delivery.Store
	store    interactions.Store
}

// newSocialBackground rebinds the serving stores to the batch pool. When the
// batch pool is the interactive pool the serving stores are reused.
func newSocialBackground(pool, batch *pgxpool.Pool, chat *fanout.DurableStore, serving *delivery.Store, store interactions.Store, openDelivery func(*pgxpool.Pool) (*delivery.Store, error)) (socialBackground, error) {
	if batch == nil || batch == pool {
		return socialBackground{pool: pool, chat: chat, delivery: serving, store: store}, nil
	}
	if chat == nil || openDelivery == nil {
		return socialBackground{}, errors.New("social background stores unavailable")
	}
	background := *chat
	background.Pool = batch
	relay, err := openDelivery(batch)
	if err != nil {
		return socialBackground{}, err
	}
	store.DB = batch
	return socialBackground{pool: batch, chat: &background, delivery: relay, store: store}, nil
}

// backgroundStores returns the durable worker's stores, falling back to the
// serving stores for a runtime built without them.
func (r *socialConnectedRuntime) backgroundStores() socialBackground {
	if r.background.pool != nil {
		return r.background
	}
	return socialBackground{pool: r.pool, chat: r.chat, delivery: r.delivery, store: r.store}
}

// durableRelay is the delivery relay of the durable worker.
func (r *socialConnectedRuntime) durableRelay(publisher delivery.PersistentPublisher) delivery.Relay {
	return delivery.Relay{Store: r.backgroundStores().delivery, Publisher: publisher, Owner: "social_" + r.binding.ConsumerGeneration, Batch: 32, LeaseDuration: 30 * time.Second, PublishTimeout: 4 * time.Second, RetryDelay: time.Second, MaxAttempts: 10}
}

// durableWork is one cycle of the durable worker, in order.
func (r *socialConnectedRuntime) durableWork(relay delivery.Relay) []func(context.Context) error {
	background := r.backgroundStores()
	return []func(context.Context) error{
		func(ctx context.Context) error {
			_, e := background.chat.DrainNotificationIntents(ctx, 32, func(ctx context.Context, v fanout.NotificationIntent) error {
				_, _, e := r.notification.EnqueueChat(ctx, v.EventID, v.AccountID, v.ConversationID, v.CreatedAt)
				return e
			})
			return e
		},
		r.stageSafetyOutbox, relay.RunOnce, r.eraseOnce,
		func(ctx context.Context) error { _, e := background.store.PruneReplay(ctx, 1000); return e },
	}
}

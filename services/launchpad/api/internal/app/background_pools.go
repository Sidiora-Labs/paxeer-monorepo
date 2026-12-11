package app

import (
	"context"
	"database/sql"

	"github.com/Sidiora-Technologies/KindleLaunch/core/notifications"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/nats-io/nats.go"

	shareddb "github.com/Sidiora-Technologies/KindleLaunch/shared/db"
)

// runtimePools are the role's interactive pool (HTTP handlers) and the pool
// its background workers use. Outside the REST role, and outside production,
// both name the same pool.
type runtimePools struct {
	interactive, batch *pgxpool.Pool
}

// closeBatch closes the batch pool when it is not the interactive pool.
func (p runtimePools) closeBatch() {
	if p.batch != nil && p.batch != p.interactive {
		shareddb.ClosePool(p.batch)
	}
}

// streamRelayConstructor builds the api_stream outbox relay.
var streamRelayConstructor = newStreamRelay

// openStreamRelay builds the relay on the batch pool: its lease, publish and
// retention statements are background work.
func openStreamRelay(ctx context.Context, pools runtimePools, nc *nats.Conn, owner string, document streamRelayDocument) (*streamRelay, error) {
	pool := pools.batch
	if pool == nil {
		pool = pools.interactive
	}
	return streamRelayConstructor(ctx, pool, nc, owner, document)
}

// backgroundDiscoveryRuntime returns the runtime whose Run and Ready carry the
// notification maintenance passes (source refresh, retention, snapshot
// expiry, alert evaluation and publication) on the batch database handle. It
// shares the credentials, accounts, push runtime and configuration of the
// serving runtime, whose HTTP handlers stay on the interactive handle.
func backgroundDiscoveryRuntime(serving *notifications.HTTPRuntime, batch *sql.DB) *notifications.HTTPRuntime {
	if serving == nil || batch == nil || batch == serving.DB {
		return serving
	}
	background := &notifications.HTTPRuntime{DB: batch, Credentials: serving.Credentials, Accounts: serving.Accounts, Push: serving.Push,
		Discovery: serving.Discovery, Notifications: serving.Notifications, Events: serving.Events, Config: serving.Config}
	background.Discovery.Store.DB = batch
	background.Notifications.Store.DB = batch
	background.Notifications.Discovery.DB = batch
	background.Events.Store.DB = batch
	return background
}

package app

import (
	"context"
	"crypto/tls"

	"github.com/Sidiora-Technologies/KindleLaunch/media/gateway/internal/config"
	"github.com/Sidiora-Technologies/KindleLaunch/media/gateway/internal/proxy"
	"github.com/Sidiora-Technologies/KindleLaunch/security/control"
	"github.com/jackc/pgx/v5/pgxpool"
)

// controlRuntimeConstructor builds one control runtime.
var controlRuntimeConstructor = control.NewRuntime

// openControlRuntimes builds the control runtime of the control HTTP routes
// and readiness on the interactive control pool, and the runtime of the
// control workers. With a distinct batch control pool the workers get their
// own runtime over it; otherwise they share the serving runtime.
func (r *gatewayConnectedRuntime) openControlRuntimes(ctx context.Context, cfg config.Config, identityPool, controlPool, controlBatch *pgxpool.Pool, authority proxy.RequestIdentityAuthority, clientTLS *tls.Config, secret func(string) (string, error)) error {
	serving, err := r.newControlRuntime(ctx, cfg, identityPool, controlPool, authority, clientTLS, secret)
	if err != nil {
		return err
	}
	workers := serving
	if controlBatch != nil && controlBatch != controlPool {
		if workers, err = r.newControlRuntime(ctx, cfg, identityPool, controlBatch, authority, clientTLS, secret); err != nil {
			return err
		}
	}
	r.control, r.controlWorkers = serving, workers
	return nil
}

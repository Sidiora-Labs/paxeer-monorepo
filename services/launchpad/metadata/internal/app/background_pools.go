package app

import (
	"context"
	"log/slog"
	"regexp"
	"strings"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/media/metadata/internal/metadata"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/process"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
)

// mediaMaintenance is one pass of the media retention worker.
var mediaMaintenance = runMediaMaintenance

// mediaWorker runs the media retention passes (pending scans, account
// assets, the publication batch and rejected expiry) on its own pool.
type mediaWorker struct {
	interval, expiry time.Duration
	pool             *pgxpool.Pool
	schema           string
	media            metadata.ConnectedMedia
	publication      metadata.PublicationService
	tracker          *process.Tracker
	logger           *slog.Logger
	production       bool
	// legacy projects development media into the legacy tables after a
	// good pass; nil in production.
	legacy func(context.Context) error
	// record keeps the last production pass result for readiness.
	record func(error)
}

func (w mediaWorker) run(ctx context.Context) {
	interval := w.interval
	if interval <= 0 {
		interval = 5 * time.Second
	}
	ticker := time.NewTicker(interval)
	defer ticker.Stop()
	lastExpiry := time.Time{}
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			release, e := w.tracker.Acquire()
			if e != nil {
				return
			}
			job, cancel := context.WithTimeout(ctx, 20*time.Second)
			expire := time.Since(lastExpiry) >= w.expiry
			e = mediaMaintenance(job, w.pool, w.schema, w.media, w.publication, expire)
			if expire && e == nil {
				lastExpiry = time.Now()
			}
			if e == nil && w.legacy != nil {
				e = w.legacy(job)
			}
			cancel()
			release()
			if ctx.Err() != nil {
				return
			}
			if w.production && w.record != nil {
				w.record(e)
			}
			if e != nil && w.logger != nil {
				// Development keeps readiness unaffected and logs the cause.
				if w.production {
					metadata.LogFailure(w.logger, "metadata retention unavailable", e, slog.String("reason", retentionFailureReason(e)))
				} else {
					w.logger.Error("development media maintenance failed", slog.String("err", e.Error()))
				}
			}
		}
	}
}

// backgroundMedia returns copies of the serving media and publication
// services whose stores, ledger, identity guard and moderation authority use
// the batch pool. The serving values are left on their pool.
func backgroundMedia(batch *pgxpool.Pool, media metadata.ConnectedMedia, publication metadata.PublicationService) (metadata.ConnectedMedia, metadata.PublicationService) {
	if media.Metadata.Store != nil {
		store := *media.Metadata.Store
		store.Pool = batch
		media.Metadata.Store = &store
	}
	if authority, ok := media.Moderation.(metadata.PostgresVisibilityAuthority); ok {
		authority.Pool = batch
		media.Moderation = authority
	}
	publication.Media = media
	publication.Operations.Ledger.Pool = batch
	if identities, ok := publication.Identities.(metadata.GuardedPublicationIdentities); ok {
		identities.Resolver.Pool = batch
		publication.Identities = identities
	}
	return media, publication
}

var sqlstateCode = regexp.MustCompile(`^[0-9A-Z]{5}$`)

// retentionFailureReason names a retention failure. The pass joins one error
// per work class, so a failure without a stable code is classified by the
// SQLSTATE class of the first database error found in the joined branches.
func retentionFailureReason(err error) string {
	_, reason := StartupFailure(err)
	if reason != "unclassified_failure" {
		return reason
	}
	if class := sqlstateClass(err); class != "" {
		return class
	}
	return reason
}

func sqlstateClass(err error) string {
	switch e := err.(type) {
	case nil:
		return ""
	case *pgconn.PgError:
		if sqlstateCode.MatchString(e.Code) {
			return "sqlstate_class_" + strings.ToLower(e.Code[:2])
		}
	}
	switch wrapped := err.(type) {
	case interface{ Unwrap() []error }:
		for _, branch := range wrapped.Unwrap() {
			if class := sqlstateClass(branch); class != "" {
				return class
			}
		}
	case interface{ Unwrap() error }:
		return sqlstateClass(wrapped.Unwrap())
	}
	return ""
}

package app

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/core/trading-charts/internal/config"
	"github.com/Sidiora-Technologies/KindleLaunch/core/trading-charts/internal/consumerhealth"
	"github.com/Sidiora-Technologies/KindleLaunch/core/trading-charts/internal/store"
	sharedhttp "github.com/Sidiora-Technologies/KindleLaunch/shared/http"
	"github.com/jackc/pgx/v5"
)

func newConsumerReadiness(cfg config.Config, name string, logger *slog.Logger, now func() time.Time) (*consumerhealth.State, error) {
	bound, err := cfg.ConsumerReadinessBound()
	if err != nil {
		return nil, err
	}
	return consumerhealth.New(name, bound, logger, now), nil
}

// The shared health handler masks check errors. Return only the public
// delivery identity here, never the wire payload or database error.
func deliveryReadiness(next http.Handler, exact *store.ExactStore, limit int, logger *slog.Logger, replayDenied func() bool) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/health/ready" || r.Method != http.MethodGet {
			next.ServeHTTP(w, r)
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), sharedhttp.ReadinessTimeout)
		defer cancel()
		var publication, category string
		var sequence, attempts int64
		err := exact.Pool.QueryRow(ctx, `SELECT publication_id,source_sequence,attempt_count,last_category
 FROM `+exact.Schema+`.chart_delivery_attempts WHERE NOT resolved AND (attempt_count >= $1 OR last_category IN ('integrity','inner_schema','authority','identity_conflict','partition_binding'))
 ORDER BY source_sequence LIMIT 1`, limit).Scan(&publication, &sequence, &attempts, &category)
		if errors.Is(err, pgx.ErrNoRows) {
			next.ServeHTTP(w, r)
			return
		}
		body := map[string]any{"status": "degraded", "checks": map[string]string{"accounting_consumer": "failed"}, "timestamp": time.Now().UTC().Format(time.RFC3339)}
		if err != nil {
			logger.ErrorContext(ctx, "chart delivery readiness query failed", "err", err)
		} else {
			logger.ErrorContext(ctx, "chart delivery unresolved", "class", category, "publication", publication, "sequence", sequence, "attempts", attempts)
			if replayDenied() {
				body["replay"] = "permission_denied"
			}
			field := "exhausted_delivery"
			if attempts < int64(limit) {
				field = "held_delivery"
			}
			body[field] = map[string]any{"class": category, "publication": publication, "sequence": sequence, "attempts": attempts}
		}
		sharedhttp.WriteJSON(w, http.StatusServiceUnavailable, body)
	})
}

func statementReadiness(next http.Handler, statements *consumerhealth.Statements) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodGet && r.URL.Path == "/health/ready" {
			if failures := statements.Failures(); len(failures) > 0 {
				sharedhttp.WriteJSON(w, http.StatusServiceUnavailable, map[string]any{"status": "degraded", "checks": failures, "timestamp": time.Now().UTC().Format(time.RFC3339)})
				return
			}
		}
		next.ServeHTTP(w, r)
	})
}

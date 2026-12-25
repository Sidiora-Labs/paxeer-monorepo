package app

import (
	"errors"
	"log/slog"
	"time"

	mediastore "github.com/Sidiora-Technologies/KindleLaunch/media/gateway/internal/storage"
	"github.com/google/uuid"
)

type mediaFailureKey struct{ step, id string }
type mediaFailure struct {
	last time.Time
	seen bool
}
type mediaFailures map[mediaFailureKey]mediaFailure

// Owned by the object worker goroutine. Track failures across pages so a
// different page on the next tick does not look like a recovery.
func (f mediaFailures) report(logger *slog.Logger, now time.Time, step string, successes int, err error) {
	var failed []error
	if batch, ok := err.(interface{ Unwrap() []error }); ok {
		failed = batch.Unwrap()
	} else if err != nil {
		failed = []error{err}
	}
	for _, cause := range failed {
		key := mediaFailureKey{step: step, id: "unknown"}
		var asset *mediastore.AssetError
		if errors.As(cause, &asset) {
			if id, e := uuid.Parse(asset.ID); e == nil {
				key.id = id.String()
			}
		}
		state, active := f[key]
		if !active || now.Sub(state.last) >= time.Hour {
			reason := "unavailable"
			switch {
			case errors.Is(cause, mediastore.ErrConflict):
				reason = "conflict"
			case errors.Is(cause, mediastore.ErrRestricted):
				reason = "restricted"
			}
			logger.Warn("media object deletion pending", "step", step, "asset_id", key.id, "reason", reason)
			state.last = now
		}
		state.seen = true
		f[key] = state
	}
	if successes+len(failed) >= mediastore.MediaBatchSize || ((step == "import" || step == "deletion_intake") && errors.Is(err, mediastore.ErrUnavailable)) {
		return
	}
	for key, state := range f {
		if key.step != step {
			continue
		}
		if !state.seen {
			logger.Info("media object worker recovered", "step", step, "asset_id", key.id)
			delete(f, key)
		} else {
			state.seen = false
			f[key] = state
		}
	}
}

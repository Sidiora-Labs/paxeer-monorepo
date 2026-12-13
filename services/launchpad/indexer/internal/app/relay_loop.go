package app

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/shared/delivery"
	"github.com/jackc/pgx/v5/pgconn"
)

const (
	// relayPollInterval recovers missed signals, retries and other writers.
	relayPollInterval = 100 * time.Millisecond
	// relayMinBackoff and relayMaxBackoff bound the retry delay after a failed
	// pass; the delay doubles on each consecutive failure and resets on success.
	relayMinBackoff = time.Second
	relayMaxBackoff = 30 * time.Second
	// relayFailureBudget is how long consecutive failures are tolerated before
	// the relay ends the process.
	relayFailureBudget = 10 * time.Minute
)

// relayRunner is the part of delivery.Relay the loop drives.
type relayRunner interface {
	RunOnce(context.Context) error
}

// relayClock supplies time to the relay loop so tests can replace it.
type relayClock interface {
	Now() time.Time
	After(time.Duration) <-chan time.Time
}

type systemRelayClock struct{}

func (systemRelayClock) Now() time.Time                         { return time.Now() }
func (systemRelayClock) After(d time.Duration) <-chan time.Time { return time.After(d) }

// relayConfigurationMessages are the relay, store and fence errors that report
// invalid wiring. They carry no sentinel, so they are matched by their text.
var relayConfigurationMessages = map[string]bool{
	"delivery: invalid relay configuration":                   true,
	"delivery: invalid store configuration":                   true,
	"delivery: invalid lease bounds":                          true,
	"delivery: invalid retry bounds":                          true,
	"delivery: recovery epoch guard required":                 true,
	"delivery: transaction required":                          true,
	"queue: recovery guard and existing transaction required": true,
	"queue: invalid recovery authority":                       true,
}

// relayNonTransient reports why err cannot be cured by retrying the relay, or
// "" when a retry is safe. The relay's claim lease makes every retry safe; only
// configuration, authorization and a real restoration epoch change end the
// process at once.
func relayNonTransient(err error) string {
	if err == nil {
		return ""
	}
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) {
		switch {
		case pgErr.Code == "55000":
			return "epoch change"
		case pgErr.Code == "42501" || (len(pgErr.Code) == 5 && pgErr.Code[:2] == "28"):
			return "authorization"
		case pgErr.Code == "3F000" || pgErr.Code == "42P01" || pgErr.Code == "42883":
			return "configuration"
		}
	}
	if errors.Is(err, delivery.ErrAuthorization) {
		return "authorization"
	}
	if relayConfigurationError(err) {
		return "configuration"
	}
	return ""
}

func relayConfigurationError(err error) bool {
	if err == nil {
		return false
	}
	if relayConfigurationMessages[err.Error()] {
		return true
	}
	switch u := err.(type) {
	case interface{ Unwrap() []error }:
		for _, e := range u.Unwrap() {
			if relayConfigurationError(e) {
				return true
			}
		}
	case interface{ Unwrap() error }:
		return relayConfigurationError(u.Unwrap())
	}
	return false
}

// runRelayLoop drives relay until ctx ends, returning nil, or until a failure
// must end the process, returning that failure. A failed pass is logged with
// its retry delay and retried after a backoff of 1s doubling to 30s; a
// successful pass resets the backoff. Cancellation is not a failure.
func runRelayLoop(ctx context.Context, relay relayRunner, clock relayClock, logger *slog.Logger, committed <-chan struct{}) error {
	if relay == nil || clock == nil || logger == nil {
		return errors.New("indexer: relay loop requires a relay, a clock and a logger")
	}
	wait := relayPollInterval
	backoff := relayMinBackoff
	var failingSince time.Time
	failures := 0
	for {
		if ctx.Err() != nil {
			return nil
		}
		// A commit may wake an idle relay, never defeat a failure backoff.
		var wake <-chan struct{}
		if failures == 0 {
			wake = committed
		}
		select {
		case <-wake:
		case <-ctx.Done():
			return nil
		case <-clock.After(wait):
		}
		err := relay.RunOnce(ctx)
		if ctx.Err() != nil {
			return nil
		}
		if err == nil {
			if failures > 0 {
				logger.Info("durable relay recovered", slog.Int("failures", failures))
			}
			failures, backoff, wait = 0, relayMinBackoff, relayPollInterval
			continue
		}
		if errors.Is(err, context.Canceled) {
			wait = relayPollInterval
			continue
		}
		now := clock.Now()
		if failures == 0 {
			failingSince = now
		}
		failures++
		if class := relayNonTransient(err); class != "" {
			logger.Error("durable relay stopped", slog.Any("err", err), slog.String("class", class))
			return fmt.Errorf("%s: %w", class, err)
		}
		if failing := now.Sub(failingSince); failing >= relayFailureBudget {
			logger.Error("durable relay stopped", slog.Any("err", err),
				slog.Int("failures", failures), slog.Duration("failingFor", failing))
			return fmt.Errorf("failing for %s: %w", failing.Truncate(time.Second), err)
		}
		logger.Error("durable relay failed", slog.Any("err", err),
			slog.Duration("retryDelay", backoff), slog.Int("failures", failures))
		wait = backoff
		backoff = min(backoff*2, relayMaxBackoff)
	}
}

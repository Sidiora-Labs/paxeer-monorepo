package consumerhealth

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/shared/canonicalsource"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/delivery"
)

// MaxRetryPartitions caps retained hashed retry identities; overflow makes the
// retry partition gauge a lower bound until the process restarts.
const MaxRetryPartitions = 10000

const SourceUnavailableClass = "source_unavailable"

var ErrNoProgress = errors.New("accounting consumer has failed deliveries without progress")

type Snapshot struct {
	LastSuccess         time.Time
	LastError           time.Time
	ErrorClass          string
	ConsecutiveFailures uint64
	RetryPartitions     int
	RetryOverflow       bool
}

type State struct {
	mu          sync.Mutex
	name        string
	bound       time.Duration
	now         func() time.Time
	started     time.Time
	logger      *slog.Logger
	snapshot    Snapshot
	retries     map[[sha256.Size]byte][sha256.Size]byte
	retryGroups map[[sha256.Size]byte]int
	failed      bool
	unavailable bool
	source      sourceHealth
}

func New(name string, bound time.Duration, logger *slog.Logger, now func() time.Time) *State {
	if logger == nil {
		logger = slog.Default()
	}
	if now == nil {
		now = time.Now
	}
	return &State{name: name, bound: bound, now: now, started: now(), logger: logger, retries: make(map[[sha256.Size]byte][sha256.Size]byte), retryGroups: make(map[[sha256.Size]byte]int)}
}

func ErrorClass(err error) string {
	var integrity *delivery.IntegrityFailure
	switch {
	case errors.As(err, &integrity):
		return string(integrity.Class)
	case errors.Is(err, delivery.ErrAuthorization):
		return "authorization"
	case errors.Is(err, delivery.ErrSchema):
		return "schema"
	case errors.Is(err, delivery.ErrIntegrity):
		return "integrity"
	case errors.Is(err, delivery.ErrLease):
		return "lease"
	case errors.Is(err, delivery.ErrGap):
		return "gap"
	case errors.Is(err, context.DeadlineExceeded):
		return "timeout"
	case errors.Is(err, context.Canceled):
		return "cancelled"
	default:
		return "transient"
	}
}

func (s *State) RecordDelivery(ctx context.Context, err error, class string, wire []byte) {
	if ctx.Err() != nil && errors.Is(err, context.Canceled) {
		return
	}
	s.Record(err, class, RetryKey(wire))
}

// Record observes a completed delivery or wallet pass. Keys are hashed before
// retention; neither snapshots nor metrics contain pool or wallet addresses.
func (s *State) Record(err error, class string, keys ...string) {
	if s == nil {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	now := s.now()
	s.failed = err != nil
	if err == nil {
		s.snapshot.LastSuccess = now
		s.snapshot.ConsecutiveFailures = 0
	} else {
		s.snapshot.LastError = now
		s.snapshot.ErrorClass = class
		if s.snapshot.ConsecutiveFailures < ^uint64(0) {
			s.snapshot.ConsecutiveFailures++
		}
	}
	for _, key := range keys {
		if key == "" {
			continue
		}
		digest := sha256.Sum256([]byte(key))
		if err == nil {
			if group, exists := s.retries[digest]; exists {
				delete(s.retries, digest)
				s.retryGroups[group]--
				if s.retryGroups[group] == 0 {
					delete(s.retryGroups, group)
				}
			}
			continue
		}
		if _, exists := s.retries[digest]; exists {
			continue
		}
		if len(s.retries) == MaxRetryPartitions {
			s.snapshot.RetryOverflow = true
			continue
		}
		groupKey := key
		if parts := strings.SplitN(key, ":", 3); len(parts) >= 2 {
			groupKey = parts[1]
		}
		group := sha256.Sum256([]byte(groupKey))
		s.retries[digest] = group
		s.retryGroups[group]++
	}
	s.snapshot.RetryPartitions = len(s.retryGroups)
	s.evaluate(now)
}

func (s *State) age(now time.Time) time.Duration {
	last := s.snapshot.LastSuccess
	if last.IsZero() {
		last = s.started
	}
	return max(time.Duration(0), now.Sub(last))
}

func (s *State) evaluate(now time.Time) bool {
	unavailable := s.failed && s.age(now) > s.bound
	if unavailable != s.unavailable {
		s.unavailable = unavailable
		s.logger.Info("accounting consumer readiness changed", "consumer", s.name, "ready", !unavailable, "error_class", s.snapshot.ErrorClass, "consecutive_failures", s.snapshot.ConsecutiveFailures, "last_success_age_seconds", s.age(now).Seconds())
	}
	return unavailable
}

func (s *State) Check(ctx context.Context) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.sourceCheck(); err != nil {
		return err
	}
	if s.evaluate(s.now()) {
		return ErrNoProgress
	}
	return nil
}

func (s *State) Snapshot() Snapshot {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.snapshot
}

// Metrics appends consumer gauges to the existing service telemetry response.
func Metrics(next http.Handler, service, environment, zone string, states ...*State) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		next.ServeHTTP(w, r)
		if r.Method != http.MethodGet {
			return
		}
		for _, state := range states {
			if state == nil {
				continue
			}
			snapshot := state.Snapshot()
			timestamp := func(t time.Time) float64 {
				if t.IsZero() {
					return 0
				}
				return float64(t.UnixNano()) / float64(time.Second)
			}
			overflow := float64(0)
			if snapshot.RetryOverflow {
				overflow = 1
			}
			values := []struct {
				name  string
				value float64
			}{
				{"consumer_last_success_timestamp_seconds", timestamp(snapshot.LastSuccess)},
				{"consumer_last_error_timestamp_seconds", timestamp(snapshot.LastError)},
				{"consumer_consecutive_failures", float64(snapshot.ConsecutiveFailures)},
				{"consumer_retry_partitions", float64(snapshot.RetryPartitions)},
				{"consumer_retry_tracking_overflow", overflow},
			}
			for _, value := range values {
				if _, err := fmt.Fprintf(w, "%s{service=%q,environment=%q,zone=%q,consumer=%q} %g\n", value.name, service, environment, zone, state.name, value.value); err != nil {
					return
				}
			}
			if _, err := fmt.Fprintf(w, "consumer_last_error_info{service=%q,environment=%q,zone=%q,consumer=%q,error_class=%q} 1\n", service, environment, zone, state.name, snapshot.ErrorClass); err != nil {
				return
			}
			if !writeSourceMetrics(w, service, environment, zone, state) {
				return
			}
		}
	})
}

// Canonical source reporting cadence and messages.
const (
	// SourceStopInterval is how often a consumer held by its canonical source
	// says why it does not advance.
	SourceStopInterval = time.Minute
	// SourceHeartbeatInterval is the cadence of the canonical source info
	// heartbeat.
	SourceHeartbeatInterval = 5 * time.Minute

	SourceStoppedMessage   = "canonical source not current; consumer does not advance"
	SourceHeartbeatMessage = "canonical source heartbeat"
)

// ErrSourceNotCurrent reports a canonical source that is behind or
// unavailable; readiness fails with it while the reading lasts.
var ErrSourceNotCurrent = errors.New("canonical source not current")

// sourceStates is the export order of canonical_source_state.
var sourceStates = []canonicalsource.State{canonicalsource.StateCurrent, canonicalsource.StateBehind, canonicalsource.StateUnavailable}

type sourceHealth struct {
	reading   canonicalsource.Freshness
	read      bool
	stopped   time.Time
	heartbeat time.Time
}

// SourceError carries the canonical source reading that holds a consumer.
func SourceError(f canonicalsource.Freshness) error {
	return fmt.Errorf("%w: state=%s lag_blocks=%d typed_height=%d head_height=%d lease_alive=%t", ErrSourceNotCurrent, f.State, f.LagBlocks, f.TypedHeight, f.HeadHeight, f.LeaseAlive)
}

func sourceAttrs(name string, f canonicalsource.Freshness) []any {
	return []any{
		slog.String("consumer", name),
		slog.String("state", string(f.State)),
		slog.Int64("typed_height", f.TypedHeight),
		slog.Int64("head_height", f.HeadHeight),
		slog.Int64("lag_blocks", f.LagBlocks),
		slog.Bool("lease_alive", f.LeaseAlive),
	}
}

// RecordSource keeps the latest canonical source reading for readiness and
// metrics. While the source is not current it says why at most once per
// SourceStopInterval; every SourceHeartbeatInterval it logs the reading.
func (s *State) RecordSource(f canonicalsource.Freshness) {
	if s == nil {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	now := s.now()
	s.source.reading, s.source.read = f, true
	if f.State != canonicalsource.StateCurrent {
		if s.source.stopped.IsZero() || now.Sub(s.source.stopped) >= SourceStopInterval {
			s.logger.Warn(SourceStoppedMessage, sourceAttrs(s.name, f)...)
			s.source.stopped = now
		}
	} else {
		s.source.stopped = time.Time{}
	}
	if s.source.heartbeat.IsZero() || now.Sub(s.source.heartbeat) >= SourceHeartbeatInterval {
		s.logger.Info(SourceHeartbeatMessage, sourceAttrs(s.name, f)...)
		s.source.heartbeat = now
	}
}

// Idle clears a failed state when the consumer has nothing to process (no
// enrolled wallet): failures of work that no longer exists do not hold
// readiness. It does not claim a success.
func (s *State) Idle() {
	if s == nil {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.failed = false
	s.snapshot.ConsecutiveFailures = 0
	clear(s.retries)
	clear(s.retryGroups)
	s.snapshot.RetryPartitions = 0
	s.evaluate(s.now())
}

// sourceCheck is the readiness verdict of the latest source reading; the
// caller holds s.mu.
func (s *State) sourceCheck() error {
	if !s.source.read || s.source.reading.State == canonicalsource.StateCurrent {
		return nil
	}
	return SourceError(s.source.reading)
}

func (s *State) sourceReading() (canonicalsource.Freshness, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.source.reading, s.source.read
}

// writeSourceMetrics appends the canonical source gauges of a consumer that
// has a reading: the typed height, its distance to the newest healthy head,
// and the state as one series per state. It reports false on a write error.
func writeSourceMetrics(w io.Writer, service, environment, zone string, state *State) bool {
	reading, ok := state.sourceReading()
	if !ok {
		return true
	}
	labels := fmt.Sprintf("service=%q,environment=%q,zone=%q,consumer=%q", service, environment, zone, state.name)
	if _, err := fmt.Fprintf(w, "canonical_source_typed_height{%s} %d\ncanonical_source_head_distance_blocks{%s} %d\n", labels, reading.TypedHeight, labels, reading.LagBlocks); err != nil {
		return false
	}
	for _, candidate := range sourceStates {
		value := 0
		if reading.State == candidate {
			value = 1
		}
		if _, err := fmt.Fprintf(w, "canonical_source_state{%s,state=%q} %d\n", labels, candidate, value); err != nil {
			return false
		}
	}
	return true
}

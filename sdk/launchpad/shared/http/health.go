package http

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"regexp"
	"runtime"
	"sync"
	"time"

	"github.com/go-chi/chi/v5"
)

// Check is a readiness probe returning nil when the dependency is healthy.
type Check func(ctx context.Context) error

// HealthDeps wires the readiness checks (parity with TS HealthDependencies).
// Decoupled from concrete pgx/redis types so http stays dependency-light.
type HealthDeps struct {
	DB     Check
	Redis  Check
	Custom map[string]Check
	State  Check
	// Advisory checks report a dependency the service keeps serving without,
	// such as a canonical source that is behind: a failing advisory is listed
	// under "advisories" with its word and never changes the status or the
	// HTTP code. Advisory names share the namespace of the other checks.
	Advisory map[string]Check
	// Logger receives readiness failure causes. Nil uses the default logger.
	Logger *slog.Logger
	// Now is the clock of the advisory log interval. Nil uses time.Now.
	Now func() time.Time
}

// Advisory words.
const (
	AdvisoryStatusBehind      = "behind"
	AdvisoryStatusUnavailable = "unavailable"
)

// AdvisoryLogInterval bounds how often an advisory whose word did not change
// is logged again.
const AdvisoryLogInterval = time.Minute

// AdvisoryBehindError marks an advisory failure as a dependency that answers
// but is behind by LagBlocks. Any other advisory failure is "unavailable".
type AdvisoryBehindError struct {
	LagBlocks int64
	Err       error
}

func (e *AdvisoryBehindError) Error() string {
	if e.Err != nil {
		return e.Err.Error()
	}
	return "behind by " + itoa(uint64(max(e.LagBlocks, 0))) + " blocks"
}

func (e *AdvisoryBehindError) Unwrap() error { return e.Err }

// AdvisoryBehind returns err marked as a dependency behind by lagBlocks.
func AdvisoryBehind(lagBlocks int64, err error) error {
	return &AdvisoryBehindError{LagBlocks: lagBlocks, Err: err}
}

// RegisterHealth registers /health, /health/live (liveness) and /health/ready
// (deep readiness). Ready returns 503 when any dependency check fails (i6);
// advisory checks are reported without failing readiness.
func RegisterHealth(r chi.Router, deps HealthDeps) {
	r.Get("/health", liveHandler)
	r.Get("/health/live", liveHandler)
	r.Get("/health/ready", readyHandler(deps))
}

func liveHandler(w http.ResponseWriter, _ *http.Request) {
	WriteJSON(w, http.StatusOK, map[string]any{
		"status":    "ok",
		"timestamp": time.Now().UTC().Format(time.RFC3339),
	})
}

const ReadinessTimeout = 2 * time.Second

var checkName = regexp.MustCompile(`^[a-z][a-z0-9_]{0,63}$`)

// advisoryLog keeps, per advisory, the last word logged and when.
type advisoryLog struct {
	mu     sync.Mutex
	now    func() time.Time
	logger *slog.Logger
	last   map[string]advisoryLogged
}

type advisoryLogged struct {
	word string
	at   time.Time
}

// record logs a failing advisory when its word changes and at most once per
// AdvisoryLogInterval otherwise, and logs the recovery once.
func (l *advisoryLog) record(ctx context.Context, name, word string, lag *int64, err error) {
	now := l.now()
	l.mu.Lock()
	prev, seen := l.last[name]
	say := false
	switch {
	case word == "":
		say = seen
		delete(l.last, name)
	case !seen || prev.word != word || now.Sub(prev.at) >= AdvisoryLogInterval:
		say = true
		l.last[name] = advisoryLogged{word: word, at: now}
	}
	l.mu.Unlock()
	if !say {
		return
	}
	if word == "" {
		l.logger.InfoContext(ctx, "readiness advisory cleared", "check", name, "status", "ok", "previous", prev.word)
		return
	}
	attrs := []any{"check", name, "status", word}
	if lag != nil {
		attrs = append(attrs, "lag_blocks", *lag)
	}
	attrs = append(attrs, "err", err)
	l.logger.WarnContext(ctx, "readiness advisory", attrs...)
}

// classifyAdvisory names the word of a failing advisory and its lag, if any.
func classifyAdvisory(err error) (string, *int64) {
	var behind *AdvisoryBehindError
	if errors.As(err, &behind) {
		lag := max(behind.LagBlocks, 0)
		return AdvisoryStatusBehind, &lag
	}
	return AdvisoryStatusUnavailable, nil
}

func readyHandler(deps HealthDeps) http.HandlerFunc {
	logger := deps.Logger
	if logger == nil {
		logger = slog.Default()
	}
	now := deps.Now
	if now == nil {
		now = time.Now
	}
	checks := map[string]Check{"database": deps.DB, "redis": deps.Redis}
	for name, check := range deps.Custom {
		if _, reserved := checks[name]; reserved || name == "lifecycle" {
			checks["invalid_registration"] = nil
			continue
		}
		checks[name] = check
	}
	if deps.State != nil {
		checks["lifecycle"] = deps.State
	}
	advisories := map[string]Check{}
	for name, check := range deps.Advisory {
		_, taken := checks[name]
		if taken || name == "lifecycle" || name == "invalid_registration" || name == "invalid_check" || name == "memory_alloc_mb" {
			checks["invalid_registration"] = nil
			continue
		}
		if !checkName.MatchString(name) {
			checks[name] = nil
			continue
		}
		if check == nil {
			// A missing advisory is a wiring fault, not a lagging source.
			checks[name] = nil
			continue
		}
		advisories[name] = check
	}
	reports := &advisoryLog{now: now, logger: logger, last: map[string]advisoryLogged{}}
	var mu sync.Mutex
	type readinessRun struct {
		done    chan struct{}
		expired chan struct{}
		err     error
	}
	inflight := map[string]*readinessRun{}
	return func(w http.ResponseWriter, r *http.Request) {
		failed := func(name, status string, err error) {
			logger.ErrorContext(r.Context(), "readiness check failed", "check", name, "status", status, "err", err)
		}
		ctx, cancel := context.WithTimeout(r.Context(), ReadinessTimeout)
		defer cancel()
		statuses := map[string]string{}
		listed := map[string]any{}
		advise := func(name string, err error) {
			if err == nil {
				reports.record(r.Context(), name, "", nil, nil)
				return
			}
			word, lag := classifyAdvisory(err)
			entry := map[string]any{"status": word}
			if lag != nil {
				entry["lag_blocks"] = *lag
			}
			listed[name] = entry
			reports.record(r.Context(), name, word, lag, err)
		}
		healthy := true
		start := func(name string, check Check) *readinessRun {
			mu.Lock()
			if run := inflight[name]; run != nil {
				mu.Unlock()
				return run
			}
			runCtx, runCancel := context.WithCancel(context.WithoutCancel(r.Context()))
			run := &readinessRun{done: make(chan struct{}), expired: make(chan struct{})}
			inflight[name] = run
			mu.Unlock()
			deadline := time.Now().Add(ReadinessTimeout)
			timer := time.AfterFunc(time.Until(deadline), func() {
				close(run.expired)
				runCancel()
			})
			go func() {
				var err error
				defer func() {
					if cause := recover(); cause != nil {
						err = fmt.Errorf("readiness_check_panicked: %v", cause)
					}
					// Publish expiry before done even if the timer callback is still pending.
					if !timer.Stop() {
						<-run.expired
					} else if !time.Now().Before(deadline) {
						close(run.expired)
					}
					runCancel()
					mu.Lock()
					run.err = err
					delete(inflight, name)
					close(run.done)
					mu.Unlock()
				}()
				err = check(runCtx)
			}()
			return run
		}
		type pendingRun struct {
			run      *readinessRun
			advisory bool
		}
		pending := map[string]pendingRun{}
		for name, check := range checks {
			if !checkName.MatchString(name) {
				failed(name, "failed", fmt.Errorf("invalid readiness check name"))
				statuses["invalid_check"] = "failed"
				healthy = false
				continue
			}
			if check == nil {
				failed(name, "missing", fmt.Errorf("readiness check missing or reserved registration"))
				statuses[name] = "missing"
				healthy = false
				continue
			}
			pending[name] = pendingRun{run: start(name, check)}
		}
		for name, check := range advisories {
			pending[name] = pendingRun{run: start(name, check), advisory: true}
		}
		wait := func(run *readinessRun) error {
			select {
			case <-run.expired:
				return context.DeadlineExceeded
			case <-run.done:
			case <-ctx.Done():
				// A later check may have finished while we waited on an earlier one.
				select {
				case <-run.done:
				default:
					return ctx.Err()
				}
			}
			// Expiry takes precedence when both channels are closed.
			select {
			case <-run.expired:
				return context.DeadlineExceeded
			default:
				return nil
			}
		}
		for name, p := range pending {
			timeout := wait(p.run)
			if p.advisory {
				if timeout != nil {
					advise(name, fmt.Errorf("readiness advisory timed out: %w", timeout))
				} else {
					advise(name, p.run.err)
				}
				continue
			}
			if timeout != nil {
				failed(name, "timeout", timeout)
				statuses[name] = "timeout"
				healthy = false
				continue
			}
			if p.run.err != nil {
				failed(name, "failed", p.run.err)
				statuses[name] = "failed"
				healthy = false
			} else {
				statuses[name] = "ok"
			}
		}
		var mem runtime.MemStats
		runtime.ReadMemStats(&mem)
		statuses["memory_alloc_mb"] = formatMB(mem.Alloc)
		status, code := "ok", http.StatusOK
		if !healthy {
			status, code = "degraded", http.StatusServiceUnavailable
		}
		body := map[string]any{"status": status, "timestamp": time.Now().UTC().Format(time.RFC3339), "checks": statuses}
		if len(listed) > 0 {
			body["advisories"] = listed
		}
		WriteJSON(w, code, body)
	}
}

func formatMB(b uint64) string {
	const mb = 1024 * 1024
	v := b / mb
	return itoa(v) + "MB"
}

func itoa(v uint64) string {
	if v == 0 {
		return "0"
	}
	var buf [20]byte
	i := len(buf)
	for v > 0 {
		i--
		buf[i] = byte('0' + v%10)
		v /= 10
	}
	return string(buf[i:])
}

package l16

import (
	"errors"
	"log/slog"
	"strings"
)

// Preserve the caller's error classification. Only fixed check names and
// validated identifier suffixes may cross the logging boundary.
type refusal struct {
	cause                      error
	reason, token, transaction string
}

func (r *refusal) Error() string { return r.cause.Error() }
func (r *refusal) Unwrap() error { return r.cause }

func suffix(id string) string {
	if !address.MatchString(id) && !hash.MatchString(id) {
		return ""
	}
	return id[len(id)-4:]
}

func partitionToken(partition string) string {
	parts := strings.Split(partition, ":")
	if len(parts) == 3 {
		return parts[2]
	}
	return ""
}

func diagnostic(err error, check, token, transaction string) *refusal {
	r := &refusal{err, check, suffix(token), suffix(transaction)}
	var prior *refusal
	if errors.As(err, &prior) {
		r.reason = prior.reason
		if prior.token != "" {
			r.token = prior.token
		}
		if prior.transaction != "" {
			r.transaction = prior.transaction
		}
	}
	return r
}

func unavailable(reason, token, transaction string) error {
	r := diagnostic(ErrBaselineUnavailable, reason, token, transaction)
	slog.Warn("portfolio baseline unavailable", "reason", r.reason, "token", r.token, "tx", r.transaction)
	return r
}

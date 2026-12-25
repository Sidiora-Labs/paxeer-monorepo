package receipt

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"github.com/ethereum/go-ethereum/common"
)

func qualificationLabel(value string) string {
	if value == "" || len(value) > 64 {
		return valueUnknown
	}
	for _, ch := range value {
		if ch != '_' && (ch < 'a' || ch > 'z') && (ch < 'A' || ch > 'Z') && (ch < '0' || ch > '9') {
			return valueUnknown
		}
	}
	return value
}

type qualificationIdentityError struct {
	role, kind, cause string
	address           common.Address
}

// qualificationReadError preserves a failed RPC read as distinct from a
// verified value mismatch. keepRange is only true when the node has not made
// the requested block or state available yet.
type qualificationReadError struct {
	err       error
	keepRange bool
}

func (e *qualificationReadError) Error() string {
	return fmt.Sprintf("%s: read failed: %v", ErrQualification, e.err)
}

func (e *qualificationReadError) Unwrap() error { return errors.Join(ErrQualification, e.err) }

func qualificationRead(err error, fallback error) error {
	if err == nil {
		return fallback
	}
	var existing *qualificationReadError
	if errors.As(err, &existing) {
		return err
	}
	if isQualificationRefusal(err) {
		return fallback
	}
	return &qualificationReadError{err: err, keepRange: isMissingBlockOrState(err)}
}

// IsTransientQualification reports a qualification refusal caused by an RPC
// read that did not produce a value. The processor retries it without shrinking
// the requested range.
func IsTransientQualification(err error) bool {
	var readErr *qualificationReadError
	return errors.As(err, &readErr) && readErr.keepRange
}

func isMissingBlockOrState(err error) bool {
	lower := strings.ToLower(err.Error())
	for _, phrase := range []string{"state unavailable", "state not available", "missing block", "unknown block", "block not found", "header not found", "pruned", "not found", "incomplete", "rate limit", "too many requests", "status code 429", "http 429"} {
		if strings.Contains(lower, phrase) {
			return true
		}
	}
	return false
}

// The contract answered with a refusal or an unusable value. These outcomes
// must never be retried as if the node had failed to answer.
func isQualificationRefusal(err error) bool {
	if errors.Is(err, context.DeadlineExceeded) {
		return false
	}
	if !errors.Is(err, ErrQualification) {
		return false
	}
	lower := strings.ToLower(err.Error())
	for _, phrase := range []string{"execution reverted", "revert", "empty", "malformed", "invalid response", "decode"} {
		if strings.Contains(lower, phrase) {
			return true
		}
	}
	// A bare ErrQualification is produced for empty, malformed, or wrong
	// contract values. Only a named transport/state reason is retryable.
	for _, phrase := range []string{"connection", "network", "eof", "reset", "broken pipe", "dial", "timeout", "range limit", "range_limit", "oversize", "oversized_body", "response exceeds", "state unavailable", "not found", "pruned", "rate limit", "too many requests", "status code 429", "http 429"} {
		if strings.Contains(lower, phrase) {
			return false
		}
	}
	return true
}

func (e *qualificationIdentityError) Error() string {
	return fmt.Sprintf("%s: role=%s kind=%s address=%s cause=%s", ErrQualification, e.role, e.kind, strings.ToLower(e.address.Hex()), e.cause)
}

func (e *qualificationIdentityError) Unwrap() error { return ErrQualification }

func qualificationRefusal(role, kind string, address common.Address, cause string) error {
	return &qualificationIdentityError{role: qualificationLabel(role), kind: qualificationLabel(kind), address: address, cause: cause}
}

func qualificationContext(err error, role, kind string, address common.Address, cause string) error {
	var refused *qualificationIdentityError
	if errors.As(err, &refused) {
		return refused
	}
	return qualificationRefusal(role, kind, address, cause)
}

func (e RPCCodeEpoch) refusal(cause string) error {
	return qualificationRefusal(e.Deployment.Role, e.Identity.Kind, e.Deployment.Address, cause)
}

func discoveryKind(role, kind string) string {
	if role != valueSidioraPool {
		return valueDirect
	}
	if kind == "" {
		return valueBeaconProxy
	}
	return kind
}

func (a *RPCQualification) discoveryKind(role string) string {
	for _, template := range a.options.Discovery {
		if template.Role == role {
			return discoveryKind(role, template.Kind)
		}
	}
	return valueUnknown
}

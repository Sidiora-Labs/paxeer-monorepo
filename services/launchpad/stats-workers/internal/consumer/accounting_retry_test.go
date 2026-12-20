package consumer

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net"
	"testing"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/shared/delivery"
	"github.com/jackc/pgx/v5/pgconn"
)

func TestRetryAccountingBatch(t *testing.T) {
	var logs bytes.Buffer
	prior := slog.Default()
	slog.SetDefault(slog.New(slog.NewJSONHandler(&logs, nil)))
	t.Cleanup(func() { slog.SetDefault(prior) })
	lock := &delivery.OrderedBatchFailure{EventID: "second", Cause: &pgconn.PgError{Code: "55P03"}}
	failures := []error{lock, &pgconn.PgError{Code: "40001"}, io.ErrUnexpectedEOF, &pgconn.PgError{Code: "08006"}, lock}
	var starts []time.Time
	err := RetryDelivery(t.Context(), "market accounting", nil, func() error {
		starts = append(starts, time.Now())
		return failures[len(starts)-1]
	})
	if err != lock || len(starts) != 5 {
		t.Fatalf("attempts %d: %v", len(starts), err)
	}
	dec := json.NewDecoder(&logs)
	for i, ms := range []int{0, 100, 300, 1000} {
		if got := starts[i+1].Sub(starts[i]); got < time.Duration(ms)*time.Millisecond {
			t.Fatalf("retry %d after %s", i+1, got)
		}
		var line map[string]any
		if err := dec.Decode(&line); err != nil {
			t.Fatal(err)
		}
		if line["level"] != "INFO" || line["job"] != "market accounting" || line["attempt"] != float64(i+1) || line["wait_ms"] != float64(ms) || i == 0 && (line["event_id"] != "second" || line["sqlstate"] != "55P03") {
			t.Fatal(line)
		}
	}
	var last map[string]any
	if err := dec.Decode(&last); err != nil || last["msg"] != "delivery retries exhausted, returning to slow recovery" || dec.More() {
		t.Fatal(last, err)
	}
}

func TestRetryDeliveryStops(t *testing.T) {
	lock := &pgconn.PgError{Code: "55P03"}
	for _, fatal := range []error{&delivery.IntegrityFailure{Cause: lock}, errors.Join(delivery.ErrSchema, lock), errors.Join(delivery.ErrAuthorization, io.EOF), errors.Join(delivery.ErrIntegrity, lock), delivery.ErrSequenceAhead, &pgconn.PgError{Code: "23505"}, &pgconn.PgError{Code: "42501"}} {
		calls := 0
		err := RetryDelivery(t.Context(), "search", nil, func() error { calls++; return fatal })
		if err != fatal || calls != 1 {
			t.Fatal(err, calls)
		}
	}
	calls := 0
	err := RetryDelivery(t.Context(), "search", nil, func() error {
		calls++
		if calls == 1 {
			return net.ErrClosed
		}
		return nil
	})
	if err != nil || calls != 2 {
		t.Fatal(err, calls)
	}
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	calls = 0
	err = RetryDelivery(ctx, "search", nil, func() error {
		calls++
		if calls == 2 {
			cancel()
		}
		return lock
	})
	if !errors.Is(err, context.Canceled) || calls != 2 {
		t.Fatal(err, calls)
	}
}

func TestRetryStatementTimeout(t *testing.T) {
	timeout := &delivery.OrderedBatchFailure{EventID: "first", Cause: &pgconn.PgError{Code: "57014", Message: "canceling statement due to statement timeout"}}
	calls := 0
	if err := RetryDelivery(t.Context(), "market accounting", nil, func() error {
		calls++
		if calls == 1 {
			return timeout
		}
		return nil
	}); err != nil || calls != 2 {
		t.Fatal(err, calls)
	}
	for _, err := range []error{&pgconn.PgError{Code: "57014", Message: "canceling statement due to user request"}, errors.Join(timeout, io.EOF), &delivery.IntegrityFailure{Cause: timeout}} {
		if transientAccountingError(err) {
			t.Fatal(err)
		}
	}
}

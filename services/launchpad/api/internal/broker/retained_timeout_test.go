package broker

import (
	"context"
	"errors"
	"fmt"
	"maps"
	"testing"

	"github.com/jackc/pgx/v5/pgconn"
)

func TestRetainedReadTimeoutRestoresUnsentBatch(t *testing.T) {
	offsets := map[string]string{"a": "158", "b": "8"}
	m, err := NewPartitionReplay(offsets, map[string]string{"a": "160", "b": "9"})
	if err != nil {
		t.Fatal(err)
	}
	r := PostgresReplay{Machine: m, Cursor: CursorV2{Offsets: maps.Clone(offsets)}}
	timeout := fmt.Errorf("read: %w", &pgconn.PgError{Code: "57014", Message: "canceling statement due to statement timeout"})
	for range 2 {
		before := *m
		if err = m.Replay("a", "159", 120); err != nil {
			t.Fatal(err)
		}
		r.Cursor.Offsets["a"] = "159"
		if !r.retryRead(t.Context(), timeout, before, maps.Clone(offsets)) || m.frames != 0 || m.bytes != 0 || !maps.Equal(m.last, offsets) || !maps.Equal(r.Cursor.Offsets, offsets) {
			t.Fatal("partial replay survived timeout")
		}
	}
	for _, v := range [][2]string{{"a", "159"}, {"a", "160"}, {"b", "9"}} {
		if err = m.Replay(v[0], v[1], 120); err != nil {
			t.Fatal(err)
		}
		r.Cursor.Offsets[v[0]] = v[1]
	}
	if err = m.Complete(); err != nil {
		t.Fatal(err)
	}
	start := maps.Clone(r.Cursor.Offsets)
	r.Cursor.Offsets["a"] = "161"
	if !r.retryRead(t.Context(), timeout, *m, start) || m.State != Live || r.Cursor.Offsets["a"] != "160" {
		t.Fatal("lost live offset")
	}
	for _, e := range []error{ErrSequence, ErrFrame, errors.New("statement timeout"), &pgconn.PgError{Code: "57014", Message: "canceling statement due to user request"}} {
		if r.retryRead(t.Context(), e, *m, start) {
			t.Fatal(e)
		}
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if r.retryRead(ctx, timeout, *m, start) {
		t.Fatal("retried canceled subscription")
	}
	m.Close()
	if r.retryRead(t.Context(), timeout, *m, start) {
		t.Fatal("reopened closed subscription")
	}
}

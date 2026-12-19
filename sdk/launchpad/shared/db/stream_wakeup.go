package db

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5"
)

type streamAppendKey struct{}

// StreamAppend marks just the append statement. Its transaction may include
// multiple frames, other writes and a commit using a different context.
func StreamAppend(ctx context.Context) context.Context {
	return context.WithValue(ctx, streamAppendKey{}, true)
}

type streamWakeTracer struct{}

func (streamWakeTracer) TraceQueryStart(ctx context.Context, _ *pgx.Conn, _ pgx.TraceQueryStartData) context.Context {
	return ctx
}

func (streamWakeTracer) TraceQueryEnd(ctx context.Context, conn *pgx.Conn, result pgx.TraceQueryEndData) {
	// The connection is exclusively owned until Commit returns. Consume the
	// marker at the outer transaction boundary, including a failed commit.
	const pending = "api_stream_delivery"
	raw := conn.PgConn()
	state := raw.CustomData()
	if raw.TxStatus() != 'I' {
		if result.Err == nil && ctx.Value(streamAppendKey{}) == true {
			state[pending] = true
		}
		return
	}
	if state[pending] == nil {
		return
	}
	delete(state, pending)
	if result.Err != nil || result.CommandTag.String() != "COMMIT" {
		return
	}
	// Use the idle connection directly to avoid recursion and a second pool
	// checkout. Losing this hint cannot undo a commit or fail an acknowledgement.
	bounded, cancel := context.WithTimeout(context.Background(), 100*time.Millisecond)
	defer cancel()
	_, _ = raw.Exec(bounded, "NOTIFY api_stream_delivery").ReadAll()
}

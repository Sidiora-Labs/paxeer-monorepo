package app

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5"
)

// LISTEN is session state. Keep it off the request pool and subscribe before
// inspecting the ledger, including on reconnect, so no commit falls in a gap.
func (s *streamRelay) listen(ctx context.Context) *pgx.Conn {
	bounded, cancel := context.WithTimeout(ctx, time.Second)
	defer cancel()
	conn, err := pgx.ConnectConfig(bounded, s.pool.Config().ConnConfig)
	if err != nil {
		return nil
	}
	if _, err = conn.Exec(bounded, "LISTEN api_stream_delivery"); err == nil {
		return conn
	}
	closeListener(conn)
	return nil
}

func closeListener(conn *pgx.Conn) {
	if conn != nil {
		ctx, cancel := context.WithTimeout(context.Background(), time.Second)
		defer cancel()
		_ = conn.Close(ctx)
	}
}

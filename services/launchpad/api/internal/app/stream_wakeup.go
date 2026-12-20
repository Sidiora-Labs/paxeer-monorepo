package app

import (
	"context"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

// LISTEN is session state. Keep it off the request pool and subscribe before
// inspecting the ledger, including on reconnect, so no commit falls in a gap.
func (s *streamRelay) listen(ctx context.Context) *pgx.Conn {
	return listenDelivery(ctx, s.pool.Config().ConnConfig)
}

func listenDelivery(ctx context.Context, cfg *pgx.ConnConfig) *pgx.Conn {
	bounded, cancel := context.WithTimeout(ctx, time.Second)
	defer cancel()
	conn, err := pgx.ConnectConfig(bounded, cfg)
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

// A socket can already replay committed rows before the relay catches up.
// Wake that same reader for active trade topics without waiting for its poll.
func (a *App) watchTradeHeads(ctx context.Context) {
	var topics []string
	for _, c := range a.streamConsumers {
		if strings.HasPrefix(c.Subject, "market.trades.") {
			topics = append(topics, c.Subject)
		}
	}
	if len(topics) == 0 {
		return
	}
	for ctx.Err() == nil {
		a.followTradeHeads(ctx, topics)
		select {
		case <-ctx.Done():
			return
		case <-time.After(time.Second):
		}
	}
}

func (a *App) followTradeHeads(ctx context.Context, topics []string) {
	cfg := a.pool.Config().ConnConfig
	// Only this goroutine drives the session. A burst of empty hints during
	// the read needs just one more check, even if the query was already sent.
	dirty := true
	cfg.OnNotification = func(_ *pgconn.PgConn, n *pgconn.Notification) {
		if n.Channel == "api_stream_delivery" {
			dirty = true
		}
	}
	conn := listenDelivery(ctx, cfg)
	if conn == nil {
		return
	}
	defer closeListener(conn)
	seen := make(map[string]int64)
	for ctx.Err() == nil {
		if !dirty {
			if conn.PgConn().WaitForNotification(ctx) != nil {
				return
			}
			continue
		}
		dirty = false
		bounded, cancel := context.WithTimeout(ctx, time.Second)
		err := a.privateStream.WakeTradeHeads(bounded, conn, a.fanout, topics, seen)
		cancel()
		if err != nil {
			return
		}
	}
}

// Package client consumes the unfiltered kernel stream.
package client

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"strconv"
	"time"

	"github.com/Sidiora-Labs/Paxeer-X-Network/tools/kstream/internal/feed"
	"github.com/gorilla/websocket"
)

type Event = feed.Event
type Tx = feed.Tx
type Log = feed.Log

type Client struct {
	URL, Token string
	Next       uint64
	Handle     func(Event) error
	Refill     func(context.Context, uint64, uint64) error
}

var ErrGap = errors.New("committed refill required")
var ErrOrder = errors.New("invalid stream order")

func (c *Client) apply(ctx context.Context, e Event) error {
	if e.V != 1 {
		return ErrOrder
	}
	switch e.Type {
	case "tx":
		if e.Tx == nil || e.Seq < c.Next {
			return ErrOrder
		}
		if e.Seq > c.Next {
			if err := c.apply(ctx, feed.Gap(c.Next, e.Seq-1, "jump")); err != nil {
				return err
			}
		}
	case "gap":
		if e.FromSeq != c.Next || e.ToSeq < c.Next {
			return ErrOrder
		}
		if err := c.Handle(e); err != nil {
			return err
		}
		if c.Refill == nil {
			return ErrGap
		}
		if err := c.Refill(ctx, c.Next, e.ToSeq); err != nil {
			return err
		}
		c.Next = e.ToSeq + 1
		return nil
	case "open", "seal", "committed":
		if e.LastSeq == nil {
			return ErrOrder
		}
	default:
		return ErrOrder
	}
	if err := c.Handle(e); err != nil {
		return err
	}
	if e.Type == "tx" {
		c.Next++
	}
	return nil
}

// Run retries network errors. A handler error stops delivery before advancing Next.
func (c *Client) Run(ctx context.Context) error {
	u, err := url.Parse(c.URL)
	if err != nil {
		return err
	}
	if c.Next == 0 || u.RawQuery != "" || c.Handle == nil {
		return errors.New("expected endpoint, handler and positive cursor")
	}
	for delay := 100 * time.Millisecond; ; delay = min(delay*2, 5*time.Second) {
		u.RawQuery = "from=" + strconv.FormatUint(c.Next, 10)
		ws, res, err := websocket.DefaultDialer.DialContext(ctx, u.String(), http.Header{"Authorization": {"Bearer " + c.Token}})
		if res != nil && res.StatusCode >= 400 && res.StatusCode < 500 {
			return errors.New(res.Status)
		}
		if err == nil {
			stop := context.AfterFunc(ctx, func() { ws.Close() })
			err = c.read(ctx, ws)
			stop()
			ws.Close()
			if err != nil {
				return err
			}
			delay = 100 * time.Millisecond
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(delay):
		}
	}
}
func (c *Client) read(ctx context.Context, ws *websocket.Conn) error {
	ws.SetReadLimit(48 << 20)
	ping := ws.PingHandler()
	ws.SetPingHandler(func(s string) error { ws.SetReadDeadline(time.Now().Add(20 * time.Second)); return ping(s) })
	for first := true; ; first = false {
		ws.SetReadDeadline(time.Now().Add(20 * time.Second))
		kind, b, err := ws.ReadMessage()
		if err != nil {
			return nil
		}
		var e Event
		if kind != websocket.TextMessage || json.Unmarshal(b, &e) != nil {
			return ErrOrder
		}
		if first {
			if e.V != 1 || e.Type != "hello" || e.Hello == nil || e.Chain != 125 {
				return ErrOrder
			}
			if err = c.Handle(e); err != nil {
				return err
			}
			continue
		}
		if err = c.apply(ctx, e); err != nil {
			return err
		}
	}
}

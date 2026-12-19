package main

import (
	"crypto/subtle"
	"crypto/tls"
	"encoding/hex"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"log"
	"net"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/Sidiora-Labs/Paxeer-X-Network/node/sequencer/wal"
	"github.com/Sidiora-Labs/Paxeer-X-Network/tools/kstream/internal/feed"
	"github.com/gorilla/websocket"
)

type hub struct {
	*store
	pins   feed.Pins
	secret string
	tokens []string
	writer chan struct{}
}

func (h *hub) decode(batch []feed.Packet, head uint64) ([]feed.Event, error) {
	out := make([]feed.Event, 0, len(batch))
	for _, p := range batch {
		var e feed.Event
		if p.Gap != "" {
			switch p.Gap {
			case "overflow", "unconfirmed", "wal":
			default:
				return nil, errors.New("unknown gap reason")
			}
			if p.Last <= head || len(p.Entry) != 0 {
				return nil, errors.New("invalid gap")
			}
			e = feed.Gap(head+1, p.Last, p.Gap)
		} else {
			entry, err := wal.DecodeEntry(p.Entry)
			if err != nil {
				return nil, err
			}
			e.V = 1
			switch a := entry.(type) {
			case *wal.Accept:
				if a.Seq != head+1 {
					return nil, errors.New("not contiguous")
				}
				e, err = h.pins.Transaction(a, p.At)
				if err != nil {
					return nil, err
				}
			case *wal.Open:
				e.Type = "open"
				e.Height = a.Height
				last := head
				e.LastSeq = &last
			case *wal.Seal:
				e.Type = "seal"
				e.Height = a.Height
				e.LastSeq = &a.ToSeq
			case *wal.Committed:
				e.Type = "committed"
				e.Height = a.Height
				e.LastSeq = &a.LastSeq
			default:
				return nil, errors.New("unexpected entry")
			}
		}
		if e.End() != 0 {
			head = e.End()
		}
		out = append(out, e)
	}
	return out, nil
}
func (h *hub) ingest(c net.Conn) {
	defer c.Close()
	c.SetDeadline(time.Now().Add(5 * time.Second))
	var hello feed.Handshake
	if feed.Receive(c, &hello, 4096) != nil || hello.V != 1 || subtle.ConstantTimeCompare([]byte(hello.Secret), []byte(h.secret)) != 1 {
		h.rejected.Add(1)
		return
	}
	select {
	case h.writer <- struct{}{}:
		defer func() { <-h.writer }()
	default:
		return
	}
	h.Lock()
	head := h.head
	h.Unlock()
	for {
		c.SetDeadline(time.Now().Add(15 * time.Second))
		if feed.Send(c, feed.Ack{Head: head}) != nil {
			return
		}
		var batch []feed.Packet
		if feed.Receive(c, &batch, 16<<20) != nil {
			return
		}
		if len(batch) > 129 {
			return
		}
		if len(batch) == 0 {
			continue
		}
		rows, err := h.decode(batch, head)
		if err != nil {
			h.rejected.Add(1)
			log.Print(err)
			return
		}
		if err = h.append(rows); err != nil {
			log.Fatal(err)
		}
		head = h.head
	}
}

func valid(s string, n int) bool {
	if s == "" {
		return true
	}
	if len(s) != 2+2*n || !strings.HasPrefix(s, "0x") {
		return false
	}
	_, err := hex.DecodeString(s[2:])
	return err == nil
}
func matches(e feed.Event, addr, topic string) bool {
	if e.Tx == nil || addr == "" && topic == "" {
		return true
	}
	for _, l := range e.Logs {
		if (addr == "" || strings.EqualFold(addr, l.Address)) && (topic == "" || len(l.Topics) > 0 && strings.EqualFold(topic, l.Topics[0])) {
			return true
		}
	}
	return false
}

func (h *hub) stream(w http.ResponseWriter, r *http.Request) {
	ok := 0
	for _, t := range h.tokens {
		ok |= subtle.ConstantTimeCompare([]byte("Bearer "+t), []byte(r.Header.Get("Authorization")))
	}
	if ok != 1 {
		h.rejected.Add(1)
		http.Error(w, "unauthorized", 401)
		return
	}
	q := r.URL.Query()
	addr, topic := q.Get("address"), q.Get("topic0")
	next, err := strconv.ParseUint(q.Get("from"), 10, 64)
	if q.Has("from") && (err != nil || next == 0) || !valid(addr, 20) || !valid(topic, 32) {
		http.Error(w, "invalid query", 400)
		return
	}
	var send func([]byte) error
	done := make(chan struct{})
	if r.URL.Path == "/ws" {
		up := websocket.Upgrader{}
		c, err := up.Upgrade(w, r, nil)
		if err != nil {
			return
		}
		defer c.Close()
		c.SetReadLimit(128)
		go func() {
			defer close(done)
			for {
				if _, _, err := c.ReadMessage(); err != nil {
					return
				}
			}
		}()
		send = func(b []byte) error {
			c.SetWriteDeadline(time.Now().Add(5 * time.Second))
			if b == nil {
				return c.WriteMessage(websocket.PingMessage, nil)
			}
			return c.WriteMessage(websocket.TextMessage, b)
		}
	} else {
		w.Header().Set("Content-Type", "text/event-stream")
		w.Header().Set("Cache-Control", "no-cache")
		w.Header().Set("X-Accel-Buffering", "no")
		rc := http.NewResponseController(w)
		send = func(b []byte) error {
			rc.SetWriteDeadline(time.Now().Add(5 * time.Second))
			if b == nil {
				_, err = fmt.Fprint(w, ": ping\n\n")
			} else {
				_, err = fmt.Fprintf(w, "data: %s\n\n", b)
			}
			if err != nil {
				return err
			}
			return rc.Flush()
		}
	}
	emit := func(e feed.Event) error { b, _ := json.Marshal(e); return send(b) }
	sub := &subscription{queue: make(chan *record, 1024), slow: make(chan struct{})}
	h.Lock()
	h.expire(time.Now().UnixMilli())
	hello := h.hello()
	if next == 0 {
		next = h.head + 1
	}
	var replay []*record
	if next <= h.head {
		// Copy only the requested suffix. Marks do not advance a cursor.
		start := len(h.history)
		for start > 0 {
			n := h.history[start-1].Event.End()
			if n != 0 && n < next {
				break
			}
			start--
		}
		replay = append(replay, h.history[start:]...)
	}
	h.subs[sub] = true
	h.Unlock()
	defer func() { h.Lock(); delete(h.subs, sub); h.Unlock() }()
	if emit(hello) != nil {
		return
	}
	if next < hello.OldestSeq {
		if emit(feed.Gap(next, hello.OldestSeq-1, "retention")) != nil {
			return
		}
		next = hello.OldestSeq
	}
	tick := time.NewTicker(5 * time.Second)
	defer tick.Stop()
	for {
		select {
		case <-sub.slow:
			h.Lock()
			head := h.head
			h.Unlock()
			if next <= head {
				emit(feed.Gap(next, head, "slow"))
			}
			return
		default:
		}
		var rec *record
		if len(replay) > 0 {
			rec = replay[0]
			replay[0] = nil
			replay = replay[1:]
		} else {
			select {
			case <-r.Context().Done():
				return
			case <-done:
				return
			case <-tick.C:
				if send(nil) != nil {
					return
				}
				continue
			case rec = <-sub.queue:
			}
		}
		e := rec.Event
		if e.End() != 0 {
			if e.End() < next {
				continue
			}
			if e.Type == "gap" && next > e.FromSeq {
				e.FromSeq = next
				next = e.ToSeq + 1
				if emit(e) != nil {
					return
				}
				continue
			}
			next = e.End() + 1
		} else if e.LastSeq != nil && *e.LastSeq+1 < next {
			continue
		}
		if matches(e, addr, topic) && send(rec.data) != nil {
			return
		}
	}
}
func (h *hub) status(w http.ResponseWriter, r *http.Request) {
	h.Lock()
	head, lag, n := h.head, h.lag, len(h.subs)
	h.Unlock()
	if r.URL.Path == "/metrics" {
		fmt.Fprintf(w, "kstream_transactions_total %d\nkstream_gaps_total %d\nkstream_slow_total %d\nkstream_rejected_total %d\nkstream_subscribers %d\nkstream_head %d\nkstream_lag_ms %d\n", h.total.Load(), h.gaps.Load(), h.slow.Load(), h.rejected.Load(), n, head, lag)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]any{"headSeq": head, "lagMs": lag, "subscribers": n})
}
func main() {
	listen := flag.String("ingest", "127.0.0.1:9443", "TLS relay address")
	port := flag.Uint("port", 9444, "subscriber loopback port")
	dir := flag.String("dir", "segments", "private journal directory")
	keep := flag.Duration("keep", 10*time.Minute, "retention")
	cert := flag.String("cert", "hub.crt", "server certificate")
	key := flag.String("key", "hub.key", "server private key")
	secret := flag.String("secret", "secret", "ingest credential file")
	tokens := flag.String("tokens", "tokens", "one product token per line")
	pins := flag.String("pins", "pins", "verified receipt key set")
	flag.Parse()
	check := func(err error) {
		if err != nil {
			log.Fatal(err)
		}
	}
	if *keep <= 0 {
		log.Fatal("invalid retention")
	}
	h := &hub{writer: make(chan struct{}, 1)}
	var err error
	h.secret, err = feed.Secret(*secret)
	check(err)
	t, err := feed.Secret(*tokens)
	check(err)
	h.tokens = strings.Fields(t)
	for _, token := range h.tokens {
		if len(token) < 32 || token == h.secret {
			log.Fatal("invalid product token")
		}
	}
	h.pins, err = feed.Load(*pins)
	check(err)
	pair, err := tls.LoadX509KeyPair(*cert, *key)
	check(err)
	l, err := tls.Listen("tcp", *listen, &tls.Config{Certificates: []tls.Certificate{pair}, MinVersion: tls.VersionTLS13})
	check(err)
	h.store, err = restore(*dir, *keep)
	check(err)
	mux := http.NewServeMux()
	mux.HandleFunc("GET /ws", h.stream)
	mux.HandleFunc("GET /sse", h.stream)
	mux.HandleFunc("GET /healthz", h.status)
	mux.HandleFunc("GET /metrics", h.status)
	srv := http.Server{Addr: fmt.Sprintf("127.0.0.1:%d", *port), Handler: mux, ReadHeaderTimeout: 5 * time.Second}
	go func() { log.Fatal(srv.ListenAndServe()) }()
	slots := make(chan struct{}, 16)
	for {
		c, err := l.Accept()
		check(err)
		select {
		case slots <- struct{}{}:
			go func() { defer func() { <-slots }(); h.ingest(c) }()
		default:
			c.Close()
		}
	}
}

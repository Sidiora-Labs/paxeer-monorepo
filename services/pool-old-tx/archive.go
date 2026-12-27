package main

import (
	"bytes"
	"container/list"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

const (
	retention        = 10 * time.Minute
	failureRetention = 5 * time.Second
	maxEntries       = 4096
	maxBytes         = 16 << 20
	// Reserve 50 ms of the two-second budget for returning the pool response.
	archiveTimeout = 1950 * time.Millisecond
)

type entry struct {
	key
	result  []byte // nil suppresses another lookup, never supplies an answer
	expires time.Time
	order   *list.Element
}

type flight struct {
	done   chan struct{}
	result []byte
}

type memory struct {
	requests, nulls atomic.Uint64
	sync.Mutex
	entries  map[key]*entry
	fifo     list.List
	bytes    int
	pending  map[key]*flight
	starts   [2]time.Time
	failures int
	resume   time.Time

	asked, found, missed, failed, foreign, refused, paused uint64
}

func (m *memory) stats() map[string]uint64 {
	m.Lock()
	defer m.Unlock()
	return map[string]uint64{
		"requests": m.requests.Load(), "nulls": m.nulls.Load(), "archive_asked": m.asked,
		"found": m.found, "archive_null": m.missed, "failed": m.failed, "foreign": m.foreign,
		"refused": m.refused, "paused": m.paused,
	}
}

func (m *memory) drop(e *entry) {
	m.fifo.Remove(e.order)
	delete(m.entries, e.key)
	m.bytes -= len(e.method) + len(e.hash) + len(e.result)
}

func (m *memory) remember(k key, b []byte, now time.Time, valid bool) {
	ttl := retention
	if !valid { // An honest null also has a nil result.
		ttl = failureRetention
	}
	e := &entry{key: k, result: b, expires: now.Add(ttl)}
	e.order = m.fifo.PushBack(e)
	m.entries[k] = e
	m.bytes += len(k.method) + len(k.hash) + len(b)
	for len(m.entries) > maxEntries || m.bytes > maxBytes {
		m.drop(m.fifo.Front().Value.(*entry))
	}
}

// Check both limits and reserve a slot atomically. Never sleep for capacity.
func (m *memory) allow(now time.Time) bool {
	if now.Before(m.resume) {
		m.paused++
		return false
	}
	if now.Sub(m.starts[0]) < time.Second {
		m.refused++
		return false
	}
	m.starts[0], m.starts[1] = m.starts[1], now
	m.asked++
	return true
}

func (h *helper) lookup(ctx context.Context, k key) []byte {
	h.Lock()
	now := time.Now()
	if e := h.entries[k]; e != nil {
		if now.Before(e.expires) {
			h.Unlock()
			return e.result
		}
		h.drop(e)
	}
	f := h.pending[k]
	if f == nil {
		if !h.allow(now) {
			h.Unlock()
			return nil
		}
		f = &flight{done: make(chan struct{})}
		h.pending[k] = f
		// A disconnected first caller must not cancel other callers' shared lookup.
		go h.fetch(k, f, now.Add(archiveTimeout))
	}
	h.Unlock()
	timer := time.NewTimer(time.Until(now.Add(archiveTimeout)))
	defer timer.Stop()
	select {
	case <-f.done:
		return f.result
	case <-ctx.Done():
		return nil
	case <-timer.C:
		return nil
	}
}

func (h *helper) fetch(k key, f *flight, deadline time.Time) {
	ctx, cancel := context.WithDeadline(context.Background(), deadline)
	defer cancel()
	b, outcome := h.ask(ctx, k)
	h.Lock()
	defer h.Unlock()
	now := time.Now()
	valid := outcome == validAnswer && now.Before(deadline)
	if !valid {
		if outcome == foreignAnswer {
			h.foreign++
		}
		b = nil
		h.failed++
		h.failures++
		if h.failures == 3 {
			h.resume = now.Add(time.Minute)
			h.failures = 0
		}
	} else {
		h.failures = 0
		if b == nil {
			h.missed++
		} else {
			h.found++
		}
	}
	h.remember(k, b, now, valid)
	delete(h.pending, k)
	f.result = b
	close(f.done)
}

type archiveOutcome uint8

const (
	failedAnswer archiveOutcome = iota
	foreignAnswer
	validAnswer
)

func (h *helper) ask(ctx context.Context, k key) ([]byte, archiveOutcome) {
	// The only interpolated values are the allow-listed method and validated hex.
	body := fmt.Sprintf(`{"jsonrpc":"2.0","id":1,"method":"%s","params":["%s"]}`, k.method, k.hash)
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, h.archive.String(), bytes.NewBufferString(body))
	if err != nil {
		return nil, failedAnswer
	}
	req.GetBody = nil
	req.Header.Set("Content-Type", "application/json")
	resp, err := h.transport.RoundTrip(req)
	if err != nil {
		return nil, failedAnswer
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, failedAnswer
	}
	b, err := io.ReadAll(io.LimitReader(resp.Body, maxBytes+1))
	if err != nil || len(b) > maxBytes {
		return nil, failedAnswer
	}
	value, id := result(b)
	if (id != nil || value != nil) && !bytes.Equal(id, []byte("1")) {
		return nil, foreignAnswer
	}
	if bytes.Equal(value, []byte("null")) {
		return nil, validAnswer
	}
	// EVM transactions and receipts must be objects.
	if len(value) == 0 || value[0] != '{' {
		return nil, failedAnswer
	}
	field := "hash"
	if k.method == "eth_getTransactionReceipt" {
		field = "transactionHash"
	}
	var object map[string]json.RawMessage
	var hash string
	if json.Unmarshal(value, &object) != nil || json.Unmarshal(object[field], &hash) != nil || !strings.EqualFold(hash, k.hash) {
		return nil, foreignAnswer
	}
	return value, validAnswer
}

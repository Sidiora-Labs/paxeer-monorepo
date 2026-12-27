package main

import (
	"context"
	"fmt"
	"testing"
	"time"
)

func TestFIFO(t *testing.T) {
	h := newHelper(nil, nil)
	now := time.Now()
	k := func(i int) key { return key{"eth_getTransactionReceipt", fmt.Sprintf("0x%064x", i)} }
	for i := 0; i < maxEntries; i++ {
		h.remember(k(i), nil, now, true)
	}
	h.lookup(context.Background(), k(0))
	h.remember(k(maxEntries), nil, now, true)
	if len(h.entries) != maxEntries || h.entries[k(0)] != nil || h.entries[k(1)] == nil {
		t.Fatal("entry eviction was not FIFO")
	}
	h.remember(k(maxEntries+1), make([]byte, maxBytes/2), now, true)
	h.remember(k(maxEntries+2), make([]byte, maxBytes/2), now, true)
	if len(h.entries) != 1 || h.entries[k(maxEntries+2)] == nil || h.bytes > maxBytes {
		t.Fatal("byte eviction was not FIFO")
	}
}

func TestExpiry(t *testing.T) {
	for _, tc := range []struct {
		result []byte
		valid  bool
		ttl    time.Duration
	}{
		{nil, false, 5 * time.Second},
		{nil, true, 10 * time.Minute},
		{[]byte("{}"), true, 10 * time.Minute},
	} {
		h := newHelper(nil, nil)
		k := key{"eth_getTransactionByHash", "test"}
		now := time.Now()
		h.remember(k, tc.result, now, tc.valid)
		if got := h.entries[k].expires.Sub(now); got != tc.ttl {
			t.Fatalf("retention %v, want %v", got, tc.ttl)
		}
		if got := h.lookup(context.Background(), k); string(got) != string(tc.result) {
			t.Fatal("wrong cached result")
		}
		h.entries[k].expires = now
		h.resume = now.Add(time.Minute) // observe a cache miss without doing I/O
		if h.lookup(context.Background(), k) != nil || h.paused != 1 || len(h.entries) != 0 || h.bytes != 0 {
			t.Fatal("expired entry was used")
		}
	}
}

func TestSlidingWindow(t *testing.T) {
	var m memory
	now := time.Now()
	for i, ms := range []int{0, 700, 999, 1000, 1699, 1700} {
		if m.allow(now.Add(time.Duration(ms)*time.Millisecond)) != (i != 2 && i != 4) {
			t.Fatalf("wrong admission at %d ms", ms)
		}
	}
}

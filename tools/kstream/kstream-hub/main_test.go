package main

import (
	"encoding/json"
	"github.com/Sidiora-Labs/Paxeer-X-Network/tools/kstream/internal/feed"
	"net/http"
	"net/http/httptest"
	"os"
	"testing"
	"time"
)

func TestRecovery(t *testing.T) {
	dir := t.TempDir()
	s, err := restore(dir, time.Minute)
	if err != nil {
		t.Fatal(err)
	}
	if err = s.append([]feed.Event{feed.Gap(1, 3, "test")}); err != nil {
		t.Fatal(err)
	}
	if _, err = s.file.Write([]byte{0, 0}); err != nil {
		t.Fatal(err)
	}
	s.file.Close()
	s, err = restore(dir, time.Minute)
	if err != nil || s.head != 3 {
		t.Fatal(err)
	}
	if err = s.append([]feed.Event{feed.Gap(4, 4, "test")}); err != nil {
		t.Fatal(err)
	}
	path := s.file.Name()
	s.file.Close()
	f, err := os.OpenFile(path, os.O_WRONLY, 0)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = f.WriteAt([]byte{0}, 8); err != nil {
		t.Fatal(err)
	}
	f.Close()
	if _, err = restore(dir, time.Minute); err == nil {
		t.Fatal("corruption skipped")
	}
}
func TestSlowSubscriber(t *testing.T) {
	s := store{subs: map[*subscription]bool{}}
	slow := &subscription{queue: make(chan *record, 1), slow: make(chan struct{})}
	fast := &subscription{queue: make(chan *record, 2), slow: make(chan struct{})}
	s.subs[slow] = true
	s.subs[fast] = true
	for i := uint64(1); i <= 2; i++ {
		s.apply(&record{Event: feed.Gap(i, i, "test")})
	}
	select {
	case <-slow.slow:
	default:
		t.Fatal("missing pressure signal")
	}
	if len(fast.queue) != 2 || s.slow.Load() != 1 {
		t.Fatal("fast client delayed")
	}
}
func TestAuthorizationAndFilters(t *testing.T) {
	h := hub{store: &store{}, tokens: []string{"valid"}}
	for _, path := range []string{"/sse", "/ws"} {
		w := httptest.NewRecorder()
		r := httptest.NewRequest(http.MethodGet, path, nil)
		r.Header.Set("Authorization", "Bearer invalid")
		h.stream(w, r)
		if w.Code != 401 {
			t.Fatal(w.Code)
		}
	}
	var e feed.Event
	if err := json.Unmarshal([]byte(`{"type":"tx","logs":[{"address":"a","topics":["1"]},{"address":"b","topics":["2"]}]}`), &e); err != nil {
		t.Fatal(err)
	}
	if !matches(e, "A", "1") || matches(e, "a", "2") {
		t.Fatal("filter crossed logs")
	}
}

func TestHeadSurvivesRetention(t *testing.T) {
	dir := t.TempDir()
	s, err := restore(dir, time.Minute)
	if err != nil {
		t.Fatal(err)
	}
	if err = s.append([]feed.Event{feed.Gap(1, 7, "wal")}); err != nil {
		t.Fatal(err)
	}
	path := s.file.Name()
	old := time.Now().Add(-2 * time.Minute)
	if err = os.Chtimes(path, old, old); err != nil {
		t.Fatal(err)
	}
	s.born = old.UnixMilli()
	last := uint64(7)
	if err = s.append([]feed.Event{{V: 1, Type: "committed", Height: 12, LastSeq: &last}}); err != nil {
		t.Fatal(err)
	}
	s.file.Close()
	if _, err = os.Stat(path); !os.IsNotExist(err) {
		t.Fatal("old segment retained")
	}
	s, err = restore(dir, time.Minute)
	if err != nil || s.head != 7 || s.hello().OldestSeq != 8 {
		t.Fatal(err)
	}
}

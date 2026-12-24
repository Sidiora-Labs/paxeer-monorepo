package sse

import (
	"testing"

	"github.com/Sidiora-Technologies/KindleLaunch/core/api/internal/store"
)

func TestSSERankingFrameMatchesSnapshot(t *testing.T) {
	h := NewHub(Options{Visibility: store.Visibility{Coins: map[string]bool{"0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa": true}}})
	raw := []byte(`{"topic":"market.rankings.new","payload":{"items":[{"poolAddress":"0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","rank":1},{"poolAddress":"0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb","rank":2}]}}`)
	got, err := h.filterFrame(raw)
	if err != nil || string(got) == string(raw) {
		t.Fatalf("ranking frame was not filtered: %v %s", err, got)
	}
}

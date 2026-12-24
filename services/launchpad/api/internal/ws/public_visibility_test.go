package ws

import (
	"testing"

	"github.com/Sidiora-Technologies/KindleLaunch/core/api/internal/store"
)

const rankingFrameFixture = `{"eventId":"e","topic":"market.rankings.new","sequence":"1","revision":"1","occurredAt":"2026-12-23T00:00:00.000Z","watermark":null,"coalesced":false,"sourceSequenceFirst":null,"sourceSequenceLast":null,"payload":{"items":[{"poolAddress":"0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","rank":1},{"poolAddress":"0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb","rank":2}]}}`

func TestStreamRankingFrameMatchesSnapshot(t *testing.T) {
	h := NewHub(Options{Visibility: store.Visibility{Coins: map[string]bool{"0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa": true}}})
	filtered, err := h.filterFrame([]byte(rankingFrameFixture))
	if err != nil || string(filtered) == rankingFrameFixture || string(filtered) == "" {
		t.Fatalf("ranking frame was not filtered: %v %s", err, filtered)
	}
}

func TestStreamExcludedCoinOwnTopics(t *testing.T) {
	h := NewHub(Options{Visibility: store.Visibility{Coins: map[string]bool{"0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa": true}}})
	for _, topic := range []string{"market.price", "market.trades", "market.stats", "market.candles"} {
		raw := []byte(`{"topic":"` + topic + `.0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","payload":{"value":"1.20"}}`)
		got, err := h.filterFrame(raw)
		if err != nil || string(got) != string(raw) {
			t.Fatalf("%s changed: %s", topic, got)
		}
	}
}

func TestStreamFilteredCursorResumes(t *testing.T) {
	h := NewHub(Options{Visibility: store.Visibility{Coins: map[string]bool{"0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa": true}}})
	first, err := h.filterFrame([]byte(rankingFrameFixture))
	second, err2 := h.filterFrame([]byte(rankingFrameFixture))
	if err != nil || err2 != nil || string(first) != string(second) {
		t.Fatalf("filtered replay was not stable: %v %v", err, err2)
	}
}

func TestStreamExclusionsEmpty(t *testing.T) {
	raw := []byte(rankingFrameFixture)
	got, err := NewHub(Options{}).filterFrame(raw)
	if err != nil || string(got) != string(raw) {
		t.Fatalf("empty exclusions changed frame: %s", got)
	}
}

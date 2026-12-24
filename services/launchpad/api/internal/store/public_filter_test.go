package store

import (
	"encoding/json"
	"testing"
)

func TestFilterPublicRankingFrame(t *testing.T) {
	const excluded = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
	frame := []byte(`{"eventId":"e","topic":"market.rankings.new","sequence":"1","revision":"2","occurredAt":"2026-12-23T00:00:00.000Z","watermark":null,"coalesced":false,"sourceSequenceFirst":null,"sourceSequenceLast":null,"payload":{"category":"new","totalEligible":"3","items":[{"poolAddress":"0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb","rank":1,"score":"1.20"},{"poolAddress":"` + excluded + `","rank":2,"score":"2.30"},{"poolAddress":"0xcccccccccccccccccccccccccccccccccccccc","rank":3,"score":"3.40"}]}}`)
	got, err := FilterPublicRankingFrame(frame, Visibility{Coins: map[string]bool{excluded: true}})
	if err != nil {
		t.Fatal(err)
	}
	var envelope struct {
		Payload struct {
			Items []struct {
				Pool  string      `json:"poolAddress"`
				Rank  json.Number `json:"rank"`
				Score string      `json:"score"`
			} `json:"items"`
		} `json:"payload"`
	}
	if err := json.Unmarshal(got, &envelope); err != nil {
		t.Fatal(err)
	}
	if len(envelope.Payload.Items) != 2 || envelope.Payload.Items[0].Rank.String() != "1" || envelope.Payload.Items[1].Rank.String() != "2" || envelope.Payload.Items[0].Score != "1.20" {
		t.Fatalf("unexpected filtered frame: %s", got)
	}
}

func TestFilterPublicRankingFrameLeavesOtherTopicsByteEqual(t *testing.T) {
	frame := []byte(`{"topic":"market.price.0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","payload":{"rank":1}}`)
	got, err := FilterPublicRankingFrame(frame, Visibility{Coins: map[string]bool{"0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa": true}})
	if err != nil || string(got) != string(frame) {
		t.Fatalf("frame changed: %s", got)
	}
}

func TestParsePublicVisibilityDoesNotQuery(t *testing.T) {
	v, err := ParsePublicVisibility(`{"coins":["0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"],"accounts":[]}`)
	if err != nil || !v.Coins["0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"] {
		t.Fatalf("unexpected parsed visibility: %#v, %v", v, err)
	}
}

func BenchmarkFilterPublicRankingFrame100Entries(b *testing.B) {
	items := make([]map[string]any, 100)
	for i := range items {
		items[i] = map[string]any{"poolAddress": "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", "rank": i + 1, "score": json.Number("1.20")}
	}
	raw, err := json.Marshal(map[string]any{"topic": "market.rankings.new", "payload": map[string]any{"items": items}})
	if err != nil {
		b.Fatal(err)
	}
	v := Visibility{Coins: map[string]bool{"0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa": true}}
	b.ReportAllocs()
	for i := 0; i < b.N; i++ {
		if _, err := FilterPublicRankingFrame(raw, v); err != nil {
			b.Fatal(err)
		}
	}
}

func BenchmarkPublicFrameFilterStats(b *testing.B) {
	f := NewPublicFrameFilter(Visibility{Coins: map[string]bool{"0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa": true}})
	raw := []byte(`{"topic":"market.stats.0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","payload":{"price":"1.20"}}`)
	b.ReportAllocs()
	for i := 0; i < b.N; i++ {
		if _, err := f.Filter(raw); err != nil {
			b.Fatal(err)
		}
	}
}

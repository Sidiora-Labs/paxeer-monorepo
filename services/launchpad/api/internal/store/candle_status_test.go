package store

import (
	"encoding/json"
	"testing"
	"time"
)

func TestRefreshCandleStatusUsesReadTimeAndPreservesGaps(t *testing.T) {
	raw := json.RawMessage(`{"intervalEnd":300,"sourceWatermarkTimestamp":240,"completenessStatus":"live_interval"}`)
	for _, tc := range []struct {
		name, want string
		now        int64
	}{
		{"open", statusLiveInterval, 299},
		{"elapsed", statusIntervalElapsed, 301},
		{"covered", statusCompleteThroughWatermark, 301},
	} {
		t.Run(tc.name, func(t *testing.T) {
			input := raw
			if tc.name == "covered" {
				input = json.RawMessage(`{"intervalEnd":300,"sourceWatermarkTimestamp":300,"completenessStatus":"live_interval"}`)
			}
			out, err := refreshCandleStatus(input, time.Unix(tc.now, 0).UTC())
			if err != nil {
				t.Fatal(err)
			}
			var got map[string]any
			if err := json.Unmarshal(out, &got); err != nil || got["completenessStatus"] != tc.want {
				t.Fatalf("status=%v err=%v", got["completenessStatus"], err)
			}
		})
	}
	out, err := refreshCandleStatus(json.RawMessage(`{"intervalEnd":300,"sourceWatermarkTimestamp":240,"completenessStatus":"backfill_incomplete"}`), time.Unix(301, 0))
	if err != nil {
		t.Fatal(err)
	}
	var got map[string]any
	if err := json.Unmarshal(out, &got); err != nil || got["completenessStatus"] != statusBackfillIncomplete {
		t.Fatalf("gap status=%v err=%v", got["completenessStatus"], err)
	}
}

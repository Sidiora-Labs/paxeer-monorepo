package store

import (
	"encoding/json"
	"errors"
	"time"
)

const (
	statusLiveInterval             = "live_interval"
	statusIntervalElapsed          = "interval_elapsed"
	statusCompleteThroughWatermark = "complete_through_watermark"
	statusBackfillIncomplete       = "backfill_incomplete"
)

// refreshCandleStatus makes a stored candle's time-dependent state accurate at
// read time. The write snapshot remains the source of truth for its watermark
// and gap state, while an ended interval no longer stays live forever.
func refreshCandleStatus(raw json.RawMessage, now time.Time) (json.RawMessage, error) {
	var fields map[string]json.RawMessage
	if err := json.Unmarshal(raw, &fields); err != nil {
		return nil, err
	}
	var end, watermark int64
	if err := json.Unmarshal(fields["intervalEnd"], &end); err != nil {
		return nil, err
	}
	if end <= 0 {
		return nil, errors.New("invalid interval end")
	}
	if err := json.Unmarshal(fields["sourceWatermarkTimestamp"], &watermark); err != nil {
		return nil, err
	}
	if watermark < 0 {
		return nil, errors.New("invalid source watermark timestamp")
	}
	var prior string
	if err := json.Unmarshal(fields["completenessStatus"], &prior); err != nil {
		return nil, err
	}
	status := statusIntervalElapsed
	switch {
	case prior == statusBackfillIncomplete:
		status = statusBackfillIncomplete
	case now.Unix() < end:
		status = statusLiveInterval
	case watermark >= end:
		status = statusCompleteThroughWatermark
	}
	fields["completenessStatus"], _ = json.Marshal(status)
	return json.Marshal(fields)
}

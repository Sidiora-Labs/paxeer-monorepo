package store

import (
	"encoding/base64"
	"encoding/json"
	"fmt"

	"github.com/google/uuid"
)

// Bound the SQL read even when the requested limit is 2000. Four canonical
// prices with assets and source positions alone exceed 2 KiB per candle.
const candleCandidates = PublicJSONMaxBytes / 2048

// SignedCursorBytes includes the 115-byte claims and SHA-256 MAC.
const SignedCursorBytes = 115 + 32

type DevelopmentCandleCursor struct {
	Snapshot string `json:"snapshot"`
	Filter   string `json:"filter"`
	After    int64  `json:"after"`
}

// MarshalCandleResponse is also used to measure the empty envelope. Both
// paths emit compact items, fixed-width UUIDs and millisecond UTC times.
func (p AccountingPage) MarshalCandleResponse(requestID string, next *string) ([]byte, error) {
	var revision any
	if p.Revision != "" {
		revision = p.Revision
	}
	return json.Marshal(map[string]any{
		"requestId": requestID, "data": map[string]any{"items": p.Items, "snapshotId": p.SnapshotID, "seriesModelVersion": p.SeriesModelVersion},
		"watermark": p.Watermark, "revision": revision, "quality": "partial", "nextCursor": next, "generatedAt": p.GeneratedAt,
	})
}

type candleBudget struct{ used int }

func (b *candleBudget) fits(p AccountingPage, item json.RawMessage, cursorBytes int) (bool, error) {
	if len(p.Items) == 0 {
		body, err := p.MarshalCandleResponse(uuid.Nil.String(), nil)
		if err != nil {
			return false, err
		}
		b.used = len(body)
	} else {
		b.used++
	} // comma
	b.used += len(item)
	size := b.used
	if cursorBytes > 0 {
		size += cursorBytes + 2 - len("null")
	}
	if size <= PublicJSONMaxBytes {
		return true, nil
	}
	if len(p.Items) == 0 {
		return false, ErrDataIntegrity
	}
	return false, nil
}

func developmentCursorBytes(p AccountingPage, start int64) int {
	// The filter is the hex encoding of a 16-byte digest.
	raw, _ := json.Marshal(DevelopmentCandleCursor{p.SnapshotID, "00000000000000000000000000000000", start})
	return base64.RawURLEncoding.EncodedLen(len(raw))
}

// Keep log context limited to fixed check names and numeric bucket keys.
type CandleIntegrityError struct {
	Check string
	Start *int64
}

func (e *CandleIntegrityError) Error() string {
	if e.Start != nil {
		return fmt.Sprintf("%s check=%s candle_start=%d", ErrDataIntegrity, e.Check, *e.Start)
	}
	return fmt.Sprintf("%s check=%s", ErrDataIntegrity, e.Check)
}
func (e *CandleIntegrityError) Unwrap() error     { return ErrDataIntegrity }
func candleError(check string, start int64) error { return &CandleIntegrityError{check, &start} }

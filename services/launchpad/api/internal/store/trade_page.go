package store

import (
	"encoding/base64"
	"encoding/json"
	"fmt"

	"github.com/google/uuid"
)

func tradeError(check string) error {
	return fmt.Errorf("%w check=%s", ErrDataIntegrity, check)
}

func (p AccountingPage) MarshalTradeResponse(requestID string, next *string) ([]byte, error) {
	var revision any
	if p.Revision != "" {
		revision = p.Revision
	}
	return json.Marshal(map[string]any{
		"requestId": requestID, "data": map[string]any{"items": p.Items},
		"watermark": p.Watermark, "revision": revision, "quality": "partial", "nextCursor": next, "generatedAt": p.GeneratedAt,
	})
}

type tradeBudget struct {
	stored, wire int
}

func newTradeBudget(empty AccountingPage) (tradeBudget, error) {
	body, err := empty.MarshalTradeResponse(uuid.Nil.String(), nil)
	if err != nil {
		return tradeBudget{}, tradeError("response_envelope")
	}
	cursor := base64.RawURLEncoding.EncodedLen(SignedCursorBytes) + 2 - len("null")
	return tradeBudget{wire: len(body) + cursor}, nil
}

func (b *tradeBudget) take(stored, wire int) bool {
	if b.stored > 0 {
		wire++
	} // array separator
	if b.stored+stored > maxAccountingPageBytes || b.wire+wire > PublicJSONMaxBytes {
		return false
	}
	b.stored += stored
	b.wire += wire
	return true
}

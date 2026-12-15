package store

import (
	"encoding/base64"
	"encoding/json"
	"strings"
	"testing"

	"github.com/google/uuid"
)

func TestTradeBudgetCountsStoredAndWireBytes(t *testing.T) {
	p := AccountingPage{Items: []json.RawMessage{}, Revision: "123", Watermark: json.RawMessage("null")}
	b, err := newTradeBudget(p)
	if err != nil {
		t.Fatal(err)
	}
	item := json.RawMessage(`{"id":1}`)
	if !b.take(100, len(item)) || !b.take(maxAccountingPageBytes-100, len(item)) || b.take(1, 1) {
		t.Fatal("stored boundary")
	}
	p.Items = append(p.Items, item, item)
	cursor := strings.Repeat("a", base64.RawURLEncoding.EncodedLen(SignedCursorBytes))
	body, err := p.MarshalTradeResponse(uuid.NewString(), &cursor)
	if err != nil || len(body) != b.wire {
		t.Fatalf("wire bytes=%d counted=%d err=%v", len(body), b.wire, err)
	}
	b.stored = 2
	if b.take(1, PublicJSONMaxBytes-len(body)) || !b.take(1, PublicJSONMaxBytes-len(body)-1) {
		t.Fatal("wire boundary including comma")
	}
}

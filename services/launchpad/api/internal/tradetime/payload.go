// Package tradetime projects the block time onto validated market trade frames.
package tradetime

import (
	"encoding/json"
	"strconv"
	"strings"
	"time"
)

// Payload leaves stored stream bytes untouched. Both canonicalMarketTradeStreamUpdate
// and DevelopmentStream.appendTrades set occurredAt from the indexed block seconds.
func Payload(topic, occurredAt string, raw json.RawMessage) json.RawMessage {
	if !strings.HasPrefix(topic, "market.trades.") {
		return raw
	}
	at, err := time.Parse(time.RFC3339Nano, occurredAt)
	if err != nil || at.Unix() < 0 || at.Nanosecond() != 0 {
		return raw
	}
	var trade map[string]json.RawMessage
	if json.Unmarshal(raw, &trade) != nil || trade == nil || trade["blockTimestampSeconds"] != nil {
		return raw
	}
	trade["blockTimestampSeconds"] = json.RawMessage(strconv.Quote(strconv.FormatInt(at.Unix(), 10)))
	updated, err := json.Marshal(trade)
	if err != nil {
		return raw
	}
	return updated
}

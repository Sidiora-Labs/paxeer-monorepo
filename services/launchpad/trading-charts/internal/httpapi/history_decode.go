package httpapi

import (
	"bytes"
	"encoding/json"
	"regexp"
	"strconv"
	"strings"
	"time"

	v2 "github.com/Sidiora-Technologies/KindleLaunch/shared/interfaces/v2"
)

// The canonical origin marshals the generated v2 DTOs in declaration order.
// Recognize only that compact encoding. On any difference (including escaped
// strings, extra fields or a failed constraint), let the full schema reader
// decide acceptance and produce the original path-qualified error.
func canonicalPage(raw string, dst *v2.CandlesResponse) bool {
	const prefix = `{"data":{"items":[`
	d := candleDecoder{rest: raw}
	if !d.take(prefix) {
		return false
	}
	items := make([]v2.Candle, 0, min(len(raw)/4000+1, MaxCanonicalHistoryBars))
	if !d.take("]") {
		for {
			if len(items) == MaxCanonicalHistoryBars {
				return false
			}
			items = append(items, v2.Candle{})
			if !d.candle(&items[len(items)-1]) {
				return false
			}
			if d.take("]") {
				break
			}
			if !d.take(",") {
				return false
			}
		}
	}
	// Reuse the shared schema for the envelope. Round-trip equality excludes
	// duplicate keys, case aliases and a second items array overriding this one.
	if len(d.rest) > 16384 {
		return false
	}
	header := []byte(prefix + "]" + d.rest)
	var page v2.CandlesResponse
	if v2.ValidateJSON("CandlesResponse", header) != nil || json.Unmarshal(header, &page) != nil {
		return false
	}
	encoded, err := json.Marshal(page)
	if err != nil || !bytes.Equal(header, encoded) {
		return false
	}
	page.Data.Items = items
	*dst = page
	return true
}

type candleDecoder struct{ rest string }

func (d *candleDecoder) take(s string) bool {
	if !strings.HasPrefix(d.rest, s) {
		return false
	}
	d.rest = d.rest[len(s):]
	return true
}

// ASCII only. Byte lengths here are also schema character counts.
func (d *candleDecoder) text(key string, minLen, maxLen int) (string, bool) {
	if !d.take(key) || !d.take(`"`) {
		return "", false
	}
	for i := 0; i < len(d.rest) && i <= maxLen; i++ {
		c := d.rest[i]
		if c == '"' {
			s := d.rest[:i]
			d.rest = d.rest[i+1:]
			return s, i >= minLen
		}
		if c < ' ' || c >= 128 || c == '\\' {
			break
		}
	}
	return "", false
}

func (d *candleDecoder) enum(key string, out *string, options ...string) bool {
	s, ok := d.text(key, 1, 64)
	if !ok {
		return false
	}
	for _, v := range options {
		if s == v {
			*out = s
			return true
		}
	}
	return false
}

func (d *candleDecoder) optional(key string, out **string) bool {
	if !d.take(key) {
		return false
	}
	if d.take("null") {
		return true
	}
	s, ok := d.text("", 1, 256)
	*out = &s
	return ok
}

const maxUint256Text = "115792089237316195423570985008687907853269984665640564039457584007913129639935"

func decimalField[T ~string](d *candleDecoder, key string, out *T, width int, positive bool) bool {
	s, ok := d.text(key, 1, width)
	if !ok || s[0] == '0' && (positive || len(s) > 1) || width == 78 && len(s) == 78 && s > maxUint256Text {
		return false
	}
	for i := 0; i < len(s); i++ {
		if s[i] < '0' || s[i] > '9' {
			return false
		}
	}
	*out = T(s)
	return true
}

func (d *candleDecoder) nullableUint(key string, out **v2.UInt256) bool {
	if !d.take(key) {
		return false
	}
	if d.take("null") {
		return true
	}
	*out = new(v2.UInt256)
	return decimalField(d, "", *out, 78, false)
}

func (d *candleDecoder) hex(key string, out *string, width int) bool {
	s, ok := d.text(key, width, width)
	if !ok || !strings.HasPrefix(s, "0x") {
		return false
	}
	for i := 2; i < len(s); i++ {
		c := s[i]
		if !(c >= '0' && c <= '9' || c >= 'a' && c <= 'f' || c >= 'A' && c <= 'F') {
			return false
		}
	}
	*out = s
	return true
}

func (d *candleDecoder) timestamp(key string, out *string) bool {
	s, ok := d.text(key, 24, 24)
	if !ok || s[19] != '.' || s[23] != 'Z' || s[:4] == "0000" {
		return false
	}
	_, err := time.Parse(time.RFC3339Nano, s)
	*out = s
	return err == nil && s[13] == ':'
}

func (d *candleDecoder) position(p *v2.ChainPosition) bool {
	p.ChainId = "125"
	return d.hex(`{"blockHash":`, &p.BlockHash, 66) && d.take(`,"chainId":"125"`) &&
		decimalField(d, `,"height":`, &p.Height, 78, false) && decimalField(d, `,"logIndex":`, &p.LogIndex, 78, false) &&
		d.hex(`,"transactionHash":`, &p.TransactionHash, 66) && decimalField(d, `,"transactionIndex":`, &p.TransactionIndex, 78, false) && d.take("}")
}

func (d *candleDecoder) asset(a *v2.AssetRef) bool {
	if !d.take(`{"address":`) {
		return false
	}
	if !d.take("null") {
		a.Address = new(string)
		if !d.hex("", a.Address, 42) {
			return false
		}
	}
	if !d.optional(`,"chainId":`, &a.ChainId) || !d.optional(`,"currencyCode":`, &a.CurrencyCode) || !d.take(`,"decimals":`) {
		return false
	}
	if !d.take("null") {
		i := strings.IndexByte(d.rest, ',')
		if i < 1 || i > 3 || i > 1 && d.rest[0] == '0' {
			return false
		}
		n, err := strconv.ParseUint(d.rest[:i], 10, 8)
		if err != nil {
			return false
		}
		v := v2.SafeInteger(n)
		a.Decimals = &v
		d.rest = d.rest[i:]
	}
	return d.enum(`,"kind":`, &a.Kind, "native", "erc20", "fiat_display") && d.take("}")
}

func (d *candleDecoder) price(key string, p *v2.Price) bool {
	s := &p.Source
	if !d.take(key) || !d.take(`{"baseAsset":`) || !d.asset(&p.BaseAsset) ||
		!decimalField(d, `,"denominator":`, &p.Denominator, 512, true) || !decimalField(d, `,"numerator":`, &p.Numerator, 512, false) ||
		!d.take(`,"quoteAsset":`) || !d.asset(&p.QuoteAsset) ||
		!d.enum(`,"source":{"amountBasis":`, &s.AmountBasis, "paid_input", "effective_reserves", "provider_display") ||
		!d.enum(`,"kind":`, &s.Kind, "gross_execution", "post_swap_spot", "external_display") ||
		!d.timestamp(`,"observedAt":`, &s.ObservedAt) || !d.take(`,"position":`) {
		return false
	}
	if !d.take("null") {
		s.Position = new(v2.ChainPosition)
		if !d.position(s.Position) {
			return false
		}
	}
	return d.optional(`,"providerId":`, &s.ProviderId) && d.optional(`,"sourceEventId":`, &s.SourceEventId) &&
		d.optional(`,"sourceReference":`, &s.SourceReference) && d.take("}}")
}

var candleUUID = regexp.MustCompile(`(?i)^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)

func (d *candleDecoder) candle(c *v2.Candle) bool {
	if !decimalField(d, `{"buyVolumeUsdlRaw":`, &c.BuyVolumeUsdlRaw, 156, false) || !d.price(`,"close":`, &c.Close) ||
		!d.enum(`,"coverage":`, &c.Coverage, "complete", "partial") || !d.take(`,"firstPosition":`) || !d.position(&c.FirstPosition) ||
		!d.price(`,"high":`, &c.High) || !d.enum(`,"interval":`, &c.Interval, "1m", "5m", "15m", "1h", "4h", "1d", "1w") ||
		!d.nullableUint(`,"largeTradeCount":`, &c.LargeTradeCount) || !d.optional(`,"largeTradePolicyId":`, &c.LargeTradePolicyId) ||
		!d.nullableUint(`,"largeTradeThresholdUsdlRaw":`, &c.LargeTradeThresholdUsdlRaw) ||
		!d.take(`,"lastPosition":`) || !d.position(&c.LastPosition) || !d.price(`,"low":`, &c.Low) || !d.price(`,"open":`, &c.Open) ||
		!d.hex(`,"poolAddress":`, &c.PoolAddress, 42) || !decimalField(d, `,"revision":`, &c.Revision, 78, true) ||
		!decimalField(d, `,"sellVolumeUsdlRaw":`, &c.SellVolumeUsdlRaw, 156, false) {
		return false
	}
	var ok bool
	if c.SeriesModelVersion, ok = d.text(`,"seriesModelVersion":`, 0, 64); !ok {
		return false
	}
	if c.SnapshotId, ok = d.text(`,"snapshotId":`, 36, 36); !ok || !candleUUID.MatchString(c.SnapshotId) {
		return false
	}
	if !d.timestamp(`,"start":`, &c.Start) || !d.take(`,"synthetic":false`) ||
		!decimalField(d, `,"trades":`, &c.Trades, 78, true) || !d.nullableUint(`,"uniqueTraderCount":`, &c.UniqueTraderCount) ||
		!decimalField(d, `,"volumeTokenRaw":`, &c.VolumeTokenRaw, 156, false) || !decimalField(d, `,"volumeUsdlRaw":`, &c.VolumeUsdlRaw, 156, false) {
		return false
	}
	// CanonicalSeriesCandle appends string extensions allowed by v2.
	if d.take("}") {
		return true
	}
	for _, name := range []string{"algorithmVersion", "sourceWatermarkHeight", "intervalEnd", "completenessStatus", "provenance", "displayRevision", "correctionReason", "unknownActorTradeCount", "actorSemantics"} {
		if name == "correctionReason" && !strings.HasPrefix(d.rest, `,"correctionReason":`) {
			continue
		}
		if _, ok = d.text(`,"`+name+`":`, 0, 256); !ok {
			return false
		}
	}
	return d.take("}")
}

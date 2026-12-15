package decode

import (
	"encoding/binary"
	"fmt"

	"github.com/ethereum/go-ethereum/crypto"
)

// QuoteEvent contributes to protocol_events only. OrderExpired and
// OrderCancelled remain the single sources of order removals.
type QuoteEvent struct{ Fact }

func (QuoteEvent) Table() string { return "protocol_events" }

func quoteEvent(kind string) eventDecoder {
	return eventDecoder{kind, func(_ *batch, f Fact, r *reader) []Row {
		f.Kind = kind
		if kind != "QuoteExpiryPass" {
			f.Account = r.addr(userField)
		}
		return []Row{QuoteEvent{f}}
	}}
}

var quotePassTopic = crypto.Keccak256Hash([]byte("QuoteExpiryPass(uint64,uint32)"))
var expiredTopic = crypto.Keccak256Hash([]byte("OrderExpired(uint256,address,uint256)"))
var endedTopic = crypto.Keccak256Hash([]byte("QuoteLeaseEnded(address,uint64,uint8,uint16)"))

// Move only the authenticated synthetic prefix. Dedup has already checked
// identities. Keep the wire tx/log indexes, including on replay.
func executionOrder(logs []Log) error {
	for start := 0; start < len(logs); {
		end := start + 1
		for end < len(logs) && logs[end].BlockHash == logs[start].BlockHash {
			end++
		}
		firstSynthetic, pass := true, false
		for i := start; i < end; i++ {
			l := logs[i]
			if l.Address != PerpsAddress {
				continue
			}
			if len(l.Topics) == 0 || l.Topics[0] != quotePassTopic {
				if l.ReceiptKind == ReceiptPerpsEndBlock {
					firstSynthetic = false
				}
				continue
			}
			if !firstSynthetic || pass || l.ReceiptKind != ReceiptPerpsEndBlock || len(l.Topics) != 2 || !l.Topics[1].Big().IsUint64() || l.Topics[1].Big().Uint64() != l.BlockNumber || len(l.Data) != 32 {
				return fmt.Errorf("%w: invalid quote expiry header", ErrInvalidLog)
			}
			pass = true
			for _, b := range l.Data[:28] {
				if b != 0 {
					return fmt.Errorf("%w: invalid quote expiry count", ErrInvalidLog)
				}
			}
			n := int(binary.BigEndian.Uint32(l.Data[28:]))
			if n < 1 || n > 320 || n >= end-i {
				return fmt.Errorf("%w: truncated quote expiry pass", ErrInvalidLog)
			}
			for j := 1; j <= n; j++ {
				e := logs[i+j]
				if e.Address != PerpsAddress || e.ReceiptKind != ReceiptPerpsEndBlock || e.TxHash != l.TxHash || e.Index != l.Index+uint(j) || len(e.Topics) == 0 ||
					(e.Topics[0] != expiredTopic && e.Topics[0] != endedTopic) || j == n && e.Topics[0] != endedTopic {
					return fmt.Errorf("%w: invalid quote expiry member", ErrInvalidLog)
				}
			}
			prefix := append([]Log(nil), logs[i:i+n+1]...)
			copy(logs[start+n+1:i+n+1], logs[start:i])
			copy(logs[start:], prefix)
			i += n
		}
		start = end
	}
	return nil
}

package store

import (
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"strings"
	"sync"
)

// FilterPublicLists applies the public exclusion rule to structured list
// entries while retaining JSON numbers as their original decimal values.
func FilterPublicLists(value any, v Visibility) any {
	switch node := value.(type) {
	case []any:
		out := node[:0]
		for _, item := range node {
			if row, ok := item.(map[string]any); ok {
				if excludedListEntry(row, v) {
					continue
				}
				if _, ranked := row["rank"].(json.Number); ranked {
					row["rank"] = len(out) + 1
				}
			}
			out = append(out, FilterPublicLists(item, v))
		}
		return out
	case map[string]any:
		for key, child := range node {
			node[key] = FilterPublicLists(child, v)
		}
	}
	return value
}

func excludedListEntry(item map[string]any, v Visibility) bool {
	for key, value := range item {
		address, ok := value.(string)
		if !ok {
			continue
		}
		switch key {
		case "poolAddress", "tokenAddress", "pool", "token", "pool_address", "token_address", "coinAddress":
			if v.Coins[strings.ToLower(address)] {
				return true
			}
		case "wallet", "walletAddress", "authorWallet", "creatorWallet", "trader", "author", "creator", "holderAddress", "traderAddress":
			if v.Accounts[strings.ToLower(address)] {
				return true
			}
		}
	}
	return false
}

// FilterPublicRankingFrame filters only public ranking stream payloads. Other
// topics, and empty visibility, return the original bytes unchanged.
func FilterPublicRankingFrame(raw []byte, v Visibility) ([]byte, error) {
	if len(v.Coins)+len(v.Accounts) == 0 {
		return raw, nil
	}
	var envelope map[string]json.RawMessage
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.UseNumber()
	if err := dec.Decode(&envelope); err != nil {
		return nil, err
	}
	var topic string
	if err := json.Unmarshal(envelope["topic"], &topic); err != nil || !strings.HasPrefix(topic, "market.rankings.") {
		return raw, nil
	}
	var payload any
	payloadDecoder := json.NewDecoder(bytes.NewReader(envelope["payload"]))
	payloadDecoder.UseNumber()
	if err := payloadDecoder.Decode(&payload); err != nil {
		return nil, err
	}
	filteredPayload, err := json.Marshal(FilterPublicLists(payload, v))
	if err != nil {
		return nil, err
	}
	envelope["payload"] = filteredPayload
	return json.Marshal(envelope)
}

// PublicFrameFilter reuses filtered bytes for the same immutable frame across
// connections. The bound keeps this optimization from becoming an unbounded
// frame store.
type PublicFrameFilter struct {
	mu         sync.Mutex
	entries    map[[32]byte][]byte
	order      [][32]byte
	limit      int
	visibility Visibility
}

func NewPublicFrameFilter(v Visibility) *PublicFrameFilter {
	return &PublicFrameFilter{entries: make(map[[32]byte][]byte), limit: 256, visibility: v}
}

func (f *PublicFrameFilter) Filter(raw []byte) ([]byte, error) {
	if f == nil {
		return raw, nil
	}
	// Most stream traffic is a resource topic. Avoid hashing or decoding those
	// frames when the envelope already shows that it cannot be a ranking list.
	if !bytes.Contains(raw, []byte(`market.rankings.`)) {
		return raw, nil
	}
	key := sha256.Sum256(raw)
	f.mu.Lock()
	if cached, ok := f.entries[key]; ok {
		f.mu.Unlock()
		return cached, nil
	}
	f.mu.Unlock()
	filtered, err := FilterPublicRankingFrame(raw, f.visibility)
	if err != nil || bytes.Equal(filtered, raw) {
		return filtered, err
	}
	f.mu.Lock()
	if cached, ok := f.entries[key]; ok {
		f.mu.Unlock()
		return cached, nil
	}
	f.entries[key] = filtered
	f.order = append(f.order, key)
	if len(f.order) > f.limit {
		delete(f.entries, f.order[0])
		f.order = f.order[1:]
	}
	f.mu.Unlock()
	return filtered, nil
}

package httpapi

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"strconv"
	"strings"

	"github.com/Sidiora-Technologies/KindleLaunch/shared/accounting"
	interfaces "github.com/Sidiora-Technologies/KindleLaunch/shared/interfaces/v2"
	"github.com/redis/go-redis/v9"
)

type supplyReader interface {
	At(context.Context, string, interfaces.ChainPosition) (SupplySnapshot, error)
}

func supplyKey(token, hash string) string {
	return "chart:supply:125:" + strings.ToLower(token) + ":" + strings.ToLower(hash)
}

func supplyRevision(token, hash, total string, decimals int) string {
	digest := sha256.Sum256([]byte(strings.ToLower(token) + ":" + strings.ToLower(hash) + ":" + total + ":" + strconv.Itoa(decimals)))
	return hex.EncodeToString(digest[:])
}

// RecordSupply runs on verified fills, before publishing the candle. The fact
// is immutable even if the transaction rolls back: a different fork has a
// different hash. It can also be populated by replaying chart_inbox.fill.
func (s RPCSupplySource) RecordSupply(ctx context.Context, db *redis.Client, fill accounting.FillV1) error {
	p := interfaces.ChainPosition{ChainId: fill.Position.ChainID, Height: interfaces.UInt256(fill.Position.Height), BlockHash: fill.Position.BlockHash}
	key := supplyKey(fill.Token.Address, p.BlockHash)
	if n, err := db.Exists(ctx, key).Result(); err != nil || n != 0 {
		return err
	}
	fact, err := s.At(ctx, fill.Token.Address, p)
	if err != nil {
		return err
	}
	if fact.Decimals != int(fill.Token.Decimals) {
		return errors.New("historical token decimals disagree")
	}
	raw, err := json.Marshal(fact)
	if err != nil {
		return err
	}
	return db.Set(ctx, key, raw, 0).Err()
}

type storedSupply map[string]SupplySnapshot

func (facts storedSupply) At(_ context.Context, token string, p interfaces.ChainPosition) (SupplySnapshot, error) {
	fact, ok := facts[supplyKey(token, p.BlockHash)]
	if !ok || p.ChainId != "125" || fact.SourceBlock != string(p.Height) {
		return SupplySnapshot{}, errors.New("no historical supply")
	}
	return fact, nil
}

// Read all distinct OHLC blocks in one round trip. Missing facts preserve
// the existing per-bar unavailable response, including during Redis outages.
func readSupply(ctx context.Context, db *redis.Client, page CanonicalCandlePage) storedSupply {
	facts := storedSupply{}
	if db == nil {
		return facts
	}
	keys := []string{}
	seen := map[string]bool{}
	for _, bar := range page.Items {
		for _, p := range []interfaces.Price{bar.Open, bar.High, bar.Low, bar.Close} {
			if p.BaseAsset.Address == nil || p.Source.Position == nil {
				continue
			}
			k := supplyKey(*p.BaseAsset.Address, p.Source.Position.BlockHash)
			if !seen[k] {
				keys = append(keys, k)
				seen[k] = true
			}
		}
	}
	if len(keys) == 0 {
		return facts
	}
	values, err := db.MGet(ctx, keys...).Result()
	if err != nil {
		return facts
	}
	for i, v := range values {
		raw, ok := v.(string)
		var f SupplySnapshot
		if ok && len(raw) <= 1024 && json.Unmarshal([]byte(raw), &f) == nil && supplyKey(f.Token, f.SourceHash) == keys[i] && f.Revision == supplyRevision(f.Token, f.SourceHash, f.TotalSupplyRaw, f.Decimals) {
			facts[keys[i]] = f
		}
	}
	return facts
}

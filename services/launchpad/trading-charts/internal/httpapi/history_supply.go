package httpapi

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"strconv"
	"strings"

	interfaces "github.com/Sidiora-Technologies/KindleLaunch/shared/interfaces/v2"
)

type supplyReader interface {
	At(context.Context, string, interfaces.ChainPosition) (SupplySnapshot, error)
}

func supplyRevision(token, hash, total string, decimals int) string {
	digest := sha256.Sum256([]byte(strings.ToLower(token) + ":" + strings.ToLower(hash) + ":" + total + ":" + strconv.Itoa(decimals)))
	return hex.EncodeToString(digest[:])
}

// Legacy execution candles predate embedded marks. The canonical creation
// mirror records immutable issuance once for the pool, including old fills.
type fixedIssuance struct {
	Token    string `json:"token"`
	Pool     string `json:"pool"`
	Metadata struct {
		Total    string `json:"totalSupply"`
		Decimals *uint8 `json:"decimals"`
	} `json:"metadata"`
}

func (s fixedIssuance) At(_ context.Context, token string, p interfaces.ChainPosition) (SupplySnapshot, error) {
	if !strings.EqualFold(s.Token, token) || p.ChainId != "125" || s.Metadata.Decimals == nil || s.Metadata.Total == "" || s.Metadata.Total == "0" {
		return SupplySnapshot{}, errors.New("verified issuance unavailable")
	}
	decimals := int(*s.Metadata.Decimals)
	return SupplySnapshot{Token: s.Token, Decimals: decimals, TotalSupplyRaw: s.Metadata.Total, SourceBlock: string(p.Height), SourceHash: p.BlockHash, Revision: supplyRevision(token, p.BlockHash, s.Metadata.Total, decimals), Alignment: "canonical_block_end"}, nil
}

func (s PostgresHistoryRevision) issuance(ctx context.Context, pool string) supplyReader {
	var raw []byte
	var fact fixedIssuance
	if s.Pool == nil || s.Pool.QueryRow(ctx, "SELECT payload FROM indexer.indexer_canonical_creations_v1 WHERE pool=$1", pool).Scan(&raw) != nil || len(raw) > 1024*1024 || json.Unmarshal(raw, &fact) != nil || !strings.EqualFold(fact.Pool, pool) {
		return nil
	}
	return fact
}

package accounting

import (
	"encoding/json"
	"errors"
	"math/big"
	"strings"
)

const SwapTopic = "0xa234ab85728295548823d8a26077ecc77aa5815f9ed8f4c5e6fd390ac851d4cc"

var ErrSwapMark = errors.New("invalid swap mark")
var wadScale = big.NewInt(1_000_000_000_000_000_000)

// SwapMark authenticates the pool's emitted post-swap price against a committed
// fill. The caller selects the log by chain, transaction, height and log order.
func SwapMark(f FillV1, timestamp int64, emitter, hash string, topicsRaw, data []byte) (*big.Int, error) {
	var topics []string
	pool := "0x000000000000000000000000" + strings.TrimPrefix(f.PoolAddress, "0x")
	if len(data) != 224 || json.Unmarshal(topicsRaw, &topics) != nil || len(topics) != 3 || strings.ToLower(topics[0]) != SwapTopic || strings.ToLower(topics[1]) != pool || strings.ToLower(emitter) != f.ActualEmitter || strings.ToLower(hash) != f.Position.BlockHash {
		return nil, ErrSwapMark
	}
	word := func(i int) *big.Int { return new(big.Int).SetBytes(data[i*32 : (i+1)*32]) }
	side, output := int64(0), f.USDLAmountRaw
	if f.Side == "buy" {
		side, output = 1, f.TokenAmountRaw
	} else if f.Side != "sell" {
		return nil, ErrSwapMark
	}
	if word(0).Cmp(big.NewInt(side)) != 0 || word(1).String() != f.PaidInputRaw || word(2).String() != output || word(3).String() != f.FeeRaw || word(5).Cmp(big.NewInt(timestamp)) != 0 || word(6).String() != f.Position.Height {
		return nil, ErrSwapMark
	}
	return word(4), nil
}

func WadValue(amount, mark *big.Int) *big.Int {
	return new(big.Int).Quo(new(big.Int).Mul(amount, mark), wadScale)
}

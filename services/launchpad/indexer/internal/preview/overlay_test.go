package preview

import (
	"bytes"
	"context"
	"encoding/json"
	"log/slog"
	"math/big"
	"testing"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/core/indexer/internal/kernel"
	"github.com/Sidiora-Technologies/KindleLaunch/core/indexer/internal/store"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/crypto"
)

func swap() kernel.Frame {
	ord := uint32(0)
	data := []byte{}
	for _, v := range []int64{1, 10, 21, 0, 1, 1000, 11} {
		data = append(data, common.LeftPadBytes(big.NewInt(v).Bytes(), 32)...)
	}
	return kernel.Frame{Seq: 1, Height: 11, Hash: common.HexToHash("0x123"), From: common.HexToAddress("0x1"), Logs: []kernel.Log{{Ord: &ord, Address: common.HexToAddress("0x2"), Topics: []common.Hash{crypto.Keccak256Hash([]byte("Swap(bytes32,address,bool,uint256,uint256,uint256,uint256,uint256,uint256)")), common.HexToHash("0x3"), common.HexToHash("0x1")}, Data: data}}}
}
func TestComparisonUsesRelayAndCommitTimes(t *testing.T) {
	var buf bytes.Buffer
	f := swap()
	f.RelayedAtMs = 2000
	o := New(f.Logs[0].Address.Hex(), slog.New(slog.NewJSONHandler(&buf, nil)))
	if !o.Accept(f) || len(o.rows) != 1 || o.matched.Load() != 1 {
		t.Fatal("decode")
	}
	for h := uint64(11); h <= 14; h++ {
		o.compare(context.Background(), observation{at: time.UnixMilli(2421), height: h})
		if (len(o.rows) == 0) != (h == 14) {
			t.Fatal(h)
		}
	}
	var got map[string]any
	if err := json.Unmarshal(buf.Bytes(), &got); err != nil || got["equal"] != false || got["lead_ms"] != float64(421) {
		t.Fatal(err, got)
	}
}

func TestComparisonBound(t *testing.T) {
	f := swap()
	o := New(f.Logs[0].Address.Hex(), slog.Default())
	if !o.Accept(f) {
		t.Fatal("decode")
	}
	o.expire(time.Now().Add(61 * time.Second))
	if len(o.rows) != 0 {
		t.Fatal("expired comparison retained")
	}
	o.mu.Lock()
	defer o.mu.Unlock()
	for i := 0; i <= cap(o.commits); i++ {
		o.Commit(context.Background(), store.CanonicalBatch{Blocks: []store.BlockCompleteness{{Height: 11}}}, nil)
	}
	if o.dropped.Load() != 1 {
		t.Fatal("expected one dropped observation")
	}
}

package main

import (
	"math/big"
	"testing"

	c "github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/contract"
	r "github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/recorder"
	"github.com/ethereum/go-ethereum/common"
)

func TestEventWindow(t *testing.T) {
	p := big.NewInt(100)
	topics, data, err := c.Venue.EncodeEvent(c.MarkPriceUpdated{MarketId: big.NewInt(0), MarkPrice: p, IndexPrice: p, MidPrice: p})
	if err != nil {
		t.Fatal(err)
	}
	log := r.Log{BlockNumber: 12, BlockHash: common.Hash{1}, TransactionHash: r.Synthetic("perps-endblock", 12), Address: common.HexToAddress(c.Perps), Topics: topics, Data: data}
	w := window{Start: 11, End: r.Head{Height: 12, Hash: log.BlockHash.Hex()}, Logs: []r.Log{log}}
	if err = w.validate(); err != nil {
		t.Fatal(err)
	}
	w.Logs = append(w.Logs, log)
	if w.validate() == nil {
		t.Fatal("duplicate")
	}
	w.Logs = w.Logs[:1]
	w.Logs[0].Removed = true
	if w.validate() == nil {
		t.Fatal("removed")
	}
	w.Logs[0].Removed = false
	w.End.Hash = common.Hash{2}.Hex()
	if w.validate() == nil {
		t.Fatal("fork")
	}
}

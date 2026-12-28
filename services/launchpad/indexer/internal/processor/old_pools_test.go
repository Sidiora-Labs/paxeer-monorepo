package processor

import (
	"bytes"
	"context"
	"log/slog"
	"strings"
	"testing"

	"github.com/Sidiora-Technologies/KindleLaunch/core/indexer/internal/receipt"
	"github.com/Sidiora-Technologies/KindleLaunch/core/indexer/internal/store"
	"github.com/ethereum/go-ethereum/common"
)

type omissionStore struct {
	ProcessorStore
	committed bool
}

func (s *omissionStore) ReconcileCanonicalCommit(context.Context, store.CanonicalBatch) (bool, error) {
	return s.committed, nil
}
func TestOldPoolCommitAccounting(t *testing.T) {
	var buf bytes.Buffer
	st := &omissionStore{}
	p := New(Deps{Logger: slog.New(slog.NewTextHandler(&buf, nil)), Store: st})
	trade := receipt.OmittedTrade{Height: 57871776, Transaction: common.HexToHash("0xabc"), Pool: common.HexToAddress("0x67e1b3d89c1c660f06589a94d9e58d5f540c83f5"), LogIndex: 2}
	before := omittedTradeCount.Load()
	for _, committed := range []bool{false, true} {
		st.committed = committed
		p.pendingCanonical = &store.CanonicalBatch{}
		p.pendingOmissions = []receipt.OmittedTrade{trade}
		if _, err := p.reconcilePendingCanonical(t.Context()); err != nil || len(p.pendingOmissions) != 0 {
			t.Fatal(err)
		}
		if !committed && buf.Len() != 0 {
			t.Fatal("logged rollback")
		}
	}
	if omittedTradeCount.Load() != before+1 || strings.Count(buf.String(), "\n") != 1 {
		t.Fatal(buf.String())
	}
	for _, field := range []string{"height=57871776", "transaction=" + trade.Transaction.Hex(), "pool=" + strings.ToLower(trade.Pool.Hex()), "log_index=2", "omitted_total="} {
		if !strings.Contains(buf.String(), field) {
			t.Fatal(buf.String())
		}
	}
	t.Log(buf.String())
}

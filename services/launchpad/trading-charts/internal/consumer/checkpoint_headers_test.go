package consumer

import (
	"context"
	"errors"
	"testing"

	"github.com/Sidiora-Technologies/KindleLaunch/core/trading-charts/internal/chainread"
)

func TestCheckpointRequiresExactNodeObservation(t *testing.T) {
	ctx := context.Background()
	peer, rpc, p, calls := completenessRefreshFixture(t)
	h := &checkpointHeaders{reader: chainread.Reader{RPC: rpc}, missing: make(chan int64, 1)}
	c := completenessRefreshConsumer(peer, rpc)
	c.completeness.headers = h
	completenessRefreshAdvanceSource(t, peer, 102)
	if err := c.RefreshCompleteness(ctx, p); !errors.Is(err, ErrAccountingSourceUnavailable) || calls.Load() != 0 {
		t.Fatalf("miss consulted node or accepted: %v calls=%d", err, calls.Load())
	}
	select {
	case height := <-h.missing:
		if height != 102 {
			t.Fatalf("requested %d", height)
		}
		if err := h.fetch(ctx, height); err != nil {
			t.Fatal(err)
		}
	default:
		t.Fatal("no backfill request")
	}
	for i := 0; i < 2; i++ {
		if err := c.RefreshCompleteness(ctx, p); err != nil {
			t.Fatal(err)
		}
	}
	if calls.Load() != 1 {
		t.Fatal("repeated node lookup", calls.Load())
	}
	if clock := peer.state.Applied[p.Fill.PoolAddress].Clock; clock.Height != 102 || clock.Timestamp != 1700000120 {
		t.Fatalf("wrong clock: %+v", clock)
	}
	peer.mutate(t, func(s *completenessRefreshState) { s.BlockHashes[102] = p.Fill.Position.BlockHash })
	if err := c.RefreshCompleteness(ctx, p); !errors.Is(err, ErrAccountingAuthority) {
		t.Fatalf("changed identity: %v", err)
	}
	completenessRefreshAdvanceSource(t, peer, 103)
	if err := c.RefreshCompleteness(ctx, p); !errors.Is(err, ErrAccountingSourceUnavailable) {
		t.Fatalf("stale height: %v", err)
	}
	if calls.Load() != 1 {
		t.Fatal("transaction read node")
	}
}

func TestCheckpointRejectsConflictAndEviction(t *testing.T) {
	h := &checkpointHeaders{}
	block := chainread.Block{Height: 1, Time: 2, Hash: "first"}
	h.remember(block)
	other := block
	other.Time++
	h.remember(other)
	h.remember(block)
	if _, err := h.checkpoint(1); !errors.Is(err, ErrAccountingAuthority) {
		t.Fatal(err)
	}
	block.Height += int64(len(h.recent))
	h.remember(block)
	if _, err := h.checkpoint(1); !errors.Is(err, ErrAccountingSourceUnavailable) {
		t.Fatal(err)
	}
}

func TestCheckpointWakeRequiresRequestedHeight(t *testing.T) {
	h := &checkpointHeaders{}
	_, err := h.checkpoint(7)
	var pending *HeaderPending
	if !errors.As(err, &pending) || !errors.Is(err, ErrAccountingSourceUnavailable) {
		t.Fatal(err)
	}
	h.remember(chainread.Block{Height: 8, Hash: "next"})
	select {
	case <-pending.Ready():
		t.Fatal("woke on unrelated height")
	default:
	}
	h.remember(chainread.Block{Height: 7, Hash: "requested"})
	select {
	case <-pending.Ready():
	default:
		t.Fatal("missed observation")
	}
}

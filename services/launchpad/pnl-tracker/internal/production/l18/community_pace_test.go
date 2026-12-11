package l18

import (
	"context"
	"sync/atomic"
	"testing"

	"github.com/ethereum/go-ethereum/rpc"
)

// communityPaceRPC counts fee-ownership previews: each Preview reads the NFT
// contract in exactly one batch.
type communityPaceRPC struct {
	*rpc.Client
	previews *atomic.Int64
}

func (r communityPaceRPC) BatchCallContext(ctx context.Context, batch []rpc.BatchElem) error {
	if len(batch) > 0 && batch[0].Method == "eth_call" && len(batch[0].Args) > 0 {
		if call, ok := batch[0].Args[0].(map[string]any); ok && call["to"] == NFT {
			r.previews.Add(1)
		}
	}
	return r.Client.BatchCallContext(ctx, batch)
}

func TestCommunityPassReadsCheckpointOnce(t *testing.T) {
	f := rewardHistoryChain(t)
	f.advance(f.db.peers.Aged)
	ctx := context.Background()
	var checkpoints, attestations, previews atomic.Int64
	committed, attest := f.creator.committed, f.creator.attest
	f.creator.committed = func(ctx context.Context) (Checkpoint, error) {
		checkpoints.Add(1)
		return committed(ctx)
	}
	f.creator.attest = func(ctx context.Context, b Checkpoint) error {
		attestations.Add(1)
		return attest(ctx, b)
	}
	f.creator.rpc = communityPaceRPC{Client: f.rpc, previews: &previews}

	history := func() int {
		f.db.mu.Lock()
		defer f.db.mu.Unlock()
		total := 0
		for _, rows := range f.db.communityHistory {
			total += len(rows)
		}
		return total
	}
	pass := func(name string, watcher *CommunityWatcher, wantPreviews, wantHistory int) {
		t.Helper()
		checkpoints.Store(0)
		attestations.Store(0)
		previews.Store(0)
		if err := watcher.RunOnce(ctx); err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		if got := checkpoints.Load(); got != 1 {
			t.Errorf("%s: checkpoint reads = %d, want 1 per pass", name, got)
		}
		if got := attestations.Load(); got != 1 {
			t.Errorf("%s: runtime verifications = %d, want 1 per pass", name, got)
		}
		if got := previews.Load(); got != int64(wantPreviews) {
			t.Errorf("%s: previews = %d, want %d", name, got, wantPreviews)
		}
		if got := history(); got != wantHistory {
			t.Errorf("%s: community history rows = %d, want %d", name, got, wantHistory)
		}
	}

	creations := 0
	for _, market := range f.db.peers.Markets {
		if market.Height <= f.db.peers.Aged {
			creations++
		}
	}
	if creations < 2 {
		t.Fatalf("fixture exposes %d creations, need several", creations)
	}
	watcher, err := NewCommunityWatcher(f.journey, nil)
	if err != nil {
		t.Fatal(err)
	}
	// First observation of every creation: one owner read each, no second read.
	pass("first pass", watcher, creations, creations)
	f.db.mu.Lock()
	scanned := len(f.db.scans)
	f.db.mu.Unlock()
	if scanned != creations {
		t.Fatalf("scan checkpoints = %d, want %d", scanned, creations)
	}
	// Nothing changed: one owner read each, nothing recorded.
	pass("unchanged pass", watcher, creations, creations)

	// Ownership of creations 3 and 4 moves between the aged and advanced
	// checkpoints: only those two get a second Preview.
	f.advance(f.db.peers.Advanced)
	transferred := 0
	for _, market := range f.db.peers.Markets {
		if market.Height <= f.db.peers.Advanced && f.db.owner(market.ID, f.db.peers.Aged) != f.db.owner(market.ID, f.db.peers.Advanced) {
			transferred++
		}
	}
	if transferred != 2 {
		t.Fatalf("fixture transfers = %d, want 2", transferred)
	}
	pass("owner change pass", watcher, creations+transferred, creations+transferred)
	f.db.mu.Lock()
	for _, id := range []string{"3", "4"} {
		if rows := f.db.communityHistory[id]; len(rows) != 2 || rows[1][3] != f.chain.Bob {
			t.Errorf("creation %s history = %v, want transfer to %s", id, rows, f.chain.Bob)
		}
	}
	f.db.mu.Unlock()

	// A policy change re-records every creation but reuses the pass's owner read.
	approving, err := NewCommunityWatcher(f.journey, []string{f.chain.Alice})
	if err != nil {
		t.Fatal(err)
	}
	pass("policy change pass", approving, creations, 2*creations+transferred)
}

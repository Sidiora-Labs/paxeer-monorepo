package app

import (
	"context"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"testing"
	"testing/synctest"
	"time"

	"github.com/ethereum/go-ethereum"
	"github.com/ethereum/go-ethereum/common"
)

// The same transport supports the old single-call reader for comparison.
type serialPauseNode struct {
	busy   chan struct{}
	calls  int
	fail   bool
	paused bool
	hash   common.Hash
}

func (n *serialPauseNode) CallContractAtHash(ctx context.Context, msg ethereum.CallMsg, hash common.Hash) ([]byte, error) {
	if hash != n.hash {
		return nil, errors.New("wrong block")
	}
	select {
	case n.busy <- struct{}{}:
	case <-ctx.Done():
		return nil, ctx.Err()
	}
	defer func() { <-n.busy }()
	select {
	case <-time.After(350 * time.Millisecond):
	case <-ctx.Done():
		return nil, ctx.Err()
	}
	n.calls++
	if n.fail || n.calls%20 == 0 {
		return nil, errors.New("call unavailable")
	}
	size := 32
	if msg.To == nil {
		size = int(binary.BigEndian.Uint16(msg.Data[len(msg.Data)-5:]))
	}
	raw := make([]byte, size)
	if n.paused {
		raw[31] = 1
	}
	return raw, nil
}

func TestPauseAvailability(t *testing.T) {
	for _, size := range []int{3, 300, 10000} {
		t.Run(fmt.Sprint(size), func(t *testing.T) {
			if os.Getenv("PAUSE_WALL_CLOCK") == "1" {
				runPauseCycles(t, size)
				return
			}
			synctest.Test(t, func(t *testing.T) { runPauseCycles(t, size) })
		})
	}
}

func runPauseCycles(t *testing.T, size int) {
	node := &serialPauseNode{busy: make(chan struct{}, 1)}
	observer := &pauseObservations{rpc: node}
	pools := make([]pausePool, size)
	for i := range pools {
		pools[i] = pausePool{address: fmt.Sprintf("0x%040x", 0xa1+i*17), height: 1}
	}
	seen := map[string]bool{}
	var output []pauseRankingEvidence
	lost := 0
	for cycle := 0; cycle < 20; cycle++ {
		block := pauseBlock{height: int64(125 + cycle*450), hash: fmt.Sprintf("0x%064x", cycle+1)}
		node.hash = common.HexToHash(block.hash)
		start := time.Now()
		ctx, cancel := context.WithTimeout(context.Background(), pauseBaseTimeout)
		base := observer.buildBase(ctx, block, pools)
		cancel()
		elapsed := time.Since(start)
		snap := &pauseSnapshot{base: base, head: block, pools: pools, blocks: map[int64]string{block.height: block.hash}}
		observer.snapshot.Store(snap)
		for address := range seen {
			if _, ok := base.pools[address]; !ok {
				lost++
			}
		}
		for address := range base.pools {
			seen[address] = true
		}
		t.Logf("cycle=%d present=%d lostTotal=%d callsTotal=%d elapsedMs=%d", cycle+1, len(base.pools), lost, node.calls, elapsed.Milliseconds())
		if size == 3 {
			evidence, err := snap.evidence(block.height, 1797091876+int64(cycle)*60, block.hash)
			if err != nil {
				t.Fatal(err)
			}
			output = append(output, evidence)
		}
	}
	if lost != 0 || len(seen) != size {
		t.Errorf("lost=%d seen=%d want=%d", lost, len(seen), size)
	}
	if path := os.Getenv("PAUSE_CYCLES_FILE"); path != "" && size == 3 {
		raw, err := json.Marshal(output)
		if err != nil {
			t.Fatal(err)
		}
		if err = os.WriteFile(path, raw, 0600); err != nil {
			t.Fatal(err)
		}
	}
}

func TestPauseCarryAndToggle(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		node := &serialPauseNode{busy: make(chan struct{}, 1)}
		observer := &pauseObservations{rpc: node}
		const address = "0x00000000000000000000000000000000000000a1"
		pools := []pausePool{{address: address, height: 1}}
		for i, step := range []struct {
			fail, paused bool
			read         int64
			want         bool
		}{
			{false, false, 1, false}, {true, true, 1, false}, {false, true, 3, true}, {true, false, 3, true}, {false, false, 5, false},
		} {
			node.fail, node.paused = step.fail, step.paused
			block := pauseBlock{height: int64(i + 1), hash: fmt.Sprintf("0x%064x", i+1)}
			node.hash = common.HexToHash(block.hash)
			base := observer.buildBase(t.Context(), block, pools)
			snap := &pauseSnapshot{base: base, head: block, pools: pools, blocks: map[int64]string{block.height: block.hash}}
			observer.snapshot.Store(snap)
			out, err := snap.evidence(block.height, 100000, block.hash)
			if got := out.Pools[address]; err != nil || got.ReadHeight != step.read || got.Paused != step.want {
				t.Fatalf("step %d: %+v %v", i, got, err)
			}
		}
	})
}

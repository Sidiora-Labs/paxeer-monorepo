package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"testing"

	r "github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/recorder"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/common/hexutil"
)

// MM_EARLY optionally points at a real state-<height>.json. Keep captured
// bytes outside the source tree and alter only an isolated copy.
func TestRecovery(t *testing.T) {
	ctx := t.Context()
	early := os.Getenv("MM_EARLY")
	var s r.State
	var blocks []r.Capture
	if early != "" {
		raw, err := os.ReadFile(early)
		if err != nil {
			t.Fatal(err)
		}
		if err = json.Unmarshal(raw, &s); err != nil {
			t.Fatal(err)
		}
		for h := s.Head.Height + 1; h <= s.Head.Height+2; h++ {
			b, err := r.Files(filepath.Dir(early)).Read(ctx, h, nil)
			if err != nil {
				t.Fatal(err)
			}
			blocks = append(blocks, b)
		}
	} else {
		s = r.State{Head: r.Head{Height: 1, Hash: common.HexToHash("01").Hex(), Unix: 1}, Orders: map[string]r.Order{}, Rules: scope}
		for h := 2; h <= 3; h++ {
			blocks = append(blocks, r.Capture{Chain: 125, Body: r.WireBlock{Number: hexutil.Uint64(h), Timestamp: hexutil.Uint64(h), Hash: common.Hash{31: byte(h)}, ParentHash: common.Hash{31: byte(h - 1)}, Transactions: []r.WireTx{}}, Logs: []r.Log{}, Evidence: r.Evidence{Rules: scope, Software: "test", Clock: r.Clock{UTC: 1, Session: "test"}}})
		}
	}
	dir := t.TempDir()
	path := filepath.Join(dir, "chain.mmj")
	start := func() (*r.Journal, *r.Reader) {
		j, err := r.Open(path)
		if err != nil {
			t.Fatal(err)
		}
		reader, err := r.Start(j, s)
		if err != nil {
			t.Fatal(err)
		}
		return j, reader
	}
	write := func(b r.Capture) {
		if err := save(filepath.Join(dir, fmt.Sprintf("%d.json", uint64(b.Body.Number))), b); err != nil {
			t.Fatal(err)
		}
	}
	src := r.Files(dir)
	j, reader := start()
	h := s.Head.Height
	if err := reader.Step(ctx, src, h+1); !errors.Is(err, r.ErrGap) || !reader.Invalid {
		t.Fatal("gap", err)
	}
	write(blocks[0])
	write(blocks[1])
	if err := reader.Step(ctx, src, h+1); err != nil {
		t.Fatal(err)
	}
	if err := reader.Sync(ctx, src, h+2); err != nil {
		t.Fatal(err)
	}
	want := reader.State.Digest
	if err := j.Close(); err != nil {
		t.Fatal(err)
	}
	j, reader = start()
	defer j.Close()
	if reader.State.Digest != want {
		t.Fatal("restart")
	}
	var alt r.Capture
	raw, _ := json.Marshal(blocks[1])
	if err := json.Unmarshal(raw, &alt); err != nil {
		t.Fatal(err)
	}
	alt.Body.Hash[0] ^= 1
	for i := range alt.Body.Transactions {
		alt.Body.Transactions[i].BlockHash = alt.Body.Hash
	}
	for i := range alt.Receipts {
		alt.Receipts[i].BlockHash = alt.Body.Hash
		for k := range alt.Receipts[i].Logs {
			alt.Receipts[i].Logs[k].BlockHash = alt.Body.Hash
		}
	}
	for i := range alt.Logs {
		alt.Logs[i].BlockHash = alt.Body.Hash
	}
	write(alt)
	if err := reader.Sync(ctx, src, h+2); err != nil || reader.Invalid || reader.State.Digest == want {
		t.Fatal("replacement", err)
	}
	write(blocks[1])
	if err := reader.Sync(ctx, src, h+2); err != nil || reader.Invalid || reader.State.Digest != want {
		t.Fatal("restore", err)
	}
	t.Logf("gap, reopen and replacement recovered through %d %s", h+2, want)
}

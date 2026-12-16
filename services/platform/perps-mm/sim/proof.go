package sim

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math/big"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strings"

	r "github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/recorder"
	"github.com/ethereum/go-ethereum/common"
	eth "github.com/ethereum/go-ethereum/core/types"
)

func writeJSON(path string, x any) error {
	raw, err := json.Marshal(x)
	if err != nil {
		return err
	}
	return os.WriteFile(path, raw, 0600)
}

// Rebuild every level, including FIFO, from the reader's live orders.
func compareBook(orders map[string]r.Order, m *Market) error {
	for _, buy := range []bool{true, false} {
		want := m.Asks
		if buy {
			want = m.Bids
		}
		var sorted []r.Order
		for _, o := range orders {
			if o.Status == 1 && o.Buy == buy {
				sorted = append(sorted, o)
			}
		}
		slices.SortFunc(sorted, func(a, b r.Order) int {
			d := len(a.Limit) - len(b.Limit)
			if d == 0 {
				d = strings.Compare(a.Limit, b.Limit)
			}
			if d == 0 {
				return cmp.Compare(a.Sequence, b.Sequence)
			}
			if buy {
				return -d
			}
			return d
		})
		var got []Level
		var sum big.Int
		for _, o := range sorted {
			if len(got) == 0 || got[len(got)-1].Price != o.Limit {
				got = append(got, Level{Price: o.Limit})
				sum.SetInt64(0)
			}
			level := &got[len(got)-1]
			n, ok := new(big.Int).SetString(o.Remaining, 10)
			if !ok {
				return r.ErrEvidence
			}
			level.Base = sum.Add(&sum, n).String()
			level.Orders = append(level.Orders, o.ID)
		}
		if !reflect.DeepEqual(got, want) {
			return fmt.Errorf("buy=%t recorded %v keeper %v", buy, got, want)
		}
	}
	return nil
}

type Proof struct {
	Blocks, BidLevels, AskLevels, Transactions, OrdinaryLogs, EndLogs int
	Families, Events                                                  map[string]int
	Digest                                                            string
	Recovery                                                          []string
}

// RecordProof writes a fresh private directory. Read each capture back via
// Files before comparing to the still-independent keeper book.
func RecordProof(dir string) (Proof, error) {
	p := Proof{Families: map[string]int{}, Events: map[string]int{}}
	if err := os.Mkdir(dir, 0700); err != nil {
		return p, err
	}
	scenario := ProofScenario()
	if err := writeJSON(filepath.Join(dir, "scenario.json"), scenario); err != nil {
		return p, err
	}
	d, err := New(scenario)
	if err != nil {
		return p, err
	}
	ctx := context.Background()
	path := filepath.Join(dir, "journal")
	j, err := r.Open(path)
	if err != nil {
		return p, err
	}
	defer j.Close()
	s := recording{parent: r.Synthetic("simulation", 0), nonces: map[common.Address]uint64{}, terminal: map[string]bool{}}
	reader, err := r.Start(j, r.State{Head: r.Head{Hash: s.parent.Hex()}, Orders: map[string]r.Order{}})
	if err != nil {
		return p, err
	}
	var early, late r.State
	for _, b := range scenario.Blocks {
		h := b.Height
		d.v.trace = &blockTrace{logs: map[int][]*eth.Log{}}
		f, err := d.Step(b)
		if err != nil {
			return p, fmt.Errorf("step %d: %w", h, err)
		}
		for _, e := range f.Diagnostics {
			if e.Name == "perps_endblock_error" {
				return p, fmt.Errorf("end %d: %v", h, e)
			}
		}
		cap, err := s.capture(d.v, f, scenario.Blocks[0].TimeMS)
		if err != nil {
			return p, fmt.Errorf("capture %d: %w", h, err)
		}
		if err = writeJSON(filepath.Join(dir, fmt.Sprintf("%d.json", h)), cap); err != nil {
			return p, err
		}
		if err = reader.Step(ctx, r.Files(dir), uint64(h)); err != nil {
			return p, fmt.Errorf("read %d: %w", h, err)
		}
		if err = compareBook(reader.State.Orders, f.Markets[0]); err != nil {
			return p, fmt.Errorf("depth %d: %w", h, err)
		}
		p.Blocks++
		p.BidLevels += len(f.Markets[0].Bids)
		p.AskLevels += len(f.Markets[0].Asks)
		p.Transactions += len(cap.Body.Transactions)
		p.EndLogs += len(f.End)
		p.OrdinaryLogs += len(cap.Logs) - len(f.End)
		switch h {
		case 1:
			early = reader.State
		case 160:
			late = reader.State
		}
	}
	for name, x := range map[string]r.State{"early": early, "late": late} {
		if err := writeJSON(filepath.Join(dir, name+".json"), x); err != nil {
			return p, err
		}
	}
	_, err = r.Replay(path, func(x r.Entry) error {
		for _, rec := range x.Batch.Records {
			switch {
			case rec.Block != nil:
				p.Families["block"]++
			case rec.Input != nil:
				p.Families["input"]++
			case rec.Intent != nil:
				p.Families["intent"]++
			case rec.Transaction != nil:
				p.Families["transaction"]++
			case rec.Book != nil:
				p.Families["book"]++
				p.Events[rec.Book.Reason]++
			case rec.Lifecycle != nil:
				p.Families["lifecycle"]++
				if rec.Lifecycle.Request {
					if refusal := rec.Lifecycle.Fields["Refusal"]; refusal != "" {
						p.Events[refusal]++
					}
				} else {
					p.Events[rec.Lifecycle.Name]++
				}
			case rec.Portfolio != nil:
				p.Families["portfolio"]++
			}
		}
		return nil
	})
	if err != nil {
		return p, err
	}
	for name, minCount := range map[string]int{"OrderTriggered": 1, "shrink observed at audit": 1, "PerpsPaused": 1, "PerpsUnknownOrder": 1, "PerpsPostOnlyWouldCross": 1, "Liquidation": 2, "FundingSettled": 1, "Fill": 7} {
		if p.Events[name] < minCount {
			return p, fmt.Errorf("scenario missing %s", name)
		}
	}
	if len(p.Families) != 7 {
		return p, fmt.Errorf("missing family: %v", p.Families)
	}
	end := reader.State
	p.Digest, err = r.Compare(ctx, r.Files(dir), early, late, end.Head.Height)
	if err != nil {
		return p, err
	}
	if p.Digest != end.Digest {
		return p, r.ErrCorrupt
	}
	err = p.recover(ctx, dir, late, end)
	return p, err
}

// Exercise the durable reader against a missing file and an orphan at a
// house cancellation. Keep the original files immutable.
func (p *Proof) recover(ctx context.Context, dir string, late, end r.State) error {
	path := filepath.Join(dir, "faults")
	j, err := r.Open(path)
	if err != nil {
		return err
	}
	defer j.Close()
	reader, err := r.Start(j, late)
	if err != nil {
		return err
	}
	src := r.Files(dir)
	if err = reader.Sync(ctx, src, 178); err != nil {
		return err
	}
	alt := filepath.Join(dir, "alternate")
	if err = os.Mkdir(alt, 0700); err != nil {
		return err
	}
	for _, n := range []string{"178.json", "179.json"} {
		if err = os.Link(filepath.Join(dir, n), filepath.Join(alt, n)); err != nil {
			return err
		}
	}
	if err = os.Remove(filepath.Join(alt, "179.json")); err != nil {
		return err
	}
	if err = reader.Step(ctx, r.Files(alt), 179); !errors.Is(err, r.ErrGap) || !errors.Is(err, os.ErrNotExist) || !reader.Invalid || reader.State.Head.Height != 178 {
		return fmt.Errorf("missing file not fenced: %v", err)
	}
	if err = reader.Sync(ctx, src, 179); err != nil {
		return err
	}
	orphan, err := src.Read(ctx, 180, nil)
	if err != nil {
		return err
	}
	hash := r.Synthetic("alternate", 180)
	orphan.Body.Hash = hash
	for i := range orphan.Body.Transactions {
		orphan.Body.Transactions[i].BlockHash = hash
		orphan.Receipts[i].BlockHash = hash
		for k := range orphan.Receipts[i].Logs {
			orphan.Receipts[i].Logs[k].BlockHash = hash
		}
	}
	for i := range orphan.Logs {
		orphan.Logs[i].BlockHash = hash
	}
	var key r.AttemptKey
	for _, x := range orphan.Evidence.Extra {
		if a := x.Transaction; a != nil {
			a.Inclusion.Hash = hash.Hex()
			key = a.Key()
		}
	}
	if err = writeJSON(filepath.Join(alt, "180.json"), orphan); err != nil {
		return err
	}
	if err = reader.Step(ctx, r.Files(alt), 180); err != nil {
		return err
	}
	if reader.Attempts[key].Inclusion == nil {
		return r.ErrEvidence
	}
	if err = reader.Step(ctx, src, 181); !errors.Is(err, r.ErrFork) || !reader.Invalid || reader.State.Head.Height != 179 {
		return fmt.Errorf("fork not fenced: %v", err)
	}
	if a := reader.Attempts[key]; a.State != "unknown" || a.Inclusion != nil {
		return fmt.Errorf("orphan inclusion survived")
	}
	if err = reader.Sync(ctx, src, end.Head.Height); err != nil {
		return err
	}
	if reader.Invalid || reader.State.Digest != end.Digest || reader.Attempts[key].Inclusion == nil {
		return r.ErrCorrupt
	}
	_, err = r.Replay(path, func(x r.Entry) error {
		if inv := x.Batch.Invalidate; inv != nil {
			p.Recovery = append(p.Recovery, fmt.Sprintf("%s restore=%d tombstones=%d", inv.Reason, inv.Restore.Height, len(inv.Tombstones)))
		}
		return nil
	})
	return err
}

package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/observer/read"
	"path/filepath"
	"sort"
	"time"

	c "github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/contract"
	r "github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/recorder"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/common/hexutil"
)

// Keep a recent event tape even while the per-order audits lag. This is
// redundant evidence, never substituted for a block's receipt comparison.
type window struct {
	Start uint64
	End   r.Head
	Logs  []r.Log
}

func (w window) validate() error {
	if w.Start == 0 || w.End.Height < w.Start || w.Logs == nil {
		return r.ErrGap
	}
	for i, l := range w.Logs {
		h := uint64(l.BlockNumber)
		if h < w.Start || h > w.End.Height || l.Removed || l.BlockHash == (common.Hash{}) || l.TransactionHash == (common.Hash{}) || h == w.End.Height && l.BlockHash.Hex() != w.End.Hash {
			return r.ErrEvidence
		}
		if i > 0 {
			p := w.Logs[i-1]
			if p.BlockNumber > l.BlockNumber || p.BlockNumber == l.BlockNumber && (p.BlockHash != l.BlockHash || p.TransactionIndex > l.TransactionIndex || p.LogIndex >= l.LogIndex) {
				return r.ErrEvidence
			}
		}
		var err error
		switch l.Address {
		case common.HexToAddress(c.Perps):
			_, err = c.Venue.DecodeEvent(l.Topics, l.Data)
		case common.HexToAddress(c.Feed):
			_, err = c.PriceFeed.DecodeEvent(l.Topics, l.Data)
		default:
			return r.ErrEvidence
		}
		if err != nil {
			return err
		}
	}
	return nil
}
func (o *observer) window(ctx context.Context, from uint64, end r.Head) (window, error) {
	w := window{Start: from, End: end}
	err := o.CallContext(ctx, &w.Logs, "eth_getLogs", map[string]any{
		"fromBlock": hexutil.EncodeUint64(from), "toBlock": hexutil.EncodeUint64(end.Height),
		"address": []common.Address{common.HexToAddress(c.Perps), common.HexToAddress(c.Feed)}})
	if err != nil {
		return w, err
	}
	sort.Slice(w.Logs, func(i, j int) bool {
		x, y := w.Logs[i], w.Logs[j]
		if x.BlockNumber != y.BlockNumber {
			return x.BlockNumber < y.BlockNumber
		}
		return x.LogIndex < y.LogIndex
	})
	if err = w.validate(); err != nil {
		return w, err
	}
	return w, o.check(ctx, end)
}

func (o *observer) events(ctx context.Context, start uint64) error {
	path := filepath.Join(o.dir, "events.mmj")
	j, err := r.Open(path)
	if err != nil {
		return err
	}
	defer j.Close()
	var history []r.Head
	_, err = r.Replay(path, func(e r.Entry) error {
		in := e.Batch.Records[0].Input
		if in.Source == "rewind" {
			if len(history) == 0 || history[len(history)-1].Height != in.Sequence {
				return r.ErrEvidence
			}
			history = history[:len(history)-1]
			return nil
		}
		var w window
		if err := json.Unmarshal([]byte(in.Raw["window"]), &w); err != nil {
			return err
		}
		if len(history) > 0 && history[len(history)-1].Height+1 != w.Start {
			return r.ErrGap
		}
		if len(history) == 0 {
			start = w.Start
		}
		history = append(history, w.End)
		return nil
	})
	if err != nil {
		return err
	}
	appendInput := func(in *r.Input) error {
		_, err := j.Append(r.Batch{Records: []r.Record{{Clock: o.clock(), Input: in}}})
		return err
	}
	for ctx.Err() == nil {
		next := start
		if len(history) > 0 {
			tip := history[len(history)-1]
			if err = o.check(ctx, tip); errors.Is(err, r.ErrFork) {
				if err = appendInput(&r.Input{Source: "rewind", Sequence: tip.Height, Provenance: r.Fields{"hash": tip.Hash}}); err != nil {
					return err
				}
				history = history[:len(history)-1]
				continue
			} else if err != nil {
				return err
			}
			next = tip.Height + 1
		}
		end, err := o.latest(ctx)
		if err != nil {
			return err
		}
		if end.Height < next {
			if err = read.Wait(ctx, 5*time.Second); err != nil {
				return err
			}
			continue
		}
		catching := end.Height-next >= 500
		if catching {
			end, err = (r.Node{Client: o.Client}).Header(ctx, next+499)
			if err != nil {
				return err
			}
		}
		w, err := o.window(ctx, next, end)
		if err != nil {
			return err
		}
		raw, err := json.Marshal(w)
		if err != nil {
			return err
		}
		if err = appendInput(&r.Input{Source: "venue events", Sequence: end.Height, Raw: r.Fields{"window": string(raw)}}); err != nil {
			return err
		}
		history = append(history, end)
		fmt.Printf("events from=%d through=%d logs=%d\n", next, end.Height, len(w.Logs))
		if !catching {
			if err = read.Wait(ctx, 15*time.Second); err != nil {
				return err
			}
		}
	}
	return ctx.Err()
}

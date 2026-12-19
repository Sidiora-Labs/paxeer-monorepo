package client

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"
)

type Receipt struct {
	TransactionHash, BlockHash, BlockNumber, Status, GasUsed string
	Logs                                                     []Log
}
type Result struct {
	Seq         uint64
	State       string
	Provisional *Tx
	Canonical   *Receipt
}
type Block struct {
	Hash, Number string
	Transactions []string
}

func same(a, b string) bool { return strings.EqualFold(a, b) }
func Match(t *Tx, r *Receipt) string {
	if r == nil {
		return "dropped"
	}
	if t == nil {
		return "final"
	}
	if !same(t.Hash, r.TransactionHash) || fmt.Sprintf("0x%x", t.Status) != r.Status || !same(t.GasUsed, r.GasUsed) || len(t.Logs) != len(r.Logs) {
		return "replaced"
	}
	for i, l := range t.Logs {
		x := r.Logs[i]
		if !same(l.Address, x.Address) || !same(l.Data, x.Data) || len(l.Topics) != len(x.Topics) {
			return "replaced"
		}
		for j, s := range l.Topics {
			if !same(s, x.Topics[j]) {
				return "replaced"
			}
		}
	}
	return "final"
}

// Reconciler starts at a trusted block boundary, with Next the first
// sequence in Height. Use only for a contiguous EVM-only sequence range.
type Reconciler struct {
	RPC          string
	Height, Next uint64
	Apply        func(Result) error
	Pending      map[uint64]*Tx
	block        *Block
	index        int
}

func (r *Reconciler) call(ctx context.Context, method string, params []any, out any) error {
	data, _ := json.Marshal(map[string]any{"jsonrpc": "2.0", "id": 1, "method": method, "params": params})
	req, err := http.NewRequestWithContext(ctx, "POST", r.RPC, bytes.NewReader(data))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := (&http.Client{Timeout: 10 * time.Second}).Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	var reply struct {
		Result json.RawMessage
		Error  *struct{ Code int }
	}
	if err = json.NewDecoder(io.LimitReader(resp.Body, 64<<20)).Decode(&reply); err != nil {
		return err
	}
	if reply.Error != nil {
		return fmt.Errorf("RPC error %d", reply.Error.Code)
	}
	if len(reply.Result) == 0 || string(reply.Result) == "null" {
		return errPending
	}
	return json.Unmarshal(reply.Result, out)
}

var errPending = errors.New("waiting for committed block")

func (r *Reconciler) step(ctx context.Context, from uint64) error {
	if r.block == nil {
		var b Block
		height := fmt.Sprintf("0x%x", r.Height)
		if err := r.call(ctx, "eth_getBlockByNumber", []any{height, false}, &b); err != nil {
			return err
		}
		if b.Number != height || len(b.Hash) != 66 || b.Transactions == nil {
			return ErrOrder
		}
		r.block = &b
	}
	b := r.block
	if r.index == len(b.Transactions) {
		r.Height++
		r.block = nil
		r.index = 0
		return nil
	}
	hash := b.Transactions[r.index]
	// The block already gives us the sequence position. Fetch only
	// missing rows and rows for which the caller needs a verdict.
	if r.Next < from && r.Pending[r.Next] == nil {
		r.Next++
		r.index++
		return nil
	}
	var receipt Receipt
	if err := r.call(ctx, "eth_getTransactionReceipt", []any{hash}, &receipt); err != nil {
		return err
	}
	if !same(receipt.BlockHash, b.Hash) || receipt.BlockNumber != b.Number || !same(receipt.TransactionHash, hash) || !validExecution(receipt) {
		return ErrOrder
	}
	for i := range receipt.Logs {
		receipt.Logs[i].Ord = i
	}
	p := r.Pending[r.Next]
	if p != nil && p.Native {
		return errors.New("native mapping required")
	}
	if err := r.Apply(Result{r.Next, Match(p, &receipt), p, &receipt}); err != nil {
		return err
	}
	delete(r.Pending, r.Next)
	r.Next++
	r.index++
	return nil
}

// Refill also reconciles any earlier outstanding provisional prefix.
func (r *Reconciler) Refill(ctx context.Context, from, to uint64) error {
	if r.Next == 0 || r.Next > from || to < from {
		return ErrOrder
	}
	for r.Next <= to {
		err := r.step(ctx, from)
		if errors.Is(err, errPending) {
			select {
			case <-ctx.Done():
				return ctx.Err()
			case <-time.After(150 * time.Millisecond):
			}
			continue
		}
		if err != nil {
			return err
		}
	}
	return nil
}

// Resolve reconciles one complete committed block with its authoritative
// sequence range. A missing sequence inside a closed range is dropped.
// Never pass a partial RPC response as a closed block.
func (r *Reconciler) Resolve(blockHash string, through uint64, receipts map[uint64]Receipt) error {
	if len(blockHash) != 66 || r.Next == 0 || through < r.Next || through == ^uint64(0) {
		return ErrOrder
	}
	for seq, receipt := range receipts {
		if seq > through || !same(receipt.BlockHash, blockHash) || receipt.TransactionHash == "" || !validExecution(receipt) {
			return ErrOrder
		}
	}
	for r.Next <= through {
		p := r.Pending[r.Next]
		var committed *Receipt
		if receipt, ok := receipts[r.Next]; ok {
			committed = &receipt
		}
		if err := r.Apply(Result{r.Next, Match(p, committed), p, committed}); err != nil {
			return err
		}
		delete(r.Pending, r.Next)
		r.Next++
	}
	return nil
}

func validExecution(r Receipt) bool {
	if r.Status != "0x0" && r.Status != "0x1" || r.GasUsed == "" || r.Logs == nil {
		return false
	}
	for _, l := range r.Logs {
		if !strings.HasPrefix(l.LogIndex, "0x") {
			return false
		}
		if _, err := strconv.ParseUint(l.LogIndex[2:], 16, 64); err != nil {
			return false
		}
	}
	return true
}

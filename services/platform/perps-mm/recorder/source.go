package recorder

import (
	"context"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"reflect"
	"sort"
	"strconv"

	c "github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/contract"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/common/hexutil"
	"github.com/ethereum/go-ethereum/crypto"
)

type Head struct {
	Height       uint64
	Hash, Parent string
	Unix         uint64
}

// Wire types project full JSON-RPC transactions onto unsigned fields only.
type WireBlock struct {
	Number, Timestamp hexutil.Uint64
	Hash, ParentHash  common.Hash
	Transactions      []WireTx
}
type WireTx struct {
	Hash, BlockHash                                     common.Hash
	TransactionIndex, Nonce, Gas                        *hexutil.Uint64
	From                                                common.Address
	To                                                  *common.Address
	Input                                               *hexutil.Bytes
	Value, GasPrice, MaxFeePerGas, MaxPriorityFeePerGas *hexutil.Big
}
type WireReceipt struct {
	BlockHash, TransactionHash        common.Hash
	TransactionIndex, Status, GasUsed *hexutil.Uint64
	EffectiveGasPrice                 *hexutil.Big
	Logs                              []Log
}
type Log struct {
	BlockHash, TransactionHash              common.Hash
	BlockNumber, TransactionIndex, LogIndex hexutil.Uint64
	Removed                                 bool
	Address                                 common.Address
	Topics                                  []common.Hash
	Data                                    hexutil.Bytes
}
type Transaction struct {
	Hash, From, To, InputDigest, Value, GasPrice, MaxFee, PriorityFee string
	Nonce, Gas                                                        uint64
}
type Receipt struct {
	Hash, Kind, EffectiveGasPrice string
	Index, Status, GasUsed        uint64
	Logs                          []uint64
}
type Evidence struct {
	// Accounts optionally supplies complete pinned getAccount results by participant.
	Accounts                         map[string]hexutil.Bytes
	Clock                            Clock
	Software, Rules, House, Checksum string
	Fair                             map[string]string
	Keeper                           Fields
	Extra                            []Record
	// Verified keeper evidence keyed by decimal log index.
	FillBase, Reasons map[string]string
	// Initial details for intrablock shrink or resequencing.
	Initial  map[string]hexutil.Bytes
	Refusals map[string]hexutil.Bytes
}
type Capture struct {
	Chain    uint64
	Body     WireBlock
	Receipts []WireReceipt
	Logs     []Log
	Details  map[string]hexutil.Bytes
	Evidence Evidence
}
type Source interface {
	Header(context.Context, uint64) (Head, error)
	Read(context.Context, uint64, []string) (Capture, error)
}

func (w WireBlock) head() Head {
	return Head{uint64(w.Number), w.Hash.Hex(), w.ParentHash.Hex(), uint64(w.Timestamp)}
}

// Files reads one unsigned capture per height. Missing fields fail closed in Reduce.
type Files string

func (f Files) Read(ctx context.Context, h uint64, _ []string) (Capture, error) {
	var b Capture
	if err := ctx.Err(); err != nil {
		return b, err
	}
	file, err := os.Open(filepath.Join(string(f), strconv.FormatUint(h, 10)+".json"))
	if err != nil {
		return b, err
	}
	defer file.Close()
	dec := json.NewDecoder(file)
	dec.DisallowUnknownFields()
	if err = dec.Decode(&b); err != nil {
		return b, err
	}
	if dec.Decode(new(any)) != io.EOF || uint64(b.Body.Number) != h {
		return b, ErrEvidence
	}
	return b, nil
}
func (f Files) Header(ctx context.Context, h uint64) (Head, error) {
	b, e := f.Read(ctx, h, nil)
	return b.Body.head(), e
}

// RPC is the read-only subset of the rig's injected client. No dialer.
type RPC interface {
	CallContext(context.Context, any, string, ...any) error
}
type Node struct {
	Client  RPC
	Observe func(context.Context, Head) (Evidence, error)
}

func (n Node) Header(ctx context.Context, h uint64) (Head, error) {
	var header struct {
		Number, Timestamp hexutil.Uint64
		Hash, ParentHash  common.Hash
	}
	err := n.Client.CallContext(ctx, &header, "eth_getBlockByNumber", hexutil.EncodeUint64(h), false)
	if err != nil {
		return Head{}, err
	}
	if uint64(header.Number) != h || header.Hash == (common.Hash{}) {
		return Head{}, ErrEvidence
	}
	return Head{h, header.Hash.Hex(), header.ParentHash.Hex(), uint64(header.Timestamp)}, nil
}

var venue = common.HexToAddress(c.Perps)
var feed = common.HexToAddress(c.Feed)

func (n Node) Read(ctx context.Context, h uint64, live []string) (Capture, error) {
	var b Capture
	call := func(dst any, method string, args ...any) error {
		return n.Client.CallContext(ctx, dst, method, args...)
	}
	var chain hexutil.Uint64
	if err := call(&chain, "eth_chainId"); err != nil {
		return b, err
	}
	b.Chain = uint64(chain)
	tag := hexutil.EncodeUint64(h)
	if err := call(&b.Body, "eth_getBlockByNumber", tag, true); err != nil {
		return b, err
	}
	if uint64(b.Body.Number) != h || b.Chain != c.ChainID || b.Body.Transactions == nil {
		return b, ErrEvidence
	}
	for _, tx := range b.Body.Transactions {
		var r WireReceipt
		if err := call(&r, "eth_getTransactionReceipt", tx.Hash); err != nil {
			return b, err
		}
		b.Receipts = append(b.Receipts, r)
	}
	if err := call(&b.Logs, "eth_getLogs", map[string]any{"fromBlock": tag, "toBlock": tag, "address": []common.Address{venue, feed}}); err != nil {
		return b, err
	}
	sort.Slice(b.Logs, func(i, j int) bool { return b.Logs[i].LogIndex < b.Logs[j].LogIndex })
	ids := map[string]bool{}
	for _, id := range live {
		ids[id] = true
	}
	for _, l := range b.Logs {
		event, err := decode(l)
		if err != nil {
			return b, err
		}
		for _, id := range orderIDs(event) {
			ids[id] = true
		}
	}
	b.Details = map[string]hexutil.Bytes{}
	for _, id := range keys(ids) {
		data, err := c.Venue.EncodeCall(c.GetOrderDetailsArgs{OrderId: num(id)})
		if err != nil {
			return b, err
		}
		var raw hexutil.Bytes
		if err := call(&raw, "eth_call", map[string]any{"to": venue, "data": hexutil.Bytes(data)}, tag); err != nil {
			return b, err
		}
		b.Details[id] = raw
	}
	if n.Observe == nil {
		return b, ErrEvidence
	}
	var err error
	if b.Evidence, err = n.Observe(ctx, b.Body.head()); err != nil {
		return b, err
	}
	after, err := n.Header(ctx, h)
	if err != nil {
		return b, err
	}
	if after != b.Body.head() {
		return b, ErrFork
	}
	return b, nil
}

func keys[T any](m map[string]T) []string {
	out := make([]string, 0, len(m))
	for k := range m {
		out = append(out, k)
	}
	sort.Strings(out)
	return out
}
func decimal(v *hexutil.Big) string {
	if v == nil {
		return ""
	}
	return v.ToInt().String()
}

// Participant is a deterministic pseudonym, not encryption.
func Participant(a common.Address) string { return hash(append([]byte("MMJ/1:participant:"), a[:]...)) }
func Synthetic(tag string, h uint64) common.Hash {
	return crypto.Keccak256Hash(binary.BigEndian.AppendUint64([]byte(tag), h))
}

func decode(l Log) (any, error) {
	switch l.Address {
	case venue:
		return c.Venue.DecodeEvent(l.Topics, l.Data)
	case feed:
		return c.PriceFeed.DecodeEvent(l.Topics, l.Data)
	}
	return nil, ErrEvidence
}

// fields removes participant addresses and excludes opaque bytes from evidence.
func fields(x any) Fields {
	v := reflect.ValueOf(x)
	out := Fields{}
	for i := 0; i < v.NumField(); i++ {
		k := v.Type().Field(i).Name
		f := v.Field(i)
		switch a := f.Interface().(type) {
		case common.Address:
			out[k] = Participant(a)
		case []byte:
			out[k+"Digest"] = hash(a)
		case [16]byte:
			out[k] = hexutil.Encode(a[:])
		default:
			if f.Kind() == reflect.Struct {
				for key, val := range fields(f.Interface()) {
					out[key] = val
				}
			} else {
				out[k] = fmt.Sprint(a)
			}
		}
	}
	return out
}

func (b Capture) block() (Block, []Lifecycle, error) {
	e, w := b.Evidence, b.Body
	out := Block{Head: w.head(), Software: e.Software, Rules: e.Rules}
	var requests []Lifecycle
	bad := func(reason string) (Block, []Lifecycle, error) {
		return Block{}, nil, fmt.Errorf("%w: %s", ErrEvidence, reason)
	}
	if b.Chain != c.ChainID || w.Hash == (common.Hash{}) || w.Timestamp == 0 || e.Software == "" || e.Rules == "" || w.Transactions == nil || b.Logs == nil || len(w.Transactions) != len(b.Receipts) {
		return bad("incomplete block")
	}
	seen := map[common.Hash]bool{}
	var ordinary []Log
	for i, tx := range w.Transactions {
		r := b.Receipts[i]
		if tx.BlockHash != w.Hash || tx.Hash == (common.Hash{}) || seen[tx.Hash] || tx.TransactionIndex == nil || int(*tx.TransactionIndex) != i || tx.Input == nil || tx.Nonce == nil || tx.Gas == nil || tx.Value == nil || tx.From == (common.Address{}) {
			return bad("body")
		}
		seen[tx.Hash] = true
		if r.BlockHash != w.Hash || r.TransactionHash != tx.Hash || r.TransactionIndex == nil || int(*r.TransactionIndex) != i || r.Status == nil || *r.Status > 1 || r.GasUsed == nil || r.EffectiveGasPrice == nil || r.Logs == nil || (*r.Status == 0 && len(r.Logs) > 0) {
			return bad("receipt")
		}
		t := Transaction{Hash: tx.Hash.Hex(), From: Participant(tx.From), Value: decimal(tx.Value), Nonce: uint64(*tx.Nonce), Gas: uint64(*tx.Gas), GasPrice: decimal(tx.GasPrice), MaxFee: decimal(tx.MaxFeePerGas), PriorityFee: decimal(tx.MaxPriorityFeePerGas), InputDigest: hash(*tx.Input)}
		if tx.To != nil {
			t.To = Participant(*tx.To)
			if *tx.To == venue {
				t.To = c.Perps
				sig, args, err := c.Venue.DecodeCall(*tx.Input)
				if err != nil && *r.Status != 0 {
					return bad("undecodable successful call")
				}
				if err != nil {
					sig = "unknown"
				}
				f := Fields{}
				if args != nil {
					f = fields(args)
				}
				f["From"] = t.From
				f["TxHash"] = t.Hash
				if *r.Status == 0 {
					f["Refusal"] = "unknown"
					if raw, ok := e.Refusals[tx.Hash.Hex()]; ok {
						refusal, err := c.Venue.DecodeRefusal(raw)
						if err != nil {
							return bad("invalid revert")
						}
						f["Refusal"] = refusal
					}
					sig = "revert " + sig
				}
				requests = append(requests, Lifecycle{At: Location{Height: out.Head.Height, Hash: out.Head.Hash, Tx: uint64(i)}, Request: true, Name: sig, Fields: f})
			}
		}
		out.Transactions = append(out.Transactions, t)
		rec := Receipt{Hash: t.Hash, Kind: "body", Index: uint64(i), GasUsed: uint64(*r.GasUsed), EffectiveGasPrice: decimal(r.EffectiveGasPrice), Status: uint64(*r.Status)}
		for _, l := range r.Logs {
			if l.TransactionHash != tx.Hash || int(l.TransactionIndex) != i || l.Removed || l.BlockHash != w.Hash || l.BlockNumber != w.Number {
				return bad("receipt log")
			}
			if l.Address == venue || l.Address == feed {
				ordinary = append(ordinary, l)
				rec.Logs = append(rec.Logs, uint64(l.LogIndex))
			}
		}
		out.Receipts = append(out.Receipts, rec)
	}
	// Compare the two RPC surfaces, including order, before accepting synthetic suffixes.
	if len(b.Logs) < len(ordinary) {
		return bad("missing logs")
	}
	for i, l := range b.Logs {
		if l.Removed || l.BlockHash != w.Hash || l.BlockNumber != w.Number || i > 0 && (b.Logs[i-1].LogIndex >= l.LogIndex || b.Logs[i-1].TransactionIndex > l.TransactionIndex) {
			return bad("log provenance or order")
		}
		if i < len(ordinary) {
			if !reflect.DeepEqual(ordinary[i], l) {
				return bad("receipt/log mismatch")
			}
			continue
		}
		// Native consensus transactions are absent from the EVM body.
		// Identify the perps suffix by its height-bound hash, keeping
		// the actual consensus index and rejecting a split receipt.
		if uint64(l.TransactionIndex) < uint64(len(w.Transactions)) {
			return bad("synthetic overlaps body")
		}
		offset := uint64(l.TransactionIndex) - uint64(len(w.Transactions))
		if l.TransactionHash == Synthetic("perps-endblock", out.Head.Height) {
			offset = 0
			if i > len(ordinary) && l.TransactionIndex != b.Logs[i-1].TransactionIndex {
				return bad("split perps suffix")
			}
		}
		tags := []string{"perps-endblock", "spot-endblock", "v6120-activation"}
		if offset >= uint64(len(tags)) || l.TransactionHash != Synthetic(tags[offset], out.Head.Height) || seen[l.TransactionHash] {
			return bad("synthetic identity")
		}
		if i == len(ordinary) || l.TransactionIndex != b.Logs[i-1].TransactionIndex {
			out.Receipts = append(out.Receipts, Receipt{Hash: l.TransactionHash.Hex(), Kind: tags[offset], Index: uint64(l.TransactionIndex), Status: 1})
		}
		rec := &out.Receipts[len(out.Receipts)-1]
		rec.Logs = append(rec.Logs, uint64(l.LogIndex))
	}
	return out, requests, nil
}

var ErrFork = errors.New("canonical parent changed")

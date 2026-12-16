package sim

import (
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"math/big"
	"slices"
	"strconv"

	"github.com/Sidiora-Labs/Paxeer-X-Network/modules/perps/types"
	sdk "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/types"
	c "github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/contract"
	r "github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/recorder"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/common/hexutil"
	eth "github.com/ethereum/go-ethereum/core/types"
)

type submission struct {
	from  common.Address
	input []byte
}

type blockTrace struct {
	logs  map[int][]*eth.Log
	feeds []submission
}

// Run the actual view at the same post-EndBlock state as IterateBook.
func (v *venue) view(call any) ([]byte, error) {
	input, err := c.Venue.EncodeCall(call)
	if err != nil {
		return nil, err
	}
	method, err := v.abi.MethodById(input)
	if err != nil {
		return nil, err
	}
	args, err := method.Inputs.Unpack(input[4:])
	if err != nil {
		return nil, err
	}
	raw, err := v.exec.Execute(v.ctx, method, common.Address{}, common.Address{}, args, new(big.Int), true, nil, nil)
	if err != nil {
		return nil, err
	}
	value, err := c.Venue.DecodeResult(call, raw)
	if err != nil {
		return nil, err
	}
	encoded, err := c.Venue.EncodeResult(value)
	if err != nil || !bytes.Equal(raw, encoded) {
		return nil, fmt.Errorf("noncanonical %s result", method.Name)
	}
	return encoded, nil
}

// Compute the independent checksum directly from stored keeper words.
func stored(o types.Order) r.Order {
	return r.Order{ID: o.ID.Dec(), Owner: r.Participant(o.Account), Market: strconv.FormatUint(o.MarketID, 10), Buy: o.IsLong,
		Limit: o.LimitPrice.Dec(), Trigger: o.TriggerPrice.Dec(), Acceptable: o.AcceptablePrice.Dec(), Leverage: o.Leverage.Dec(),
		ClientID: fmt.Sprintf("%x", o.Cloid), ReduceOnly: o.ReduceOnly, Type: uint8(o.Type), TIF: uint8(o.TimeInForce),
		Status: uint8(o.Status), Deadline: o.Deadline, Sequence: o.Sequence, Size: o.SizeBase.Dec(), Filled: o.FilledBase.Dec(),
		Remaining: new(big.Int).Sub(o.SizeBase.ToBig(), o.FilledBase.ToBig()).String()}
}

func initial(o *types.Order) ([]byte, error) {
	return c.Venue.EncodeResult(c.GetOrderDetailsResult{Details: c.GetOrderDetailsResultDetails{
		OrderId: o.ID.ToBig(), User: o.Account, MarketId: new(big.Int).SetUint64(o.MarketID), IsLong: o.IsLong,
		OrderType: uint8(o.Type), TimeInForce: uint8(o.TimeInForce), Status: uint8(o.Status), ReduceOnly: o.ReduceOnly,
		LimitPrice: o.LimitPrice.ToBig(), TriggerPrice: o.TriggerPrice.ToBig(), AcceptablePrice: o.AcceptablePrice.ToBig(),
		SizeUsd: o.SizeUsd.ToBig(), SizeBase: o.SizeBase.ToBig(), FilledBase: o.FilledBase.ToBig(), Leverage: o.Leverage.ToBig(),
		Deadline: o.Deadline, Cloid: o.Cloid, Sequence: o.Sequence}})
}

func qty(n uint64) *hexutil.Uint64 { x := hexutil.Uint64(n); return &x }

type decisionFrame struct {
	Frame string
	Clock r.Clock
}

type recording struct {
	parent   common.Hash
	rules    string
	day      int64
	sent     map[int64]decisionFrame
	nonces   map[common.Address]uint64
	terminal map[string]bool
}

func (s *recording) capture(v *venue, f Frame, start int64) (r.Capture, error) {
	var b r.Capture
	h := uint64(f.Height)
	data, err := json.Marshal(f)
	if err != nil {
		return b, err
	}
	b.Chain = c.ChainID
	b.Body = r.WireBlock{Hash: sha256.Sum256(append(s.parent.Bytes(), data...)), ParentHash: s.parent, Number: hexutil.Uint64(h), Timestamp: hexutil.Uint64(f.TimeMS / 1000), Transactions: []r.WireTx{}}
	b.Logs = []r.Log{}
	b.Details = map[string]hexutil.Bytes{}
	e := &b.Evidence
	e.Clock = r.Clock{UTC: f.TimeMS * 1e6, Elapsed: (f.TimeMS - start) * 1e6, Session: "sim"}
	e.Software = "sim/1-contract/1"
	e.House = r.Participant(v.accounts["house"])
	params, err := v.k.GetParams(v.ctx)
	if err != nil {
		return b, err
	}
	raw, err := json.Marshal(params)
	if err != nil {
		return b, err
	}
	e.Rules = fmt.Sprintf("%x", sha256.Sum256(raw))
	e.Fair = map[string]string{"0": f.Markets[0].State.IndexPrice.Dec()}
	e.Keeper = r.Fields{"params": string(raw)}
	// Preserve hidden state (including queue keys and cursors) on rule changes
	// and UTC boundaries. This fixture has no credentials or real identities.
	day := f.TimeMS / 86400000
	if e.Rules != s.rules || day != s.day {
		s.day, s.rules = day, e.Rules
		it := v.ctx.KVStore(v.key).Iterator(nil, nil)
		defer it.Close()
		for ; it.Valid(); it.Next() {
			e.Keeper[hexutil.Encode(it.Key())] = hexutil.Encode(it.Value())
		}
	}
	e.Accounts = map[string]hexutil.Bytes{}
	for _, a := range v.accounts {
		x, err := v.view(c.GetAccountArgs{Account: a})
		if err != nil {
			return b, err
		}
		e.Accounts[r.Participant(a)] = x
	}
	live := map[string]r.Order{}
	for _, o := range f.Orders {
		id := o.ID.Dec()
		if s.terminal[id] {
			continue
		}
		if o.Status <= types.OrderStatusResting {
			live[id] = stored(o)
		} else {
			s.terminal[id] = true
		}
		x, err := v.view(c.GetOrderDetailsArgs{OrderId: o.ID.ToBig()})
		if err != nil {
			return b, err
		}
		b.Details[id] = x
	}
	e.Checksum = r.Checksum(live)
	e.Initial = map[string]hexutil.Bytes{}
	e.Refusals = map[string]hexutil.Bytes{}
	e.Reasons = map[string]string{}
	if s.sent == nil {
		s.sent = map[int64]decisionFrame{}
	}
	s.sent[f.Height] = decisionFrame{s.parent.Hex(), e.Clock}
	logs := func(i int, hash common.Hash) ([]r.Log, error) {
		out := []r.Log{}
		for _, l := range v.trace.logs[i] {
			event, err := c.Venue.DecodeEvent(l.Topics, l.Data)
			if err != nil {
				return nil, err
			}
			topics, data, err := c.Venue.EncodeEvent(event)
			if err != nil {
				return nil, err
			}
			if !slices.Equal(topics, l.Topics) || !bytes.Equal(data, l.Data) {
				return nil, fmt.Errorf("event encoding changed at index %d", i)
			}
			if _, ok := event.(c.OrderCancelled); ok && i < len(f.Receipts) && f.Receipts[i].Call.Op == "cancel" {
				e.Reasons[strconv.Itoa(len(b.Logs))] = "explicit cancel"
			}
			x := r.Log{BlockHash: b.Body.Hash, BlockNumber: b.Body.Number, TransactionHash: hash, TransactionIndex: hexutil.Uint64(i), LogIndex: hexutil.Uint64(len(b.Logs)), Address: l.Address, Topics: topics, Data: data}
			b.Logs = append(b.Logs, x)
			out = append(out, x)
		}
		return out, nil
	}
	for i := 0; i < len(f.Receipts)+len(v.trace.feeds); i++ {
		var from common.Address
		var to *common.Address
		var input hexutil.Bytes
		var receipt Receipt
		if i < len(f.Receipts) {
			receipt = f.Receipts[i]
			call := receipt.Call
			switch call.Op {
			case "pause", "resume":
				msg := types.MsgSetPaused{Authority: v.k.Authority(), Paused: call.Op == "pause"}
				a, err := sdk.AccAddressFromBech32(msg.Authority)
				if err != nil {
					return b, err
				}
				from = common.BytesToAddress(a)
				input, err = msg.Marshal()
				if err != nil {
					return b, err
				}
			default:
				from = v.accounts[call.Account]
				venue := common.HexToAddress(c.Perps)
				to = &venue
				input, err = call.encode()
				if err != nil {
					return b, err
				}
				if o := receipt.Placed; o != nil {
					x, err := initial(o)
					if err != nil {
						return b, err
					}
					e.Initial[o.ID.Dec()] = x
				}
			}
		} else {
			feed := v.trace.feeds[i-len(f.Receipts)]
			from, input = feed.from, feed.input
		}
		nonce := s.nonces[from]
		s.nonces[from]++
		hash := sha256.Sum256(append([]byte(fmt.Sprintf("%s/%d/%d/", from.Hex(), nonce, h)), input...))
		tx := r.WireTx{Hash: hash, BlockHash: b.Body.Hash, TransactionIndex: qty(uint64(i)), From: from, To: to, Input: &input, Nonce: qty(nonce), Gas: qty(receipt.PrecompileGas), Value: new(hexutil.Big), GasPrice: new(hexutil.Big)}
		ls, err := logs(i, hash)
		if err != nil {
			return b, err
		}
		wr := r.WireReceipt{TransactionHash: hash, BlockHash: b.Body.Hash, TransactionIndex: tx.TransactionIndex, GasUsed: tx.Gas, EffectiveGasPrice: tx.GasPrice, Status: qty(1), Logs: ls}
		if receipt.Error != "" {
			wr.Status = qty(0)
			e.Refusals[tx.Hash.Hex()] = common.FromHex(receipt.Revert)
		}
		b.Body.Transactions = append(b.Body.Transactions, tx)
		b.Receipts = append(b.Receipts, wr)
		if from == v.accounts["house"] {
			decision := fmt.Sprintf("script/%d/%d", receipt.Sent, nonce)
			intent := r.Intent{Decision: decision, Frame: s.sent[receipt.Sent].Frame, Strategy: "script/1", Market: "0", LocalSequence: nonce, Action: receipt.Call.Op, Proposed: r.Fields{"label": receipt.Call.Label, "usd": receipt.Call.USD, "limit": receipt.Call.Limit}}
			attempt := r.Attempt{Chain: c.ChainID, Epoch: 1, Nonce: nonce, Attempt: 1, Account: e.House, Decision: decision, ClientID: receipt.Call.Cloid, Hash: tx.Hash.Hex(), State: "included", PayloadDigest: fmt.Sprintf("%x", sha256.Sum256(input)), Inclusion: &r.Location{Height: h, Hash: b.Body.Hash.Hex(), Tx: uint64(i)}}
			if receipt.Error != "" {
				attempt.State = "reverted"
				attempt.Refusal = receipt.Error
			}
			sent := s.sent[receipt.Sent].Clock
			attempt.Times = map[string]int64{"sent": sent.UTC, "included": e.Clock.UTC}
			e.Extra = append(e.Extra, r.Record{Clock: sent, Intent: &intent}, r.Record{Clock: e.Clock, Transaction: &attempt})
		}
	}
	if f.SyntheticIndex != nil {
		if *f.SyntheticIndex != len(b.Body.Transactions) {
			return b, fmt.Errorf("synthetic index mismatch")
		}
		if _, err := logs(*f.SyntheticIndex, r.Synthetic("perps-endblock", h)); err != nil {
			return b, err
		}
	}
	s.parent = b.Body.Hash
	return b, nil
}

// CaptureDriver exposes the proof recorder for arbitrary BTC scenarios.
// Discard after any error. Only use with synthetic account names.
type CaptureDriver struct {
	driver *Driver
	state  recording
	start  int64
}

func NewCaptureDriver(s Scenario) (*CaptureDriver, error) {
	d, err := New(s)
	if err != nil {
		return nil, err
	}
	if _, ok := d.v.accounts["house"]; !ok || !slices.Contains(d.v.markets, uint64(0)) {
		return nil, fmt.Errorf("capture requires house and BTC")
	}
	return &CaptureDriver{driver: d, start: s.Blocks[0].TimeMS, state: recording{
		parent: r.Synthetic("simulation", 0), nonces: map[common.Address]uint64{}, terminal: map[string]bool{},
	}}, nil
}

func (d *CaptureDriver) Step(b Block) (Frame, r.Capture, error) {
	v := d.driver.v
	v.trace = &blockTrace{logs: map[int][]*eth.Log{}}
	f, err := d.driver.Step(b)
	if err != nil {
		return f, r.Capture{}, err
	}
	for _, e := range f.Diagnostics {
		if e.Name == "perps_endblock_error" {
			return f, r.Capture{}, fmt.Errorf("end %d: %v", f.Height, e)
		}
	}
	c, err := d.state.capture(v, f, d.start)
	return f, c, err
}

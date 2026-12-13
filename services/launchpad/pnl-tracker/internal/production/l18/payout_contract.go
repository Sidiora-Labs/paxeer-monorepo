package l18

import (
	"context"
	"crypto/ecdsa"
	"errors"
	"math/big"
	"os"
	"strings"
	"time"

	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/common/hexutil"
	"github.com/ethereum/go-ethereum/core/types"
	"github.com/ethereum/go-ethereum/crypto"
	"github.com/ethereum/go-ethereum/rpc"
	"github.com/jackc/pgx/v5"
)

const (
	payoutAdapter = "RewardPayout"
	payoutPaused  = "paused"
	payoutEmpty   = "waiting for funding"
	payoutLimited = "cap reached"
)

var payABI = parseABI(`[{"type":"function","name":"pay","inputs":[{"name":"items","type":"tuple[]","components":[{"name":"programme","type":"uint8"},{"name":"period","type":"uint32"},{"name":"wallet","type":"address"},{"name":"amount","type":"uint256"}]}],"outputs":[]}]`)

type instruction struct {
	Programme uint8
	Period    uint32
	Wallet    common.Address
	Amount    *big.Int
}

func (i instruction) id() string {
	return crypto.Keccak256Hash(word(uint64(i.Programme)), word(uint64(i.Period)), common.LeftPadBytes(i.Wallet.Bytes(), 32)).Hex()
}
func word(n uint64) []byte { return new(big.Int).SetUint64(n).FillBytes(make([]byte, 32)) }

type Dispatcher struct {
	// In-memory pagination only. Immutable membership and replay protection live in PostgreSQL.
	cursor                             candidateKey
	ledger                             *Ledger
	client                             *rpc.Client
	contract, codeHash, signer, stream string
	chain                              uint64
	key                                *ecdsa.PrivateKey
}

// ConfigureDispatcher is called before starting either reward reader or writer.
// The deployment document binds funding proofs and payouts to the same custody.
func ConfigureDispatcher(ctx context.Context, l *Ledger, client *rpc.Client, stream string, programs []Program) (*Dispatcher, error) {
	switch os.Getenv("PNL_PAYOUT_ENABLED") {
	case "", "false":
		for _, p := range programs {
			if p.Adapter == payoutAdapter {
				l.contractLane = true
			}
		}
		return nil, nil
	case "true":
	default:
		return nil, ErrInvalid
	}
	key, err := crypto.HexToECDSA(strings.TrimPrefix(os.Getenv("PNL_PAYOUT_KEY"), "0x"))
	if err != nil {
		return nil, errors.New("invalid payout signer")
	}
	d := &Dispatcher{ledger: l, client: client, stream: stream, key: key, chain: 125, contract: strings.ToLower(os.Getenv("PNL_PAYOUT_ADDRESS")), codeHash: strings.ToLower(os.Getenv("PNL_PAYOUT_CODE_HASH")), signer: strings.ToLower(crypto.PubkeyToAddress(key.PublicKey).Hex())}
	if os.Getenv("PNL_PAYOUT_CHAIN_ID") != "125" || !address.MatchString(d.contract) || !hash.MatchString(d.codeHash) || stream == "" || len(programs) == 0 {
		return nil, ErrInvalid
	}
	for _, p := range programs {
		if p.Custody != d.contract || p.AdapterCodeHash != d.codeHash || p.Adapter != payoutAdapter || p.Asset != USDL {
			return nil, errors.New("reward programme custody mismatch")
		}
	}
	if _, err = d.snapshot(ctx); err != nil {
		return nil, err
	}
	if err = l.payoutWrite(ctx, func(tx pgx.Tx) error {
		var ok bool
		return tx.QueryRow(ctx, "SELECT singleton FROM l18_dispatch WHERE singleton").Scan(&ok)
	}); err != nil {
		return nil, err
	}
	l.contractLane = true
	l.dispatch = true
	return d, nil
}

type chainState struct {
	idle    time.Duration
	day     uint32
	paused  bool
	balance *big.Int
}

func (d *Dispatcher) view(result *hexutil.Bytes, signature string, args ...[]byte) rpc.BatchElem {
	data := crypto.Keccak256([]byte(signature))[:4]
	for _, arg := range args {
		data = append(data, arg...)
	}
	return rpc.BatchElem{Method: "eth_call", Args: []any{map[string]string{"to": d.contract, "data": hexutil.Encode(data)}, "latest"}, Result: result}
}

// Never propagate RPC errors from the signing boundary. Providers can echo
// request bodies, transport credentials or arbitrary error detail.
func (d *Dispatcher) read(ctx context.Context, calls ...rpc.BatchElem) error {
	if d.client.BatchCallContext(ctx, calls) != nil {
		return ErrUnavailable
	}
	for _, call := range calls {
		if call.Error != nil {
			return ErrUnavailable
		}
	}
	return nil
}

func (d *Dispatcher) snapshot(ctx context.Context) (chainState, error) {
	var chain hexutil.Uint64
	var header struct{ Timestamp hexutil.Uint64 }
	var code, token, key, paused, balance hexutil.Bytes
	err := d.read(ctx,
		rpc.BatchElem{Method: "eth_chainId", Result: &chain},
		rpc.BatchElem{Method: "eth_getBlockByNumber", Args: []any{"latest", false}, Result: &header},
		rpc.BatchElem{Method: "eth_getCode", Args: []any{d.contract, "latest"}, Result: &code},
		d.view(&token, "TOKEN()"), d.view(&key, "payoutKey()"), d.view(&paused, "emergencyPaused()"), d.view(&balance, "balance()"))
	if err != nil || uint64(chain) != d.chain || header.Timestamp < 86400 || len(code) == 0 || crypto.Keccak256Hash(code).Hex() != d.codeHash ||
		hexutil.Encode(token) != addressTopic(USDL) || hexutil.Encode(key) != addressTopic(d.signer) || len(paused) != 32 || len(balance) != 32 {
		return chainState{}, errors.New("payout deployment unavailable")
	}
	// An idle dispatcher needs no calls until the next health check or day close.
	return chainState{day: uint32(header.Timestamp / 86400), paused: new(big.Int).SetBytes(paused).Sign() != 0, balance: new(big.Int).SetBytes(balance),
		idle: min(30*time.Second, time.Duration(86400-header.Timestamp%86400)*time.Second)}, nil
}

type budget struct{ item, period, day, balance *big.Int }

type periodKey struct {
	programme uint8
	day       uint32
}

func (i instruction) scope() periodKey { return periodKey{i.Programme, i.Period} }

func (d *Dispatcher) budgets(ctx context.Context, groups []payoutGroup, balance *big.Int) (map[periodKey]budget, error) {
	results := map[periodKey]*hexutil.Bytes{}
	var calls []rpc.BatchElem
	for _, g := range groups {
		if results[g.scope()] != nil || g.frozen {
			continue
		}
		data := new(hexutil.Bytes)
		results[g.scope()] = data
		calls = append(calls, d.view(data, "remaining(uint8,uint32)", word(uint64(g.Programme)), word(uint64(g.Period))))
	}
	for len(calls) > 0 {
		n := min(len(calls), 50)
		if err := d.read(ctx, calls[:n]...); err != nil {
			return nil, err
		}
		calls = calls[n:]
	}
	out := make(map[periodKey]budget, len(results))
	daily := new(big.Int)
	for key, raw := range results {
		data := *raw
		if len(data) != 96 {
			return nil, ErrUnavailable
		}
		available := new(big.Int).SetBytes(data[64:])
		if len(out) == 0 || daily.Cmp(available) > 0 {
			daily.Set(available)
		}
		out[key] = budget{new(big.Int).SetBytes(data[:32]), new(big.Int).SetBytes(data[32:64]), daily, balance}
	}
	return out, nil
}

func (b budget) take(n *big.Int) string {
	if n.Cmp(b.balance) > 0 {
		return payoutEmpty
	}
	if n.Cmp(b.item) > 0 || n.Cmp(b.period) > 0 || n.Cmp(b.day) > 0 {
		return payoutLimited
	}
	b.period.Sub(b.period, n)
	b.day.Sub(b.day, n)
	b.balance.Sub(b.balance, n)
	return ""
}

func (d *Dispatcher) sign(ctx context.Context, data []byte, nonce uint64) (*types.Transaction, error) {
	var price hexutil.Big
	var gas hexutil.Uint64
	if d.read(ctx, rpc.BatchElem{Method: "eth_gasPrice", Result: &price}, rpc.BatchElem{Method: "eth_estimateGas", Args: []any{map[string]string{"from": d.signer, "to": d.contract, "data": hexutil.Encode(data)}}, Result: &gas}) != nil || gas == 0 {
		return nil, ErrUnavailable
	}
	tx := types.NewTransaction(nonce, common.HexToAddress(d.contract), new(big.Int), uint64(gas)*11/10, price.ToInt(), data)
	return types.SignTx(tx, types.LatestSignerForChainID(new(big.Int).SetUint64(d.chain)), d.key)
}

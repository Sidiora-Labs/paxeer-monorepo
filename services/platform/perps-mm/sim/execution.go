package sim

import (
	"fmt"
	"math/big"

	eth "github.com/Sidiora-Labs/Paxeer-X-Network/modules/evm/keeper"
	"github.com/Sidiora-Labs/Paxeer-X-Network/modules/evm/state"
	"github.com/Sidiora-Labs/Paxeer-X-Network/modules/perps/types"
	sdk "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/types"
	"github.com/ethereum/go-ethereum/accounts/abi"
	"github.com/ethereum/go-ethereum/common"
	ethtypes "github.com/ethereum/go-ethereum/core/types"
	"github.com/ethereum/go-ethereum/core/vm"
	"github.com/holiman/uint256"
)

type Event struct {
	Name string
	Args map[string]string
}

type Receipt struct {
	Placed                 *types.Order
	Call                   Call
	Sent                   int64
	Index                  int
	Error, Revert, OrderID string
	PrecompileGas          uint64
	PaidWei                string
	Events                 []Event
}

type logHost struct{ state.EVMKeeper }

func (logHost) GetFeeCollectorAddress(sdk.Context) (common.Address, error) {
	return common.Address{}, nil
}

type orderTuple struct {
	MarketId                                                                       *big.Int
	IsLong                                                                         bool
	OrderType, TimeInForce                                                         uint8
	SizeUsd, Leverage, LimitPrice, TriggerPrice, AcceptablePrice, CollateralAmount *big.Int
	ReduceOnly                                                                     bool
	TakeProfitPrice, StopLossPrice                                                 *big.Int
	Deadline                                                                       uint64
	Cloid                                                                          [16]byte
}

func (c Call) encode(contract abi.ABI) ([]byte, error) {
	var cloid [16]byte
	if len(c.Cloid) > 16 {
		return nil, fmt.Errorf("cloid longer than 16 bytes")
	}
	copy(cloid[:], c.Cloid)
	market := new(big.Int).SetUint64(c.Market)
	switch c.Op {
	case "place":
		if c.Leverage == "" {
			c.Leverage = "1"
		}
		t := orderTuple{MarketId: market, IsLong: c.Buy, OrderType: c.Type, TimeInForce: c.TIF, ReduceOnly: c.ReduceOnly, Deadline: c.Deadline, Cloid: cloid}
		for _, field := range []struct {
			src   string
			dest  **big.Int
			scale int
		}{
			{c.USD, &t.SizeUsd, 18}, {c.Leverage, &t.Leverage, 18}, {c.Limit, &t.LimitPrice, 18}, {c.Trigger, &t.TriggerPrice, 18}, {c.Bound, &t.AcceptablePrice, 18}, {c.Collateral, &t.CollateralAmount, 6}, {c.TP, &t.TakeProfitPrice, 18}, {c.SL, &t.StopLossPrice, 18},
		} {
			n, err := fixed(field.src, field.scale)
			if err != nil {
				return nil, err
			}
			*field.dest = n
		}
		return contract.Pack("placeOrder", t)
	case "cancel", "close", "liquidate", "execute":
		if c.Op == "cancel" && c.Cloid != "" && c.ID == "" {
			return contract.Pack("cancelByCloid", market, cloid)
		}
		if c.ID == "" || c.Cloid != "" {
			return nil, fmt.Errorf("expected one target for %s", c.Op)
		}
		id, err := fixed(c.ID, 0)
		if err != nil {
			return nil, err
		}
		name := map[string]string{"cancel": "cancelOrder", "close": "closePosition", "liquidate": "liquidate", "execute": "executeOrder"}[c.Op]
		return contract.Pack(name, id)
	}
	return nil, fmt.Errorf("unknown operation %q", c.Op)
}

func (v *venue) apply(r *Receipt) error {
	c := r.Call
	switch c.Op {
	case "pause", "resume":
		return v.k.SetPaused(v.ctx, v.k.Authority(), c.Op == "pause")
	case "enable", "disable", "cap":
		m, err := v.k.GetMarket(v.ctx, c.Market)
		if err != nil {
			return err
		}
		if c.Op == "cap" {
			n, err := fixed(c.USD, 18)
			if err != nil {
				return err
			}
			m.OiCapUsd = sdk.NewIntFromBigInt(n)
		} else {
			m.Enabled = c.Op == "enable"
		}
		return v.k.SetMarket(v.ctx, v.k.Authority(), m)
	}
	caller, ok := v.accounts[c.Account]
	if !ok || c.Account == "fees" || c.Account == "insurance" {
		return fmt.Errorf("invalid caller %q", c.Account)
	}
	input, err := c.encode(v.abi)
	if err != nil {
		return err
	}
	method, err := v.abi.MethodById(input)
	if err != nil {
		return err
	}
	args, err := method.Inputs.Unpack(input[4:])
	if err != nil {
		return err
	}
	r.PrecompileGas = v.exec.RequiredGas(input[4:], method)
	if c.GasPriceWei != "" {
		gas, err := fixed(c.GasPriceWei, 0)
		if err != nil {
			return err
		}
		if c.GasUsed == 0 {
			return fmt.Errorf("gas price requires recorded gas used")
		}
		r.PaidWei = gas.Mul(gas, new(big.Int).SetUint64(c.GasUsed)).String()
	}
	ctx, write := v.ctx.WithTxIndex(r.Index).CacheContext()
	db := state.NewDBImpl(ctx, logHost{}, true)
	ret, err := v.exec.Execute(ctx, method, caller, caller, args, new(big.Int), false, &vm.EVM{StateDB: db}, nil)
	if err != nil {
		if len(ret) != 4 {
			return fmt.Errorf("%s executor: %w", method.Name, err)
		}
		r.Error = err.Error()
		r.Revert = fmt.Sprintf("%x", ret)
		return nil
	}
	r.Events, err = v.decode(db.GetAllLogs())
	if err != nil {
		return err
	}
	if c.Op == "place" {
		r.OrderID = new(big.Int).SetBytes(ret).String()
		order, err := v.k.GetOrder(ctx, *new(uint256.Int).SetBytes(ret))
		if err != nil {
			return err
		}
		r.Placed = &order
	}
	write()
	return nil
}

func (v *venue) endBlock(f *Frame, count int) error {
	v.sink.last = nil
	v.k.EndBlock(v.ctx)
	if r := v.sink.last; r != nil {
		f.SyntheticIndex = &count
		events, err := v.decode(eth.GetLogsForTx(r, 0))
		if err != nil {
			return err
		}
		f.End = events
	}
	for _, e := range v.ctx.EventManager().Events() {
		fields := map[string]string{}
		for _, a := range e.Attributes {
			fields[string(a.Key)] = string(a.Value)
		}
		f.Diagnostics = append(f.Diagnostics, Event{e.Type, fields})
	}
	return nil
}

func (v *venue) decode(logs []*ethtypes.Log) ([]Event, error) {
	var out []Event
	for _, l := range logs {
		e, err := v.abi.EventByID(l.Topics[0])
		if err != nil {
			return nil, err
		}
		args := map[string]any{}
		if err = e.Inputs.NonIndexed().UnpackIntoMap(args, l.Data); err != nil {
			return nil, err
		}
		var indexed abi.Arguments
		for _, a := range e.Inputs {
			if a.Indexed {
				indexed = append(indexed, a)
			}
		}
		if err = abi.ParseTopicsIntoMap(args, indexed, l.Topics[1:]); err != nil {
			return nil, err
		}
		fields := map[string]string{}
		for k, x := range args {
			fields[k] = fmt.Sprint(x)
		}
		if e.Name == types.EventFill {
			// All seed markets have pxDecimals + szDecimals <= 18. Enforce
			// exact inversion so a new, finer grid cannot silently lose base.
			usd := args["sizeUsd"].(*big.Int)
			price := args["price"].(*big.Int)
			n := new(big.Int).Mul(usd, big.NewInt(1e18))
			q, rem := new(big.Int).QuoRem(n, price, new(big.Int))
			if rem.Sign() != 0 {
				return nil, fmt.Errorf("inexact Fill base")
			}
			fields["sizeBase"] = q.String()
		}
		out = append(out, Event{e.Name, fields})
	}
	return out, nil
}

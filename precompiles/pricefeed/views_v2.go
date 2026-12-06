package pricefeed

import (
	"errors"
	"math/big"

	sdk "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/types"
	"github.com/ethereum/go-ethereum/accounts/abi"
)

type RoundView struct {
	IndexPrice        *big.Int
	MarkPrice         *big.Int
	TimestampMs       uint64
	NewestSourceMs    uint64
	Height            int64
	Sources           uint32
	ReportingPowerBps uint32
	DispersionBps     uint32
	RoundSeq          uint64
	Fresh             bool
}

func (p PrecompileExecutor) round(ctx sdk.Context, value *big.Int) (RoundView, error) {
	id, err := marketID(value)
	if err != nil {
		return RoundView{}, err
	}
	price, err := p.keeper.GetPrice(ctx, id)
	if err != nil {
		return RoundView{}, err
	}
	ext, _ := p.keeper.GetAggregateExt(ctx, id)
	return RoundView{
		IndexPrice: price.Index.BigInt(), MarkPrice: price.Mark.BigInt(),
		TimestampMs: price.TimestampMs, NewestSourceMs: ext.NewestSourceMs,
		Height: price.Height, Sources: price.Sources, ReportingPowerBps: ext.ReportingPowerBps,
		DispersionBps: ext.DispersionBps, RoundSeq: ext.RoundSeq, Fresh: price.Fresh,
	}, nil
}

func (p PrecompileExecutor) getRound(ctx sdk.Context, method *abi.Method, args []interface{}) ([]byte, error) {
	round, err := p.round(ctx, args[0].(*big.Int))
	if err != nil {
		return nil, err
	}
	return method.Outputs.Pack(round)
}

func (p PrecompileExecutor) getRounds(ctx sdk.Context, method *abi.Method, args []interface{}) ([]byte, error) {
	ids := args[0].([]*big.Int)
	if len(ids) > 64 {
		return nil, errors.New(LXP_PRICEFEED_BATCH_TOO_LARGE + ": getRounds takes at most 64 market ids")
	}
	rounds := make([]RoundView, len(ids))
	for i, id := range ids {
		round, err := p.round(ctx, id)
		if err != nil {
			return nil, err
		}
		rounds[i] = round
	}
	return method.Outputs.Pack(rounds)
}

package evmrpc

import (
	"context"
	"time"

	pricefeedkeeper "github.com/Sidiora-Labs/Paxeer-X-Network/modules/pricefeed/keeper"
	pricefeedtypes "github.com/Sidiora-Labs/Paxeer-X-Network/modules/pricefeed/types"
	sdk "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/types"
)

type pxOracleAPI struct{ account *pxAccountAPI }

type pxOracleRound struct {
	MarketID          uint64 `json:"marketId"`
	IndexPrice        string `json:"indexPrice"`
	MarkPrice         string `json:"markPrice"`
	TimestampMs       uint64 `json:"timestampMs"`
	NewestSourceMs    uint64 `json:"newestSourceMs"`
	Height            int64  `json:"height"`
	Sources           uint32 `json:"sources"`
	ReportingPowerBps uint32 `json:"reportingPowerBps"`
	DispersionBps     uint32 `json:"dispersionBps"`
	RoundSeq          uint64 `json:"roundSeq"`
	Fresh             bool   `json:"fresh"`
	AgeMs             uint64 `json:"ageMs"`
}

func (a *pxOracleAPI) GetOracleRound(ctx context.Context, marketID uint64) (result *pxOracleRound, returnErr error) {
	start := time.Now()
	defer func() {
		recordMetricsWithError(ctx, "px_getOracleRound", a.account.state.connectionType, start, returnErr, recover())
	}()
	rounds, err := a.rounds(ctx, []uint64{marketID})
	if err != nil {
		return nil, err
	}
	return &rounds[0], nil
}

func (a *pxOracleAPI) GetOracleRounds(ctx context.Context, marketIDs []uint64) (result []pxOracleRound, returnErr error) {
	start := time.Now()
	defer func() {
		recordMetricsWithError(ctx, "px_getOracleRounds", a.account.state.connectionType, start, returnErr, recover())
	}()
	if marketIDs == nil || len(marketIDs) > 64 {
		return nil, pxInvalidParams()
	}
	return a.rounds(ctx, marketIDs)
}

func (a *pxOracleAPI) rounds(ctx context.Context, marketIDs []uint64) ([]pxOracleRound, error) {
	height, err := a.account.height(ctx)
	if err != nil {
		return nil, err
	}
	block, err := blockByNumberWithRetry(ctx, a.account.state.tmClient, &height, 1)
	if err != nil || block == nil || block.Block == nil || block.Block.Height != height {
		return nil, pxUnavailable("oracle_head_unavailable")
	}
	// Context providers may omit the header time. Use the same committed head
	// for freshness, age and every market in a batch, never the process clock.
	sdkCtx := a.account.state.ctxProvider(height).WithBlockHeight(height).WithBlockTime(block.Block.Time)
	var key sdk.StoreKey
	for _, candidate := range sdkCtx.MultiStore().StoreKeys() {
		if candidate.Name() == pricefeedtypes.StoreKey {
			key = candidate
			break
		}
	}
	if key == nil {
		return nil, pxUnavailable("pricefeed_unavailable")
	}
	keeper := pricefeedkeeper.NewKeeper(key, nil, nil, nil)
	result := make([]pxOracleRound, 0, len(marketIDs))
	for _, id := range marketIDs {
		price, err := keeper.GetPrice(sdkCtx, id)
		if err != nil {
			return nil, pxInvalidParams()
		}
		round := pxOracleRound{MarketID: id, IndexPrice: price.Index.String(), MarkPrice: price.Mark.String(),
			TimestampMs: price.TimestampMs, Height: price.Height, Sources: price.Sources, Fresh: price.Fresh}
		if now := sdkCtx.BlockTime().UnixMilli(); now >= 0 && uint64(now) > price.TimestampMs {
			round.AgeMs = uint64(now) - price.TimestampMs
		}
		if keeper.IsV2Live(sdkCtx) {
			if ext, found := keeper.GetAggregateExt(sdkCtx, id); found {
				round.NewestSourceMs, round.ReportingPowerBps = ext.NewestSourceMs, ext.ReportingPowerBps
				round.DispersionBps, round.RoundSeq = ext.DispersionBps, ext.RoundSeq
			}
		}
		result = append(result, round)
	}
	return result, nil
}

package chainflowdatagateway

import (
	"context"

	"github.com/Sidiora-Labs/paxeer-monorepo/sdk/chainflow/go/option"
)

// These aliases preserve the original Go names while matching the other clients.
type PriceFeedRetrieveRecentSpotTradesParams = PriceFeedGetRecentSpotTradesParams

// RetrieveRecentSpotTrades is an alias for GetRecentSpotTrades.
func (r *PriceFeedService) RetrieveRecentSpotTrades(ctx context.Context, market Market, symbol string, query PriceFeedRetrieveRecentSpotTradesParams, opts ...option.RequestOption) (res *SpotTrades, err error) {
	return r.GetRecentSpotTrades(ctx, market, symbol, query, opts...)
}

type PriceFeedRetrieveRecentPerpetualTradesParams = PriceFeedGetRecentPerpetualTradesParams

// RetrieveRecentPerpetualTrades is an alias for GetRecentPerpetualTrades.
func (r *PriceFeedService) RetrieveRecentPerpetualTrades(ctx context.Context, market Market, symbol string, query PriceFeedRetrieveRecentPerpetualTradesParams, opts ...option.RequestOption) (res *PerpTrades, err error) {
	return r.GetRecentPerpetualTrades(ctx, market, symbol, query, opts...)
}

type MarketRetrieveResponse = MarketGetResponse

// Retrieve is an alias for Get.
func (r *MarketService) Retrieve(ctx context.Context, symbol Symbol, opts ...option.RequestOption) (res *MarketRetrieveResponse, err error) {
	return r.Get(ctx, symbol, opts...)
}

type MarketRetrieveTickerResponse = MarketGetTickerResponse

// RetrieveTicker is an alias for GetTicker.
func (r *MarketService) RetrieveTicker(ctx context.Context, symbol string, opts ...option.RequestOption) (res *MarketRetrieveTickerResponse, err error) {
	return r.GetTicker(ctx, symbol, opts...)
}

type CoinGeckoRetrieveParams = CoinGeckoGetParams

// Retrieve is an alias for Get.
func (r *CoinGeckoService) Retrieve(ctx context.Context, id CoinID, query CoinGeckoRetrieveParams, opts ...option.RequestOption) (res *CoinDetail, err error) {
	return r.Get(ctx, id, query, opts...)
}

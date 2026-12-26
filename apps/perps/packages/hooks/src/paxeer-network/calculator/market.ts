import { WSMessage } from "@paxeer-network/types";
import {
  priceWindowChange,
  changeFraction,
} from "@paxeer-network/paxeer-backend/core/perps/priceWindow";
import { CalculatorScope } from "../../types";
import { useMarketStore } from "../useMarket/market.store";
import { BaseCalculator } from "./baseCalculator";

class MarketCalculator extends BaseCalculator<any> {
  name: string = "marketCalculator";

  calc(scope: CalculatorScope, data: any) {
    const markets = useMarketStore.getState().marketMap;
    if (markets === null) return;

    if (Array.isArray(data)) {
      return data.map((ticker: WSMessage.Ticker) => {
        const market = markets[ticker.symbol];
        const markPrice =
          (ticker as WSMessage.Ticker & { mark_price?: number }).mark_price ??
          market?.mark_price;
        const change = priceWindowChange(markPrice, ticker.open);
        const data = {
          ...market,
          mark_price: markPrice,
          last_price: ticker.close,
          "24h_close": markPrice,
          "24h_high": ticker.high,
          "24h_low": ticker.low,
          "24h_open": ticker.open,
          /**
           * @deprecated
           */
          "24h_volumn": ticker.volume,
          "24h_volume": ticker.volume,
          "24h_amount": ticker.amount,
          change: changeFraction(change),
        };

        return data;
      });
    }

    return null;
  }

  update(data: any, scope: CalculatorScope) {
    if (!data) return;
    useMarketStore.getState().actions.updateMarket(data);
  }
}

export { MarketCalculator };

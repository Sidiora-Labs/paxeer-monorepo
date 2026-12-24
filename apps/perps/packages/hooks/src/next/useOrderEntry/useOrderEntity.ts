import { useCallback, useState } from "react";
import { OrderSide, OrderType, SDKError } from "@paxeer-network/types";
import { isPositionalTPSL } from "@paxeer-network/utils";
import { useMarkPriceBySymbol } from "../../paxeer-network/useMarkPrice/useMarkPriceStore";
import { useSymbolsInfo } from "../../paxeer-network/useSymbolsInfo";
import { OrderValidationResult } from "../../services/orderCreator/interface";
import { validateTPSLChild } from "../../services/orderCreator/validateTPSLChild";
import { useMemoizedFn } from "../../shared/useMemoizedFn";
import { getOrderCreator } from "./helper";

export const useOrderEntity = (
  order: {
    symbol: string;
    order_type: OrderType;
    side: OrderSide;
    reduce_only?: boolean;
    [key: string]: any;
  },
  options?: {
    maxQty?: number;
  },
) => {
  const { symbol } = order;
  const { maxQty } = options || {};

  if (!symbol) {
    throw new SDKError("Symbol is required");
  }

  const [errors, setErrors] = useState<OrderValidationResult>({});

  const markPrice = useMarkPriceBySymbol(symbol);
  const symbolsInfo = useSymbolsInfo();

  const prepareData = useCallback(() => {
    return {
      markPrice,
      maxQty: maxQty || 0,
      symbol: symbolsInfo[symbol](),
    };
  }, [maxQty, markPrice, symbolsInfo, symbol]);

  const validate = useMemoizedFn(async () => {
    if (isPositionalTPSL(order)) {
      const errors = validateTPSLChild(
        { ...order, type: order.tpsl_execution_type ?? order.order_type },
        { trigger_price: order.trigger_price, price: order.order_price },
        prepareData(),
      );
      setErrors(errors);
      if (Object.keys(errors).length) throw errors;
      return order as any;
    }

    const creator = getOrderCreator(order);
    if (!creator) throw new SDKError("Unsupported order type");
    const config = prepareData();
    const validationErrors = await creator.validate(order, config);
    if (Object.keys(validationErrors).length > 0) {
      setErrors(validationErrors);
      throw validationErrors;
    }
    setErrors({});
    return creator.create(order, config);
  });

  const clearErrors = useCallback(() => {
    setErrors({});
  }, []);

  return {
    errors,
    markPrice,
    symbolsInfo,
    validate,
    clearErrors,
  };
};

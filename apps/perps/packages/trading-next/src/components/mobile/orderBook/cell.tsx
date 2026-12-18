import { FC, useContext, useMemo } from "react";
import { useLocalStorage } from "@paxeer-network/hooks";
import { Box, cn, Flex, Text } from "@paxeer-network/ui";
import { getPrecisionByNumber } from "@paxeer-network/utils";
import { CellBar, CellBarDirection } from "../../base/orderBook/cellBar";
import {
  ORDERBOOK_MOBILE_COIN_TYPE_KEY,
  OrderBookContext,
} from "../../base/orderBook/orderContext";
import { OrderBookCellType, QtyMode } from "../../base/orderBook/types";

export interface OrderBookCellProps {
  background: string;
  price: number;
  quantity: number;
  accumulatedAmount: number;
  // size: number;
  count: number;
  accumulated: number;
  type: OrderBookCellType;
  mode: QtyMode;
}

export const OrderBookCell: FC<OrderBookCellProps> = (props) => {
  const { accumulated, count, quantity, price, type, accumulatedAmount } =
    props;

  const width = (accumulated / count) * 100;

  const { onItemClick, depth, symbolInfo } = useContext(OrderBookContext);

  const { base_dp, quote_dp, base, quote } = symbolInfo;

  const [coinUnit, setCoinUnit] = useLocalStorage<"qty" | "base" | "quote">(
    ORDERBOOK_MOBILE_COIN_TYPE_KEY,
    "qty",
  );

  const totalAmount = Number.isNaN(accumulated)
    ? "-"
    : accumulatedAmount?.toString();

  const dp = useMemo(() => {
    return getPrecisionByNumber(depth || `${quote_dp}`);
  }, [depth, quote_dp]);

  const renderCell = () => {
    switch (coinUnit) {
      case "base":
        return (
          <Text.numeral className="oui-text-base-contrast-80" padding={false} dp={base_dp}>
            {accumulated}
          </Text.numeral>
        );
      case "quote":
        return (
          <Text.numeral className="oui-text-base-contrast-80" dp={0}>
            {totalAmount}
          </Text.numeral>
        );
      default:
        return (
          <Text.numeral className="oui-text-base-contrast-80" padding={false} dp={base_dp}>
            {Number.isNaN(quantity) ? "-" : quantity}
          </Text.numeral>
        );
    }
  };

  return (
    <Box
      className={cn(
        "oui-relative oui-h-row-book oui-w-full oui-cursor-pointer oui-overflow-hidden oui-text-2xs oui-font-normal oui-tabular-nums",
      )}
      onClick={() => {
        if (Number.isNaN(price) || Number.isNaN(quantity)) {
          return;
        }
        onItemClick?.([price, quantity]);
      }}
    >
      {/* Bids read amount then price towards the centre; asks price then
          amount away from it. */}
      <Flex
        itemAlign="center"
        justify={"between"}
        className={cn(
          "oui-relative oui-z-10 oui-h-full oui-gap-2",
          type === OrderBookCellType.BID
            ? "oui-flex-row-reverse oui-pe-1"
            : "oui-ps-1",
        )}
      >
        <Text.numeral
          color={type === OrderBookCellType.BID ? "buy" : "sell"}
          dp={dp}
        >
          {price}
        </Text.numeral>
        {renderCell()}
      </Flex>
      {Number.isNaN(width) ? null : (
        <CellBar
          width={width}
          direction={
            type === OrderBookCellType.ASK
              ? CellBarDirection.LEFT_TO_RIGHT
              : CellBarDirection.RIGHT_TO_LEFT
          }
          className={cn(
            type === OrderBookCellType.ASK
              ? "oui-bg-trade-loss/[0.12]"
              : "oui-bg-trade-profit/[0.12]",
          )}
        />
      )}
    </Box>
  );
};

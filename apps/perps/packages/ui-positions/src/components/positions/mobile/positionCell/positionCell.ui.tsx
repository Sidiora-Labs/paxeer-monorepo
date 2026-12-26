import { PauseWarning } from "@paxeer-network/ui/marketPause";
import { FC } from "react";
import { OrderType } from "@paxeer-network/types";
import { cn, Divider, Flex, Grid } from "@paxeer-network/ui";
import { ClosePositionWidget } from "../../closePosition";
import { ReversePositionButton } from "../../desktop/reversePotisionButton";
import { TpSLBtnWidget } from "../tpSLBtn";
import {
  UnrealPnL,
  SymbolToken,
  Qty,
  Margin,
  Notional,
  AvgOpen,
  MarkPrice,
  LiqPrice,
  TPSLPrice,
  FundingFee,
} from "./items";
import { PositionCellState } from "./positionCell.script";

export const PositionCell: FC<
  PositionCellState & {
    className?: string;
  }
> = (props) => {
  const { className, ...rest } = props;

  const header = (
    <Flex justify={"between"} itemAlign={"start"} width={"100%"}>
      <SymbolToken {...props} />
      <UnrealPnL {...props} />
    </Flex>
  );

  const body = (
    <Grid cols={3} rows={2} gapX={2} width={"100%"}>
      <Qty {...props} />
      <Margin {...props} />
      <Notional {...props} />
      <AvgOpen {...props} />
      <MarkPrice {...props} />
      <LiqPrice {...props} />
    </Grid>
  );

  const buttons = (
    <Grid
      width={props.positionReverse ? undefined : "100%"}
      gap={2}
      cols={2}
      rows={1}
      className={props.positionReverse ? "oui-min-w-0 oui-flex-1" : undefined}
    >
      <ClosePositionWidget type={OrderType.LIMIT} />
      <ClosePositionWidget type={OrderType.MARKET} />
    </Grid>
  );

  return (
    <Flex
      direction={"column"}
      width={"100%"}
      gap={2}
      px={4}
      py={3}
      r="base"
      itemAlign={"start"}
      className={cn(className, "oui-min-h-row-dense oui-bg-base-9")}
    >
      {header}
      <PauseWarning symbol={props.item.symbol} position />
      <Divider intensity={6} className="oui-w-full" />
      {body}
      <TPSLPrice {...rest} />
      <FundingFee {...rest} />
      <Flex justify={"between"} itemAlign={"center"} width={"100%"} gap={2}>
        {buttons}
        {props.positionReverse && (
          <ReversePositionButton position={props.item} />
        )}
      </Flex>
    </Flex>
  );
};

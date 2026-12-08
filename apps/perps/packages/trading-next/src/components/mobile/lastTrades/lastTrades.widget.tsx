import React from "react";
import { LastTradesWidget } from "../../base/lastTrades";

export const MWebLastTrades: React.FC<{ symbol: string }> = (props) => {
  return (
    <LastTradesWidget
      symbol={props.symbol}
      classNames={{
        root: "oui-px-4",
        list: "oui-min-h-36 oui-max-h-52 oui-w-full",
        listHeader: "oui-text-xs oui-text-base-contrast-36",
        listItem: {
          left: "oui-text-xs",
          mid: "oui-text-xs",
          right: "oui-text-xs",
        },
      }}
    />
  );
};

import React from "react";
import { cn, Flex, Tooltip, Text } from "@paxeer-network/ui";

interface DataItemProps {
  label: string;
  value: React.ReactNode;
  hint?: React.ReactNode;
}

export const DataItem: React.FC<DataItemProps> = (props) => {
  const { label, value, hint } = props;
  return (
    <Flex direction="column" itemAlign="start" gapY={1}>
      <Tooltip
        open={hint ? undefined : false}
        content={hint}
        className="oui-max-w-xs oui-bg-base-6"
        arrow={{ className: "oui-fill-base-6" }}
        delayDuration={300}
      >
        <Text
          className={cn(
            "oui-data-label oui-micro",
            "oui-whitespace-nowrap oui-break-normal",
            hint &&
              "oui-cursor-pointer oui-border-b oui-border-dashed oui-border-line-12",
          )}
        >
          {label}
        </Text>
      </Tooltip>
      <Text
        size="sm"
        weight="semibold"
        intensity={98}
        className={cn(
          "oui-data-value oui-num",
          "oui-whitespace-nowrap oui-break-normal",
        )}
      >
        {value}
      </Text>
    </Flex>
  );
};

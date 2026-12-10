import { FC, SVGProps, useRef } from "react";
import React from "react";
import { useTranslation } from "@paxeer-network/i18n";
import { Box, Button, Divider, Flex, Text, Tooltip } from "@paxeer-network/ui";
import { OrderListInstance, OrdersWidget } from "@paxeer-network/ui-orders";
import { SharePnLConfig } from "@paxeer-network/ui-share";

export const OrdersPage: React.FC<{ sharePnLConfig?: SharePnLConfig }> = (
  props,
) => {
  const { sharePnLConfig } = props;
  const { t } = useTranslation();

  const ordersRef = useRef<OrderListInstance>(null);

  const onDownload = () => {
    ordersRef.current?.download?.();
  };

  return (
    <Flex
      // p={6}
      direction={"column"}
      itemAlign={"start"}
      gap={4}
      width="100%"
      height="100%"
    >
      <Flex width="100%" justify="between" itemAlign="center">
        <Text size="lg">{t("common.orders")}</Text>
        <Tooltip content={t("orders.download.tooltip")}>
          <Button
            color="gray"
            size="sm"
            className="oui-rounded-full oui-bg-base-6 oui-text-base-contrast hover:oui-bg-base-5"
            onClick={onDownload}
          >
            {t("common.download")}
            <TooltipIcon className="oui-ms-1 oui-size-4 oui-text-base-contrast-36" />
          </Button>
        </Tooltip>
      </Flex>
      <Divider
        className={[
          "oui-w-full",
          // Below 1024 the 44 nav bar carries the page name: the header row
          // before the divider hides its title and keeps Download at the
          // right, 16 from the edge.
          "max-xl:[:has(+&)]:oui-justify-end max-xl:[:has(+&)]:oui-px-4",
          "max-xl:[:has(+&)>:first-child]:oui-hidden",
        ].join(" ")}
      />
      {/* 32 (header row) + 1 (divider) + 32 (two gaps of 16) */}
      <Box
        width="100%"
        className={[
          "oui-h-[calc(100%_-_65px)] oui-overflow-hidden",
          // One card around the table: 8 radius, panel fill, 1px hairline,
          // 24 padding (16 below 1024).
          "oui-rounded oui-border oui-border-line oui-bg-base-9",
          "oui-px-gutter oui-pb-gutter max-xl:oui-px-gutter-dense max-xl:oui-pb-gutter-dense",
          // Rows 48 on desktop; below 1024 the same rows become 60 tall list rows.
          "max-xl:[&_.oui-table-tbody-tr]:oui-h-row-dense",
          "max-xl:[:root:not([dir=rtl])_&_tr>.oui-sticky:first-child]:!oui-w-[160px] max-xl:[:root:not([dir=rtl])_&_tr>.oui-sticky:first-child]:oui-pe-2",
          "max-xl:[:root:not([dir=rtl])_&_tr>.oui-sticky:last-child]:oui-relative max-xl:[:root:not([dir=rtl])_&_tr>.oui-sticky:last-child]:oui-z-0 max-xl:[:root:not([dir=rtl])_&_tr>.oui-sticky:last-child]:before:oui-hidden max-xl:[:root:not([dir=rtl])_&_tr>.oui-sticky:last-child>.oui-flex]:oui-justify-end",
        ].join(" ")}
      >
        <OrdersWidget ref={ordersRef} sharePnLConfig={sharePnLConfig} />
      </Box>
    </Flex>
  );
};

const TooltipIcon = React.forwardRef<SVGSVGElement, SVGProps<SVGSVGElement>>(
  (props, ref) => {
    return (
      <svg
        width="12"
        height="12"
        viewBox="0 0 12 12"
        fill="currentColor"
        xmlns="http://www.w3.org/2000/svg"
        ref={ref}
        {...props}
      >
        <path d="M5.999 1.007a5 5 0 1 0 0 10 5 5 0 0 0 0-10m0 2.5a.5.5 0 1 1 0 1 .5.5 0 0 1 0-1m0 1.5a.5.5 0 0 1 .5.5v2.5a.5.5 0 0 1-1 0v-2.5a.5.5 0 0 1 .5-.5" />
      </svg>
    );
  },
);

import React from "react";
import { useTranslation } from "@paxeer-network/i18n";
import { OrderStatus } from "@paxeer-network/types";
import { TabPanel, Tabs } from "@paxeer-network/ui";
import type { DesktopOrderListWidgetProps } from "./orderList/orderList.widget";
import { OrdersBuilderState } from "./orders.script";
import { TabType } from "./orders.widget";

import { DesktopOrderListWidget } from "./orderList";

export const Orders: React.FC<OrdersBuilderState> = (props) => {
  const { t } = useTranslation();
  const { pnlNotionalDecimalPrecision, orderListRef } = props;
  const commonProps: Partial<DesktopOrderListWidgetProps> = {
    pnlNotionalDecimalPrecision: pnlNotionalDecimalPrecision,
  };
  return (
    <Tabs
      defaultValue={props.current || TabType.all}
      variant="text"
      className={[
        // Underline strip (44 + 1px hairline) on top, the active panel fills the rest.
        "oui-flex oui-h-full oui-flex-col",
        // Filter bar: 48 tall at 1024 and up (8 + 32 chip + 8), 44 on
        // phones (4 + 36 chip + 4); chips 8 apart.
        "[&_.oui-data-filter-bar]:oui-gap-x-2 [&_.oui-data-filter-bar]:oui-py-1 xl:[&_.oui-data-filter-bar]:oui-py-2",
        // Below 1024 the chip row keeps one line and scrolls sideways like the
        // tab strip; each chip keeps its own size and min width.
        [
          "max-xl:[&_.oui-data-filter-bar]:oui-flex-nowrap",
          "max-xl:[&_.oui-data-filter-bar]:oui-overflow-x-auto",
          "max-xl:[&_.oui-data-filter-bar]:[scrollbar-width:none]",
          "max-xl:[&_.oui-data-filter-bar>*]:oui-shrink-0",
        ],
        // Filters as dropdown chips: pill 36 on phones and 32 from 1024px,
        // control fill without a border, 14/600 label.
        [
          "[&_.oui-data-filter-bar_[role=combobox]]:oui-h-9",
          "xl:[&_.oui-data-filter-bar_[role=combobox]]:oui-h-control-sm",
          "[&_.oui-data-filter-bar_[role=combobox]]:oui-rounded-full",
          "[&_.oui-data-filter-bar_[role=combobox]]:oui-border-0",
          "[&_.oui-data-filter-bar_[role=combobox]]:oui-bg-base-6",
          "[&_.oui-data-filter-bar_[role=combobox]]:oui-px-3",
          "[&_.oui-data-filter-bar_[role=combobox]]:oui-text-sm",
          "[&_.oui-data-filter-bar_[role=combobox]]:oui-font-semibold",
          "[&_.oui-data-filter-bar_[role=combobox]]:oui-text-base-contrast",
        ],
        [
          "[&_.oui-data-filter-bar_.oui-datepicker-trigger]:oui-h-9",
          "xl:[&_.oui-data-filter-bar_.oui-datepicker-trigger]:oui-h-control-sm",
          "[&_.oui-data-filter-bar_.oui-datepicker-trigger]:oui-rounded-full",
          "[&_.oui-data-filter-bar_.oui-datepicker-trigger]:oui-border-0",
          "[&_.oui-data-filter-bar_.oui-datepicker-trigger]:oui-bg-base-6",
          "[&_.oui-data-filter-bar_.oui-datepicker-trigger]:oui-px-3",
          "[&_.oui-data-filter-bar_.oui-datepicker-trigger]:oui-text-sm",
          "[&_.oui-data-filter-bar_.oui-datepicker-trigger]:oui-font-semibold",
          "[&_.oui-data-filter-bar_.oui-datepicker-trigger]:oui-text-base-contrast",
        ],
        // Share button in the PnL cell: icon button 32, circle, faint fill on hover.
        [
          "[&_button[type=button]:not([class]):has(>svg)]:oui-inline-flex",
          "[&_button[type=button]:not([class]):has(>svg)]:oui-size-8",
          "[&_button[type=button]:not([class]):has(>svg)]:oui-shrink-0",
          "[&_button[type=button]:not([class]):has(>svg)]:oui-items-center",
          "[&_button[type=button]:not([class]):has(>svg)]:oui-justify-center",
          "[&_button[type=button]:not([class]):has(>svg)]:oui-rounded-full",
          "[&_button[type=button]:not([class]):has(>svg)]:oui-transition-colors",
          "[&_button[type=button]:not([class]):has(>svg):hover]:oui-bg-base-contrast-6",
          "[&_button[type=button]:not([class]):has(>svg):focus-visible]:oui-outline-none",
          "[&_button[type=button]:not([class]):has(>svg):focus-visible]:oui-ring-2",
          "[&_button[type=button]:not([class]):has(>svg):focus-visible]:oui-ring-primary",
        ],
      ]
        .flat()
        .join(" ")}
      classNames={{
        tabsContent: "oui-min-h-0 oui-flex-1",
      }}
    >
      <TabPanel value={TabType.all} title={t("common.all")}>
        <React.Suspense fallback={null}>
          <DesktopOrderListWidget
            ref={orderListRef}
            type={TabType.all}
            pnlNotionalDecimalPrecision={pnlNotionalDecimalPrecision}
            sharePnLConfig={props.sharePnLConfig}
            {...commonProps}
          />
        </React.Suspense>
      </TabPanel>
      <TabPanel value={TabType.pending} title={t("orders.status.pending")}>
        <React.Suspense fallback={null}>
          <DesktopOrderListWidget
            ref={orderListRef}
            type={TabType.pending}
            ordersStatus={OrderStatus.INCOMPLETE}
            {...commonProps}
          />
        </React.Suspense>
      </TabPanel>
      <TabPanel value={TabType.tp_sl} title={t("common.tpsl")}>
        <React.Suspense fallback={null}>
          <DesktopOrderListWidget
            ref={orderListRef}
            type={TabType.tp_sl}
            ordersStatus={OrderStatus.INCOMPLETE}
            {...commonProps}
          />
        </React.Suspense>
      </TabPanel>
      <TabPanel value={TabType.filled} title={t("orders.status.filled")}>
        <React.Suspense fallback={null}>
          <DesktopOrderListWidget
            ref={orderListRef}
            type={TabType.filled}
            ordersStatus={OrderStatus.FILLED}
            pnlNotionalDecimalPrecision={pnlNotionalDecimalPrecision}
            sharePnLConfig={props.sharePnLConfig}
            {...commonProps}
          />
        </React.Suspense>
      </TabPanel>
      <TabPanel value={TabType.cancelled} title={t("orders.status.canceled")}>
        <React.Suspense fallback={null}>
          <DesktopOrderListWidget
            ref={orderListRef}
            type={TabType.cancelled}
            ordersStatus={OrderStatus.CANCELLED}
            {...commonProps}
          />
        </React.Suspense>
      </TabPanel>
      <TabPanel value={TabType.rejected} title={t("orders.status.rejected")}>
        <React.Suspense fallback={null}>
          <DesktopOrderListWidget
            ref={orderListRef}
            type={TabType.rejected}
            ordersStatus={OrderStatus.REJECTED}
            {...commonProps}
          />
        </React.Suspense>
      </TabPanel>
      {/* <TabPanel value={TabType.orderHistory} title={t("orders.orderHistory")}>
        <React.Suspense fallback={null}>
          <DesktopOrderListWidget
            type={TabType.orderHistory}
            {...commonProps}
          />
        </React.Suspense>
      </TabPanel> */}
    </Tabs>
  );
};
// ----------------- Orders ui component end -----------------

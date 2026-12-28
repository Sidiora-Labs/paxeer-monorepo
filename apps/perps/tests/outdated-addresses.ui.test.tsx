// @vitest-environment jsdom
import React from "react";
import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import english from "../packages/i18n/locales/en.json";
import { DepositForm } from "../packages/ui-transfer/src/components/depositForm/depositForm.ui";
import { LiqPrice } from "../packages/ui-positions/src/components/positions/mobile/positionCell/items";
import { AssetInfo } from "../packages/ui-order-entry/src/components/assetInfo";

afterEach(cleanup);
vi.mock("@paxeer-network/i18n", () => ({
  useTranslation: () => ({
    t: (key: keyof typeof english) => english[key] ?? key,
  }),
}));
vi.mock("@paxeer-network/hooks", () => ({ useGetEstLiqPrice: () => 95 }));
vi.mock("@paxeer-network/ui", () => {
  const Wrap = ({ children }: React.PropsWithChildren) => <div>{children}</div>;
  return {
    Box: Wrap,
    Flex: Wrap,
    Tabs: Wrap,
    TabPanel: Wrap,
    Text: Object.assign(Wrap, { numeral: Wrap }),
    textVariants: () => "",
    cn: () => "",
    useScreen: () => ({ isMobile: true }),
    CaretDownIcon: () => null,
    TokenIcon: () => null,
    Statistic: ({ label, children }: any) => (
      <div>
        {label}
        {children}
      </div>
    ),
    Tips: ({ trigger, content }: any) => (
      <div>
        {trigger}
        {content}
      </div>
    ),
  };
});
vi.mock("../packages/ui-order-entry/src/components/fee", () => ({}));
vi.mock(
  "../packages/ui-order-entry/src/components/slippage/slippage.ui",
  () => ({}),
);
vi.mock("../packages/ui-leverage/src/index", () => ({}));
vi.mock("../packages/ui-share/src/index", () => ({}));
vi.mock("../packages/ui-tpsl/src/index", () => ({}));
vi.mock("../packages/ui-transfer/src/components/quantityInput", () => ({
  QuantityInput: ({ tokenValueFormatter }: any) =>
    tokenValueFormatter?.("BTC") ?? null,
}));

vi.mock(
  "../packages/ui-positions/src/components/fundingFeeHistory/fundingFeeButton",
  () => ({ FundingFeeButton: () => null }),
);
vi.mock(
  "../packages/ui-positions/src/components/fundingFeeHistory/negateFee",
  () => ({ negateFee: () => null }),
);
vi.mock("../packages/ui-positions/src/components/rwaStatus/rwaStatus", () => ({
  RwaStatusTag: () => null,
}));
vi.mock(
  "../packages/ui-positions/src/components/positions/adjustMargin/adjustMarginButton",
  () => ({ AdjustMarginButton: () => null }),
);
vi.mock(
  "../packages/ui-positions/src/components/positions/desktop/components",
  () => ({ LeverageBadge: () => null }),
);
vi.mock(
  "../packages/ui-positions/src/components/positions/desktop/positionSymbolCell",
  () => ({ PositionSymbolCell: () => null }),
);
vi.mock(
  "../packages/ui-positions/src/components/positions/desktop/shareButton",
  () => ({ ShareButtonWidget: () => null }),
);
vi.mock(
  "../packages/ui-positions/src/components/positions/desktop/symbolBadge",
  () => ({ SymbolBadge: () => null }),
);
vi.mock(
  "../packages/ui-positions/src/components/positions/desktop/unrealPnLHover",
  () => ({ UnrealizedPnLPopoverCard: () => null }),
);
vi.mock(
  "../packages/ui-positions/src/components/positions/mobile/positionCell/positionTags",
  () => ({ PositionTags: () => null }),
);
vi.mock("../packages/ui-transfer/src/components/LTV", () => ({
  LtvWidget: () => null,
}));
vi.mock("../packages/ui-transfer/src/components/actionButton", () => ({
  ActionButton: () => null,
}));
vi.mock("../packages/ui-transfer/src/components/availableQuantity", () => ({
  AvailableQuantity: () => null,
}));
vi.mock("../packages/ui-transfer/src/components/brokerWallet", () => ({
  BrokerWallet: () => null,
}));
vi.mock("../packages/ui-transfer/src/components/chainSelect", () => ({
  ChainSelect: () => null,
}));
vi.mock(
  "../packages/ui-transfer/src/components/collateralContribution",
  () => ({ CollateralContribution: () => null }),
);
vi.mock("../packages/ui-transfer/src/components/collateralRatio", () => ({
  CollateralRatioWidget: () => null,
}));
vi.mock("../packages/ui-transfer/src/components/exchangeDivider", () => ({
  ExchangeDivider: () => null,
}));
vi.mock("../packages/ui-transfer/src/components/exclusiveDeposit", () => ({
  ExclusiveDeposit: () => null,
}));
vi.mock("../packages/ui-transfer/src/components/fee", () => ({
  Fee: () => null,
}));
vi.mock("../packages/ui-transfer/src/components/minimumReceived", () => ({
  MinimumReceived: () => null,
}));
vi.mock("../packages/ui-transfer/src/components/slippage", () => ({
  Slippage: () => null,
}));
vi.mock("../packages/ui-transfer/src/components/web3Wallet", () => ({
  Web3Wallet: () => null,
}));
vi.mock("../packages/ui-transfer/src/components/yieldBearingReminder", () => ({
  YieldBearingReminder: () => null,
}));
vi.mock(
  "../packages/ui-transfer/src/components/depositForm/components/convertRate",
  () => ({ ConvertRate: () => null }),
);
vi.mock(
  "../packages/ui-transfer/src/components/depositForm/components/notice",
  () => ({ Notice: () => null }),
);

it("keeps the deposit cap explanation without a link", () => {
  const { container } = render(
    <DepositForm
      {...({
        activeSubTab: "web3",
        showSourceDepositCap: true,
        targetToken: { symbol: "BTC", user_max_qty: 12 },
      } as any)}
    />,
  );
  expect(container.textContent).toContain("Max deposit amount for BTC.");
  expect(container.querySelector("a")).toBeNull();
});

function checkLiquidationTip(container: HTMLElement) {
  const link = container.querySelector("a");
  expect(link?.getAttribute("href")).toBe(
    "https://docs.paxeer.app/perpetuals#maintenance-liquidation-and-insurance",
  );
  expect(link?.target).toBe("_blank");
  expect(link?.rel).toBe("noopener noreferrer");
}

it("links the position liquidation row to maintenance", () => {
  const { container } = render(
    <LiqPrice
      {...({
        item: { est_liq_price: 95, mark_price: 100 },
        quote_dp: 2,
      } as any)}
    />,
  );
  expect(container.textContent).toContain("95");
  checkLiquidationTip(container);
});

it("links the order estimate tip to maintenance", () => {
  const { container } = render(
    <AssetInfo
      {...({
        symbol: "PERP_BTC_USDC",
        quote: "USDC",
        canTrade: true,
        disableFeatures: ["feesInfo", "slippageSetting"],
      } as any)}
    />,
  );
  checkLiquidationTip(container);
});

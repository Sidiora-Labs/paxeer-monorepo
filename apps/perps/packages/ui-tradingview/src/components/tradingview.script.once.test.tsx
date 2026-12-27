import { render } from "@testing-library/react";
import { Widget } from "../tradingviewAdapter/widget";
import type { TradingviewWidgetPropsInterface } from "../type";
import { useTradingviewScript } from "./tradingview.script";

let mockMobile = false;
const mockRemove = jest.fn();
const mockSetSymbol = jest.fn();

jest.mock("../tradingviewAdapter/widget", () => ({
  Widget: jest.fn(() => ({ remove: mockRemove, setSymbol: mockSetSymbol })),
}));
jest.mock("./tradingview.script-loader", () => ({
  retainTradingViewScript: (_src: string, _div: HTMLElement, ready: () => void) =>
    ready(),
}));
jest.mock("../tradingviewAdapter/datafeed/datafeed", () => ({
  Datafeed: jest.fn(),
}));
jest.mock("../tradingviewAdapter/datafeed/websocket.service", () => ({
  WebsocketService: jest.fn(() => ({
    subscribeSymbol: jest.fn(),
    unsubscribeKline: jest.fn(),
  })),
}));
jest.mock("../tradingviewAdapter/hooks/useBroker", () => () => ({}));
jest.mock("../tradingviewAdapter/hooks/useCreateRenderer", () => () => [
  jest.fn(),
  jest.fn(),
]);
jest.mock("../tradingviewAdapter/broker/getBrokerAdapter", () => jest.fn());
jest.mock("../tradingviewAdapter/renderer/brokerHostHandler", () => jest.fn());
jest.mock("../hooks/useCssVariables", () => ({
  useCssVariables: () => ({}),
}));
jest.mock("@paxeer-network/paxeer-backend/core/errors/classify", () => ({}));
jest.mock("@paxeer-network/utils", () => ({}));
jest.mock("@paxeer-network/i18n", () => ({ useLocaleCode: () => "en" }));
jest.mock("@paxeer-network/types", () => ({
  OrderSide: { SELL: "SELL" },
  OrderType: { MARKET: "MARKET" },
}));
jest.mock("@paxeer-network/ui", () => ({
  useDocumentDirection: () => "ltr",
  useScreen: () => ({ isMobile: mockMobile }),
  usePaxeerNetworkTheme: () => ({}),
}));
jest.mock("@paxeer-network/hooks", () => ({
  useConfig: jest.fn(),
  useLocalStorage: () => [false, jest.fn()],
  useMarginModeBySymbol: () => ({}),
  useOrderEntry_deprecated: () => ({}),
  useSymbolsInfo: () => ({}),
  useTickerStream: jest.fn(),
  useWS: () => ({ on: jest.fn() }),
}));

function Chart(props: TradingviewWidgetPropsInterface) {
  const { chartRef } = useTradingviewScript(props);
  return <div ref={chartRef} />;
}

const initial = {
  scriptSRC: "/chart.js",
  symbol: "PERP_ETH_USDC",
  overrides: { "paneProperties.topMargin": 10, "paneProperties.bottomMargin": 5 },
  studiesOverrides: {
    "volume.volume.color.0": "#123456",
    "volume.volume.color.1": "#abcdef",
  } as TradingviewWidgetPropsInterface["studiesOverrides"],
  loadingScreen: { backgroundColor: "#111", foregroundColor: "#eee" },
};

describe.each([
  { mobile: false, chartKey: "paxeerNetwork_tradingview_wayel8" },
  { mobile: true, chartKey: "paxeerNetwork_tradingview_mobile_19qdcj5" },
])("TradingView mobile=$mobile", ({ mobile, chartKey }) => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockMobile = mobile;
  });

  it("keeps the first ETH chart for equal options and switches markets in place", () => {
    const { rerender, unmount, container } = render(<Chart {...initial} />);
    const reordered = {
      ...initial,
      overrides: { "paneProperties.bottomMargin": 5, "paneProperties.topMargin": 10 },
      studiesOverrides: {
        "volume.volume.color.1": "#abcdef",
        "volume.volume.color.0": "#123456",
      } as TradingviewWidgetPropsInterface["studiesOverrides"],
      loadingScreen: { foregroundColor: "#eee", backgroundColor: "#111" },
    };
    rerender(<Chart {...reordered} />);
    expect(Widget).toHaveBeenCalledTimes(1);
    expect(mockRemove).not.toHaveBeenCalled();
    const [first] = jest.mocked(Widget).mock.calls[0];
    expect(first.chartKey).toBe(chartKey);
    expect(first.options.container).toBe(container.firstChild);
    expect(first.options.symbol).toBe("paxeer-network:PERP_ETH_USDC");
    expect(first.options.interval).toBe("15");

    rerender(<Chart {...reordered} symbol="PERP_BTC_USDC" />);
    expect(mockSetSymbol).toHaveBeenCalledWith("PERP_BTC_USDC");
    expect(Widget).toHaveBeenCalledTimes(1);
    expect(mockRemove).not.toHaveBeenCalled();
    unmount();
    expect(mockRemove).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["overrides", { "paneProperties.topMargin": 20 }],
    ["studiesOverrides", { "volume.volume.color.0": "#fedcba" }],
    ["loadingScreen", { backgroundColor: "#222", foregroundColor: "#eee" }],
    ["theme", "light"],
    ["locale", "fr"],
  ] as const)("applies a changed %s", (field, value) => {
    const { rerender } = render(<Chart {...initial} />);
    rerender(<Chart {...initial} {...{ [field]: value }} />);
    expect(Widget).toHaveBeenCalledTimes(2);
    expect(mockRemove).toHaveBeenCalledTimes(1);
    const [next] = jest.mocked(Widget).mock.calls[1];
    expect(next.options).toMatchObject({ [field]: value });
    if (field === "loadingScreen") expect(next.chartKey).toBe(chartKey);
  });

  it("applies the new scale at a breakpoint change", () => {
    const { rerender } = render(<Chart {...initial} />);
    mockMobile = !mobile;
    rerender(<Chart {...initial} />);
    expect(Widget).toHaveBeenCalledTimes(2);
    expect(jest.mocked(Widget).mock.calls[1][0].options).toMatchObject({
      overrides: { "scalesProperties.fontSize": mockMobile ? 8 : 12 },
    });
  });
});

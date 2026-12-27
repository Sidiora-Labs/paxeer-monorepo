/** @jest-environment jsdom */
import { act, fireEvent, render } from "@testing-library/react";
import Workspace from "./PaxeerWorkspace";

const mockRouter = {
  asPath: "/trade",
  query: { symbol: "PERP_ETH_USDC" },
  push: jest.fn(async () => true),
  replace: jest.fn(),
};
let mockCatalog: { symbol: string; enabled: boolean }[] = [];
let mockPublish: () => void;
function mockProvider({ children }: React.PropsWithChildren) {
  return children;
}

jest.mock("next/router", () => ({ useRouter: () => mockRouter }));
jest.mock("@paxeer-network/paxeer-backend/runtime", () => ({
  getNativeSnapshot: () => ({ marketCatalog: mockCatalog }),
  subscribeNativeSnapshot: (publish: () => void) => {
    mockPublish = publish;
    return () => {};
  },
}));
jest.mock("@paxeer-network/paxeer-backend/nativeMetadata", () => ({
  nativeSymbols: () => [
    { symbol: "PERP_ETH_USDC" },
    { symbol: "PERP_SOL_USDC" },
  ],
  nativeChains: () => [],
}));
jest.mock("@paxeer-network/trading-next", () => ({
  TradingPage: ({
    onSymbolChange,
  }: {
    onSymbolChange: (row: { symbol: string }) => void;
  }) => (
    <>
      <button onClick={() => onSymbolChange({ symbol: "PERP_SOL_USDC" })}>
        SOL
      </button>
      <button onClick={() => onSymbolChange({ symbol: "PERP_ETH_USDC" })}>
        ETH
      </button>
    </>
  ),
}));
jest.mock("@paxeer-network/paxeer-backend/walletRuntime", () => ({
  WagmiProvider: mockProvider,
  QueryClientProvider: mockProvider,
  QueryClient: class {},
}));
jest.mock("@paxeer-network/paxeer-backend/core/wallet/embedded", () => ({
  PaxeerProvider: mockProvider,
  usePaxeer: () => ({}),
}));
jest.mock("@paxeer-network/paxeer-backend/core/wagmi", () => ({}));
jest.mock("@paxeer-network/react-app", () => ({
  PaxeerNetworkAppProvider: mockProvider,
}));
jest.mock("@paxeer-network/wallet-connector", () => ({
  WalletConnectorProvider: mockProvider,
  NativeWalletDialog: () => null,
}));
jest.mock("@paxeer-network/i18n", () => ({ LocaleProvider: mockProvider }));
jest.mock("@paxeer-network/ui-scaffold", () => ({ Scaffold: mockProvider }));
jest.mock("@paxeer-network/markets", () => ({}));
jest.mock("@paxeer-network/portfolio", () => ({}));
jest.mock("@paxeer-network/ui", () => ({
  PaxeerNetworkPluginProvider: mockProvider,
  cue: jest.fn(),
  TradingActiveIcon: mockProvider,
  TradingInactiveIcon: mockProvider,
  MarketsActiveIcon: mockProvider,
  MarketsInactiveIcon: mockProvider,
  PortfolioActiveIcon: mockProvider,
  PortfolioInactiveIcon: mockProvider,
}));
jest.mock("./layoutBindings", () => ({}));
jest.mock("../legal/CookieBanner", () => ({ CookieBanner: () => null }));

beforeEach(() => {
  jest.clearAllMocks();
  mockCatalog = [];
  mockRouter.asPath = "/trade";
  mockRouter.query.symbol = "PERP_ETH_USDC";
});

it.each(["/trade", "/trade/grid"])(
  "selects a market on %s without waiting for page data",
  (path) => {
    mockRouter.asPath = path;
    const view = render(<Workspace />);
    fireEvent.click(view.getByText("SOL"));
    expect(mockRouter.push).toHaveBeenCalledWith(
      path + "?symbol=PERP_SOL_USDC",
      undefined,
      { shallow: true },
    );
  },
);

it("keeps a late catalog from replacing the latest pending selection", async () => {
  mockRouter.query.symbol = "PERP_UNKNOWN_USDC";
  mockRouter.push
    .mockResolvedValueOnce(false)
    .mockReturnValueOnce(new Promise(() => {}));
  const view = render(<Workspace />);
  fireEvent.click(view.getByText("ETH"));
  fireEvent.click(view.getByText("SOL"));
  await act(async () => {});
  mockCatalog = [{ symbol: "SOL", enabled: true }];
  act(() => mockPublish());
  expect(mockRouter.push.mock.calls).toHaveLength(2);
  expect(mockRouter.push).toHaveBeenLastCalledWith(
    "/trade?symbol=PERP_SOL_USDC",
    undefined,
    { shallow: true },
  );
  expect(mockRouter.replace).not.toHaveBeenCalled();
});

it("still corrects an unknown market when the catalog arrives without a press", () => {
  mockRouter.query.symbol = "PERP_UNKNOWN_USDC";
  render(<Workspace />);
  mockCatalog = [{ symbol: "SOL", enabled: true }];
  act(() => mockPublish());
  expect(mockRouter.replace).toHaveBeenCalledWith(
    "/trade?symbol=PERP_ETH_USDC",
    undefined,
    { shallow: true },
  );
});

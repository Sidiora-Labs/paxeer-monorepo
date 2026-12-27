"use client";
import React, {
  memo,
  useState,
  useEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
} from "react";
import { useRouter } from "next/router";
import { WagmiProvider } from "@paxeer-network/paxeer-backend/walletRuntime";
import {
  QueryClient,
  QueryClientProvider,
} from "@paxeer-network/paxeer-backend/walletRuntime";
import { PaxeerNetworkAppProvider } from "@paxeer-network/react-app";
import {
  WalletConnectorProvider,
  NativeWalletDialog,
} from "@paxeer-network/wallet-connector";
import { LocaleProvider } from "@paxeer-network/i18n";
import { loadNativeLocale } from "./locales";
import { Scaffold } from "@paxeer-network/ui-scaffold";
import { TradingPage } from "@paxeer-network/trading-next";
import { registerLayoutSplitPlugin } from "@paxeer-network/layout-split/plugin";
import { registerLayoutGridPlugin } from "@paxeer-network/layout-grid/plugin";
import { MarketsHomePage } from "@paxeer-network/markets";
import {
  PortfolioLayoutWidget,
  OverviewModule,
  PositionsModule,
  OrdersModule,
  AssetsModule,
  SettingModule,
  FeeTierModule,
  APIManagerModule,
  AgentsModule,
  HistoryModule,
} from "@paxeer-network/portfolio";
import {
  TradingActiveIcon,
  TradingInactiveIcon,
  PortfolioActiveIcon,
  PortfolioInactiveIcon,
  MarketsActiveIcon,
  MarketsInactiveIcon,
  PaxeerNetworkPluginProvider,
  cue,
  loadFeel,
} from "@paxeer-network/ui";
import { wagmiConfig } from "@paxeer-network/paxeer-backend/core/wagmi";
import { paxeerChain } from "@paxeer-network/paxeer-backend/core/chain";
import {
  PaxeerProvider,
  usePaxeer,
} from "@paxeer-network/paxeer-backend/core/wallet/embedded";
import {
  nativeChains,
  nativeSymbols,
} from "@paxeer-network/paxeer-backend/nativeMetadata";
import {
  getNativeSnapshot,
  subscribeNativeSnapshot,
} from "@paxeer-network/paxeer-backend/runtime";
import { catalogNamesText, listedTradingSymbol } from "./listedSymbol";
import {
  NativeConfigStore,
  erc20Abi,
  COLLATERAL_TOKENS,
  PRECOMPILES,
} from "./config";
import { PerpsPrecompileABI } from "@paxeer-network/paxeer-backend/core/network/abi/PerpsPrecompile";
import Link from "next/link";
import { CookieBanner } from "../legal/CookieBanner";
import { WORKSPACE_THEME_CSS_VARS } from "../theme/workspaceTheme";
import { CHART_DARK_COLOR_CONFIG } from "../theme/workspaceTheme";
import {
  CHART_LIGHT_COLOR_CONFIG,
  WORKSPACE_LIGHT_THEME_CSS_VARS,
} from "../theme/workspaceLightTheme";
import {
  nativeLayoutBindings,
  registerNativeSplitLayout,
  registerNativeGridLayout,
} from "./layoutBindings";
const configStore = new NativeConfigStore();
const contracts = {
  getContractInfoByEnv: () => ({
    usdcAbi: erc20Abi,
    erc20Abi,
    vaultAbi: PerpsPrecompileABI,
    verifyContractAddress: PRECOMPILES.perps,
    usdcAddress: COLLATERAL_TOKENS.usdc.address,
    vaultAddress: PRECOMPILES.perps,
    solanaUSDCAddress: "",
    solanaVaultAddress: "",
  }),
};
const splitPlugins = [registerNativeSplitLayout];
const gridPlugins = [registerNativeGridLayout];
const theme = [
  {
    id: "dark",
    name: "Paxeer Xtrades",
    displayName: "Dark",
    mode: "dark",
    isDefault: true,
    cssVars: WORKSPACE_THEME_CSS_VARS,
    tradingViewColorConfig: CHART_DARK_COLOR_CONFIG,
  },
  {
    id: "light",
    name: "Paxeer Xtrades",
    displayName: "Light",
    mode: "light",
    cssVars: WORKSPACE_LIGHT_THEME_CSS_VARS,
    tradingViewColorConfig: CHART_LIGHT_COLOR_CONFIG,
  },
];
const menus = [
  { name: "Trade", href: "/trade" },
  { name: "Portfolio", href: "/portfolio" },
  { name: "Markets", href: "/markets" },
  { name: "Grid", href: "/trade/grid" },
];
const chart = {
  scriptSRC: "/static/charting_library/charting_library.standalone.js",
  library_path: "/static/charting_library/",
};
function PaxeerNetwork() {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } },
      }),
  );
  return (
    <WagmiProvider config={wagmiConfig}>
      <QueryClientProvider client={queryClient}>
        <PaxeerProvider>
          <LocaleProvider resources={loadNativeLocale}>
            <WalletConnectorProvider>
              <NativePages />
            </WalletConnectorProvider>
          </LocaleProvider>
        </PaxeerProvider>
      </QueryClientProvider>
    </WagmiProvider>
  );
}
export default memo(PaxeerNetwork);

function useModalInertness() {
  useEffect(() => {
    const isolated = new Map<HTMLElement, boolean>();
    const sync = () => {
      const hidden = new Set(
        Array.from(
          document.querySelectorAll<HTMLElement>('[data-aria-hidden="true"]'),
        ).filter(
          (element) =>
            !element.matches(
              "[data-radix-focus-guard], [data-radix-popper-content-wrapper], .oui-dialog-overlay, .oui-sheet-overlay",
            ),
        ),
      );
      const modals = Array.from(
        document.querySelectorAll<HTMLElement>(
          '[role="dialog"][data-state="open"]:not([data-beside-field])',
        ),
      ).filter((element) => element.getClientRects().length > 0);
      let branch = modals[modals.length - 1];
      while (branch?.parentElement) {
        for (const sibling of Array.from(branch.parentElement.children)) {
          if (
            sibling instanceof HTMLElement &&
            sibling !== branch &&
            !sibling.matches(
              "[data-radix-focus-guard], [data-radix-popper-content-wrapper], .oui-dialog-overlay, .oui-sheet-overlay",
            )
          ) {
            hidden.add(sibling);
          }
        }
        if (branch.parentElement === document.body) break;
        branch = branch.parentElement;
      }
      for (const [element, previous] of isolated) {
        if (!hidden.has(element)) {
          element.inert = previous;
          isolated.delete(element);
        }
      }
      for (const element of hidden) {
        if (!isolated.has(element)) isolated.set(element, element.inert);
        element.inert = true;
      }
    };
    const observer = new MutationObserver(sync);
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["data-aria-hidden", "data-state"],
    });
    sync();
    return () => {
      observer.disconnect();
      for (const [element, previous] of isolated) element.inert = previous;
    };
  }, []);
}

function NativePages() {
  useModalInertness();
  const router = useRouter();
  const path = router.asPath.split("?")[0];
  const auth = usePaxeer();
  useEffect(() => {
    if (auth.isAuthenticated && path.startsWith("/auth/callback"))
      void router.replace("/trade");
  }, [auth.isAuthenticated, path, router]);
  // Sound and haptic feedback adds nothing to the first load: its engine is
  // asked for once, when the live page is first idle.
  useEffect(() => {
    if (typeof window.requestIdleCallback === "function") {
      const id = window.requestIdleCallback(() => loadFeel());
      return () => window.cancelIdleCallback(id);
    }
    const timer = window.setTimeout(() => loadFeel(), 1500);
    return () => window.clearTimeout(timer);
  }, []);
  const grid = path.startsWith("/trade/grid");
  const portfolio = path.startsWith("/portfolio");
  const markets = path === "/markets";
  const requestedSymbol =
    typeof router.query.symbol === "string" ? router.query.symbol : undefined;
  const readCatalogNames = () =>
    catalogNamesText(getNativeSnapshot().marketCatalog);
  const catalogText = useSyncExternalStore(
    subscribeNativeSnapshot,
    readCatalogNames,
    readCatalogNames,
  );
  const listedNames = useMemo(
    () => nativeSymbols().map((row) => row.symbol),
    [catalogText],
  );
  const listedSymbol = listedTradingSymbol(requestedSymbol, listedNames);
  const symbol = listedSymbol ?? "PERP_ETH_USDC";
  const pendingMarket = useRef<Promise<boolean> | null>(null);
  useEffect(() => {
    // A catalog update can normalize the old URL while a selection is in flight.
    if (pendingMarket.current) return;
    if (
      typeof requestedSymbol === "string" &&
      !markets &&
      !portfolio &&
      requestedSymbol !== symbol &&
      (listedSymbol !== undefined || catalogText !== "")
    ) {
      void router.replace(
        `${grid ? "/trade/grid" : "/trade"}?symbol=${symbol}`,
        undefined,
        { shallow: true },
      );
    }
  }, [
    requestedSymbol,
    markets,
    portfolio,
    symbol,
    listedSymbol,
    catalogText,
    grid,
    router,
  ]);
  const navigate = ({ href }: { href: string }) => {
    void router.push(href);
  };
  const navigation = {
    mainMenus: menus,
    reserveBand: !portfolio && !markets,
    initialMenu: portfolio
      ? "/portfolio"
      : markets
        ? "/markets"
        : grid
          ? "/trade/grid"
          : "/trade",
  };
  const bottomNavProps = {
    mainMenus: [
      {
        name: "Trade",
        href: "/trade",
        activeIcon: <TradingActiveIcon />,
        inactiveIcon: <TradingInactiveIcon />,
      },
      {
        name: "Markets",
        href: "/markets",
        activeIcon: <MarketsActiveIcon />,
        inactiveIcon: <MarketsInactiveIcon />,
      },
      {
        name: "Portfolio",
        href: "/portfolio",
        activeIcon: <PortfolioActiveIcon />,
        inactiveIcon: <PortfolioInactiveIcon />,
      },
    ],
    current: portfolio ? "/portfolio" : markets ? "/markets" : "/trade",
    onRouteChange: navigate,
  };
  const scaffold = {
    bottomNavProps,
    mainNavProps: navigation,
    routerAdapter: { onRouteChange: navigate, currentPath: path },
    footerProps: {
      poweredBy: false,
      trailing: (
        <>
          Paxeer Xtrades
          <nav
            aria-label="Legal"
            className="oui-flex oui-items-center oui-gap-4 oui-text-xs oui-font-normal oui-text-base-contrast-54"
          >
            <Link href="/privacy" className="hover:oui-text-base-contrast">
              Privacy Policy
            </Link>
            <Link href="/terms" className="hover:oui-text-base-contrast">
              Terms of Service
            </Link>
            <Link href="/cookies" className="hover:oui-text-base-contrast">
              Cookie Settings
            </Link>
          </nav>
        </>
      ),
    },
  };
  const providerProps = {
    configStore,
    contracts,
    defaultChain: { id: paxeerChain.id },
    customChains: { mainnet: nativeChains(), testnet: [] },
    onRouteChange: navigate,
    themes: theme,
    appIcons: {
      main: {
        component: (
          <span className="site-wordmark">
            <img src="/brand/paxeer-x.png" alt="" width={32} height={32} />
            <span>Paxeer Xtrades</span>
          </span>
        ),
      },
      secondary: { img: "/brand/paxeer-x.png" },
    },
  };
  let content: React.ReactNode;
  if (markets)
    content = (
      <Scaffold {...scaffold}>
        <MarketsHomePage
          onSymbolChange={(row: any) =>
            void router.push(`/trade?symbol=${row.symbol}`)
          }
        />
      </Scaffold>
    );
  else if (portfolio) {
    let page = <OverviewModule.OverviewPage hideAffiliateCard hideTraderCard />;
    if (path.endsWith("/positions")) page = <PositionsModule.PositionsPage />;
    if (path.endsWith("/orders")) page = <OrdersModule.OrdersPage />;
    if (path.endsWith("/assets")) page = <AssetsModule.AssetsPage />;
    if (path.endsWith("/feeTier")) page = <FeeTierModule.FeeTierPage />;
    if (path.endsWith("/apiKey")) page = <APIManagerModule.APIManagerPage />;
    if (path.endsWith("/agents")) page = <AgentsModule.AgentsPage />;
    if (path.endsWith("/history")) page = <HistoryModule.HistoryPage />;
    if (path.endsWith("/setting")) page = <SettingModule.SettingPage />;
    content = (
      <PortfolioLayoutWidget {...scaffold} leftSideProps={{ current: path }}>
        <OverviewModule.PanelBoundary key={path}>
          {page}
        </OverviewModule.PanelBoundary>
      </PortfolioLayoutWidget>
    );
  } else
    content = (
      <Scaffold {...scaffold}>
        <PaxeerNetworkPluginProvider
          plugins={grid ? gridPlugins : splitPlugins}
        >
          <TradingPage
            symbol={symbol}
            onSymbolChange={(row) => {
              // the person picked another market
              if (row.symbol !== symbol) cue("mode-change");
              const selection = router.push(
                `${grid ? "/trade/grid" : "/trade"}?symbol=${row.symbol}`,
                undefined,
                { shallow: true },
              );
              pendingMarket.current = selection;
              void selection.finally(() => {
                if (pendingMarket.current === selection)
                  pendingMarket.current = null;
              });
            }}
            tradingViewConfig={chart}
          />
        </PaxeerNetworkPluginProvider>
      </Scaffold>
    );
  return (
    <PaxeerNetworkAppProvider {...(providerProps as any)}>
      <CookieBanner />
      {content}
      <NativeWalletDialog />
    </PaxeerNetworkAppProvider>
  );
}

import { MarketsActiveIcon } from "@paxeer-network/ui/icon/marketsActiveIcon";
import { MarketsInactiveIcon } from "@paxeer-network/ui/icon/marketsInactiveIcon";
import { BrandMark } from "@paxeer-network/ui/icon/paxeer-network";
import { PortfolioActiveIcon } from "@paxeer-network/ui/icon/portfolioActiveIcon";
import { PortfolioInactiveIcon } from "@paxeer-network/ui/icon/portfolioInactiveIcon";
import { SquareOutlinedIcon } from "@paxeer-network/ui/icon/squareOutlined";
import { TradingActiveIcon } from "@paxeer-network/ui/icon/tradingActiveIcon";
import { TradingInactiveIcon } from "@paxeer-network/ui/icon/tradingInactiveIcon";
import { APPLICATION_NAME } from "../PageMetadata";
import { RegionStrip } from "../legal/RegionNotice";
import { EarlyTradeHeader } from "./EarlyTradeHeader";

export type FrameProps = {
  path: string;
  symbol?: string | string[];
};

const menus = [
  {
    name: "Trade",
    href: "/trade",
    icon: TradingInactiveIcon,
    active: TradingActiveIcon,
  },
  {
    name: "Portfolio",
    href: "/portfolio",
    icon: PortfolioInactiveIcon,
    active: PortfolioActiveIcon,
  },
  {
    name: "Markets",
    href: "/markets",
    icon: MarketsInactiveIcon,
    active: MarketsActiveIcon,
  },
  {
    name: "Grid",
    href: "/trade/grid",
    icon: SquareOutlinedIcon,
    active: SquareOutlinedIcon,
  },
];

const portfolioPages: Record<string, string> = {
  "/portfolio": "Overview",
  "/portfolio/positions": "Positions",
  "/portfolio/orders": "Orders",
  "/portfolio/assets": "Assets",
  "/portfolio/feeTier": "Fee tier",
  "/portfolio/apiKey": "API keys",
  "/portfolio/agents": "Agents",
  "/portfolio/history": "History",
  "/portfolio/setting": "Settings",
};

function Navigation({ current }: { current: string }) {
  return (
    <>
      <nav
        aria-label="Main"
        className="oui-scaffold-rail oui-fixed oui-inset-y-0 oui-left-0 oui-hidden oui-w-[72px] oui-flex-col oui-items-center oui-border-r oui-border-line xl:oui-flex"
      >
        <BrandMark className="oui-my-5" />
        <div className="oui-flex oui-flex-col oui-gap-2 oui-py-6">
          {menus.map(({ name, href, icon: Icon }) => (
            <a
              key={href}
              href={href}
              title={name}
              aria-current={current === name ? "page" : undefined}
              className="oui-flex oui-size-10 oui-items-center oui-justify-center oui-rounded-full oui-text-base-contrast-54 hover:oui-bg-base-6 aria-[current=page]:oui-bg-primary/[0.12] aria-[current=page]:oui-text-base-contrast [&_path]:oui-fill-current [&_path]:oui-opacity-100"
            >
              <Icon size={20} opacity={1} />
              <span className="oui-sr-only">{name}</span>
            </a>
          ))}
        </div>
      </nav>
      <nav
        aria-label="Main"
        className="oui-scaffold-bottomNav oui-fixed oui-inset-x-0 oui-bottom-0 oui-z-10 oui-flex oui-border-t oui-border-line oui-bg-base-9 oui-pb-[env(safe-area-inset-bottom)] xl:oui-hidden"
      >
        {[menus[0], menus[2], menus[1]].map(({ name, href, icon, active }) => {
          const selected = name === (current === "Grid" ? "Trade" : current);
          const Icon = selected ? active : icon;
          return (
            <a
              key={href}
              href={href}
              aria-current={selected ? "page" : undefined}
              className="oui-flex oui-h-[55px] oui-flex-1 oui-flex-col oui-items-center oui-gap-1 oui-pt-2 oui-text-3xs oui-text-base-contrast-54 aria-[current=page]:oui-text-base-contrast"
            >
              <Icon size={20} />
              {name}
            </a>
          );
        })}
      </nav>
    </>
  );
}

function TradePanels({ grid }: { grid: boolean }) {
  return (
    <div className="frame-panels" data-grid={grid} aria-hidden="true">
      <div className="oui-trading-markets-container" />
      <div className="oui-trading-tradingview-container" />
      <div className="oui-trading-dataList-container" />
      <div className="oui-trading-orderBook-container" />
      <div className="oui-trading-orderEntry-container">
        <div />
        <div />
        <div />
      </div>
    </div>
  );
}

export function WorkspaceFrame({
  path,
  symbol,
  failed,
}: FrameProps & { failed: boolean }) {
  const portfolio = portfolioPages[path];
  const title = path === "/markets" ? "Markets" : portfolio;
  const subpage = portfolio && path !== "/portfolio";
  const grid = path === "/trade/grid";
  const current = portfolio
    ? "Portfolio"
    : (title ?? (grid ? "Grid" : "Trade"));
  return (
    <div className="workspace-frame oui-scaffold-root oui-bg-base-10 oui-font-semibold oui-text-base-contrast xl:oui-pl-[72px]">
      <Navigation current={current} />
      <header
        className={`oui-scaffold-topNavbar oui-flex oui-items-center oui-px-4 oui-text-xl xl:oui-px-3 ${portfolio ? "oui-h-panel-header oui-border-b oui-border-line-4 xl:oui-border-0" : "oui-h-13"} ${title ? "xl:oui-h-12" : "xl:oui-h-16"}`}
      >
        {subpage && <span className="xl:oui-hidden">{title}</span>}
        <BrandMark
          variant="logo"
          className={subpage ? "max-xl:!oui-hidden" : undefined}
        />
      </header>
      <RegionStrip />
      {!title && <EarlyTradeHeader initialSymbol={symbol} />}
      <main aria-busy={!failed} className="oui-scaffold-container">
        {title ? (
          <div
            className={
              portfolio
                ? "oui-portfolio-content oui-mx-auto oui-max-w-[1200px] oui-pt-2 xl:oui-px-6 xl:oui-pt-6"
                : "oui-px-4 xl:oui-p-6"
            }
          >
            <h1
              className={
                portfolio
                  ? "oui-hidden oui-text-3xl xl:oui-block"
                  : "oui-flex oui-h-11 oui-items-center oui-text-xl xl:oui-h-[45px]"
              }
            >
              {current}
            </h1>
            {portfolio && (
              <nav
                aria-label="Portfolio"
                className={`oui-portfolio-subnav oui-h-[45px] oui-items-center oui-gap-6 oui-overflow-auto oui-whitespace-nowrap oui-px-4 oui-text-sm xl:oui-mt-4 xl:oui-flex xl:oui-px-0 ${path === "/portfolio" ? "oui-flex" : "oui-hidden"}`}
              >
                {Object.entries(portfolioPages).map(([href, name]) => (
                  <a
                    key={href}
                    href={href}
                    aria-current={path === href ? "page" : undefined}
                    className="oui-text-base-contrast-54 aria-[current=page]:oui-text-base-contrast"
                  >
                    {name}
                  </a>
                ))}
              </nav>
            )}
            {portfolio ? (
              <div
                aria-hidden="true"
                className="oui-mt-6 oui-min-h-[60vh] oui-rounded-xl oui-border oui-border-line oui-bg-base-9"
              />
            ) : (
              <>
                <div
                  id="oui-markets-header"
                  aria-hidden="true"
                  className="oui-mt-2 oui-h-[485px] oui-rounded-xl oui-border oui-border-line oui-bg-base-9 xl:oui-mt-4 xl:oui-h-[352px]"
                />
                <div
                  id="oui-markets-list"
                  aria-hidden="true"
                  className="oui-mt-2 oui-min-h-[1248px] oui-rounded-xl oui-border oui-border-line oui-bg-base-9 xl:oui-mt-6 xl:oui-min-h-[1234px]"
                />
              </>
            )}
          </div>
        ) : (
          <TradePanels grid={grid} />
        )}
      </main>
      <footer className="oui-scaffold-footer oui-fixed oui-inset-x-0 oui-bottom-0 oui-ml-[72px] oui-hidden oui-h-[33px] oui-items-center oui-justify-end oui-gap-4 oui-border-t oui-border-line oui-bg-base-10 oui-px-3 oui-text-xs xl:oui-flex">
        {APPLICATION_NAME}
        <nav
          aria-label="Legal"
          className="oui-flex oui-gap-4 oui-font-normal oui-text-base-contrast-54"
        >
          <a href="/privacy">Privacy Policy</a>
          <a href="/terms">Terms of Service</a>
          <a href="/cookies">Cookie Settings</a>
        </nav>
      </footer>
      {failed && (
        <div
          role="alert"
          className="oui-fixed oui-inset-x-0 oui-top-20 oui-z-30 oui-mx-auto oui-w-fit oui-rounded oui-border oui-border-line oui-bg-base-6 oui-p-3 oui-text-sm"
        >
          This page could not open.{" "}
          <button
            className="oui-underline"
            onClick={() => window.location.reload()}
          >
            Reload
          </button>
        </div>
      )}
    </div>
  );
}

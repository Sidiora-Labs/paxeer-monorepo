import { FC, PropsWithChildren } from "react";
import { Flex, Box } from "@paxeer-network/ui";
import {
  MainNavMobile,
  BottomNav,
  type ScaffoldProps,
} from "@paxeer-network/ui-scaffold";
import { LayoutProvider } from "./context";
import { PortfolioLeftSidebarPath, type usePortfolioLayoutScriptType } from "./layout.script";
import { PortfolioTabs } from "./layout.ui";

export const PortfolioLayoutMobile: FC<
  PropsWithChildren<
    ScaffoldProps & usePortfolioLayoutScriptType & { current?: string }
  >
> = (props) => {
  const hasBottomNav = props.bottomNavProps?.mainMenus?.some(
    (menu) => menu.href === props.current,
  );
  const contentBottomPadding = hasBottomNav
    ? "calc(64px + 12px + env(safe-area-inset-bottom))"
    : "calc(12px + env(safe-area-inset-bottom))";

  return (
    <LayoutProvider {...props}>
      <Flex
        direction={"column"}
        width={"100%"}
        className="oui-min-h-screen oui-bg-base-10"
        style={{ minHeight: "100dvh" }}
      >
        <header className="oui-scaffold-topNavbar oui-sticky oui-top-0 oui-z-10 oui-flex oui-h-panel-header oui-w-full oui-items-center oui-border-b oui-border-line-4 oui-bg-base-10">
          <MainNavMobile
            {...props.mainNavProps}
            current={props?.current}
            subItems={props?.items}
            routerAdapter={props.routerAdapter}
          />
        </header>
        {props.belowTopBar}
        <Box
          className="oui-scaffold-container oui-w-full oui-grow oui-pt-2"
          style={{ paddingBottom: contentBottomPadding }}
        >
          {props.current === PortfolioLeftSidebarPath.Overview && (
            <PortfolioTabs
              current={props.current}
              items={props.items}
              routerAdapter={props.routerAdapter}
            />
          )}
          {props.children}
        </Box>
        <footer className="oui-scaffold-bottomNav oui-fixed oui-bottom-0 oui-z-10 oui-w-full oui-bg-base-9 oui-pb-[calc(env(safe-area-inset-bottom))]">
          <BottomNav
            mainMenus={props.bottomNavProps?.mainMenus}
            current={props?.current}
            onRouteChange={props.routerAdapter?.onRouteChange}
          />
        </footer>
      </Flex>
    </LayoutProvider>
  );
};

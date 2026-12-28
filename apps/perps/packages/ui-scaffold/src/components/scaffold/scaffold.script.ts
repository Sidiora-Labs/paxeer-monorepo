import {
  createElement,
  isValidElement,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useLocalStorage } from "@paxeer-network/hooks";
import { useAppContext } from "@paxeer-network/react-app";
import {
  SquareOutlinedIcon,
  useObserverElement,
  useScreen,
} from "@paxeer-network/ui";
import type { SideMenuItem } from "../sidebar";
import { type ScaffoldProps } from "./scaffold.widget";

const EMPTY_DEPENDENCIES: React.DependencyList = [];

export type ScaffoldScriptReturn = ReturnType<typeof useScaffoldScript>;

type ScaffoldScriptOptions = ScaffoldProps;

export const useScaffoldScript = (options: ScaffoldScriptOptions) => {
  const { restrictedInfo, showAnnouncement } = useAppContext();

  const { isMobile } = useScreen();
  const [topNavbarRef, topNavbarHeight] = useRefAndHeight(
    !isMobile && options.mainNavProps?.reserveBand ? 64 : 48,
  );
  const [footerRef, footerHeight] = useRefAndHeight(33);
  const [bottomNavRef, bottomNavHeight] = useRefAndHeight(64);
  const [announcementRef, announcementHeight] = useRefAndHeight(0, [
    showAnnouncement,
  ]);

  const [expand, setExpand] = useLocalStorage(
    "paxeerNetwork_scaffold_expanded",
    true,
  );

  const sideBarExpandWidth = options.leftSideProps?.maxWidth || 185;
  const sideBarCollaspedWidth = options.leftSideProps?.minWidth || 98;
  const hasLeftSidebar = !!options.leftSidebar;

  const rail = useNavRail(options);

  return {
    topNavbarRef,
    footerRef,
    topNavbarHeight,
    footerHeight,
    announcementRef,
    announcementHeight,
    restrictedInfo,
    expand,
    setExpand,
    isMobile,
    sideBarExpandWidth,
    sideBarCollaspedWidth,
    hasLeftSidebar,
    footerProps: options.footerProps,
    routerAdapter: options.routerAdapter,
    mainNavProps: options.mainNavProps,
    bottomNavProps: options.bottomNavProps,
    bottomNavRef,
    bottomNavHeight,
    rail,
  };
};

/** Width of the desktop navigation rail, its 1px right edge included. */
export const NAV_RAIL_WIDTH = 72;

/**
 * The desktop navigation rail: the main menus the scaffold receives, in their order and with their hrefs,
 * each with the icon of the bottom-navigation entry that has the same href (or the given fallback).
 */
const useNavRail = (options: ScaffoldScriptOptions) => {
  const { mainNavProps, bottomNavProps, routerAdapter } = options;

  const items = useMemo<SideMenuItem[]>(() => {
    const menus = mainNavProps?.mainMenus ?? [];
    return menus.map((menu) => {
      const match = bottomNavProps?.mainMenus?.find(
        (entry) => entry.href === menu.href,
      );
      const icon =
        match?.inactiveIcon ??
        (isValidElement(menu.icon) ? menu.icon : undefined) ??
        (menu.href === GRID_HREF
          ? createElement(SquareOutlinedIcon, { opacity: 1 })
          : null);
      return {
        name: menu.name,
        href: menu.href,
        disabled: menu.disabled,
        icon,
      };
    });
  }, [mainNavProps?.mainMenus, bottomNavProps?.mainMenus]);

  const initialMenu = mainNavProps?.initialMenu;
  const current =
    (Array.isArray(initialMenu) ? initialMenu[0] : initialMenu) ??
    routerAdapter?.currentPath;

  // the same routing the top menus used: target and absolute links open as links, the rest goes to the router
  const onItemSelect = (item: SideMenuItem) => {
    const menu = mainNavProps?.mainMenus?.find((m) => m.href === item.href);
    if (!menu) return;
    const isExternalLink =
      menu.href.startsWith("http://") || menu.href.startsWith("https://");
    if (menu.target) {
      window.open(menu.href, menu.target);
      return;
    }
    if (isExternalLink) {
      window.location.href = menu.href;
      return;
    }
    const args = { href: menu.href, name: menu.name, scope: "mainMenu" };
    if (typeof mainNavProps?.onItemClick === "function") {
      mainNavProps.onItemClick(args);
      return;
    }
    routerAdapter?.onRouteChange(args);
  };

  return { items, current, onItemSelect, width: NAV_RAIL_WIDTH };
};

const GRID_HREF = "/trade/grid";

const useRefAndHeight = (
  defaultHeight: number,
  deps: React.DependencyList = EMPTY_DEPENDENCIES,
) => {
  const ref = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(defaultHeight);

  useObserverElement(ref.current, (entry) => {
    // Match the first measurement, including the fixed footer's top border.
    setHeight(
      entry.borderBoxSize?.[0]?.blockSize ??
        entry.target.getBoundingClientRect().height,
    );
  });

  useLayoutEffect(() => {
    if (!ref.current) {
      return;
    }
    const rect = ref.current?.getBoundingClientRect();
    setHeight(rect.height);
  }, [ref, ...deps]);

  return [ref, height] as const;
};

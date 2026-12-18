import { FC, PropsWithChildren } from "react";
import { useTranslation } from "@paxeer-network/i18n";
import type { RouterAdapter } from "@paxeer-network/types";
import { cn, TabsBase, TabsList, TabsTrigger } from "@paxeer-network/ui";
import {
  ScaffoldProps,
  Scaffold,
  SideBarProps,
} from "@paxeer-network/ui-scaffold";

export type PortfolioLayoutProps = ScaffoldProps & {
  hideSideBar?: boolean;
  items?: SideBarProps["items"];
};

export const PortfolioLayout: FC<PropsWithChildren<PortfolioLayoutProps>> = (
  props,
) => {
  const { children, leftSideProps, classNames, ...rest } = props;
  const { t } = useTranslation();

  return (
    <Scaffold
      leftSidebar={null}
      routerAdapter={props.routerAdapter}
      classNames={{
        ...classNames,
        content: cn("oui-overflow-auto", classNames?.content),
      }}
      {...rest}
    >
      <div
        className="oui-portfolio-content oui-mx-auto oui-w-full oui-px-6 oui-pb-6"
        style={{ maxWidth: CONTENT_MAX_WIDTH }}
      >
        <div className="oui-portfolio-header oui-pt-6">
          <h1 className="oui-text-3xl oui-font-semibold oui-text-base-contrast">
            {t("common.portfolio")}
          </h1>
        </div>
        {props.hideSideBar ? null : (
          <PortfolioTabs
            current={props.routerAdapter?.currentPath}
            routerAdapter={props.routerAdapter}
            items={props.items}
            {...leftSideProps}
          />
        )}
        <div className="oui-mt-6">{children}</div>
      </div>
    </Scaffold>
  );
};

/** Widest the portfolio pages grow at 1024 and wider. */
const CONTENT_MAX_WIDTH = 1200;

type LeftSidebarProps = SideBarProps & {
  routerAdapter?: RouterAdapter;
};

/** The portfolio sub-pages as an underline tab strip that scrolls sideways; same items, order and routing. */
export const PortfolioTabs: FC<LeftSidebarProps> = (props) => {
  const { t } = useTranslation();
  const items = (props.items ?? []).filter((item) => !item?.hide);
  return (
    <nav
      aria-label={t("common.portfolio")}
      className="oui-portfolio-subnav max-xl:oui-px-4 xl:oui-mt-4"
    >
      <TabsBase
        value={props.current ?? ""}
        activationMode="manual"
        onValueChange={(href) => {
          const e = items.find((item) => item.href === href);
          if (!e || e.disabled) return;
          props.onItemSelect?.(e);
          props.routerAdapter?.onRouteChange?.({
            href: e.href || "",
            name: e.name,
          });
        }}
      >
        <TabsList
          variant="text"
          size="md"
          className="oui-w-full oui-flex-nowrap max-xl:oui-overflow-x-auto"
        >
          {items.map((item) => (
            <TabsTrigger
              key={item.href ?? item.name}
              value={item.href ?? item.name}
              variant="text"
              size="md"
              disabled={item.disabled}
            >
              {item.name}
            </TabsTrigger>
          ))}
        </TabsList>
      </TabsBase>
    </nav>
  );
};

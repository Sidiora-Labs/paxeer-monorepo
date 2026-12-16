import { FC, PropsWithChildren, useMemo } from "react";
import { AccountStatusEnum } from "@paxeer-network/types";
import { cn, Divider, Flex, useScreen } from "@paxeer-network/ui";
import { WalletConnectButtonExtension } from "../accountMenu/menu.widget";
import { AccountSummaryWidget } from "../accountSummary";
import { ChainMenuWidget } from "../chainMenu";
import { LanguageSwitcherWidget } from "../languageSwitcher";
import { MessageCenterWidget } from "../messageCenter/msgCenter.widget";
import { SubAccountWidget } from "../subAccount";
import { CampaignButton } from "./campaignButton";
import { LinkDeviceWidget } from "./linkDevice";
import { MainLogo } from "./mainLogo";
import { MainNavMenusExtension } from "./mainMenus/mainNavMenus.widget";
import { CampaignPositionEnum, MainNavScriptReturn } from "./mainNav.script";

export const MainNav: FC<PropsWithChildren<MainNavScriptReturn>> = (props) => {
  const { className, classNames, campaigns, campaignPosition } = props;

  const showCampaignButton =
    campaignPosition === CampaignPositionEnum.navTailing && campaigns;

  const showLinkIcon =
    !props.wrongNetwork &&
    !props.disabledConnect &&
    props.status! >= AccountStatusEnum.SignedIn;

  const showSubAccount = props.status! >= AccountStatusEnum.EnableTrading;

  const hideWalletConnectButton =
    !props.disabledConnect && props.wrongNetwork && props.isConnected;

  const { isDesktop } = useScreen();
  // on desktop the scaffold draws the main menus and the logo in its navigation rail; the bar keeps the account controls
  const navRail = !!props.mainMenus?.items?.length;

  const children = useMemo(() => {
    if (typeof props.children === "undefined") {
      return null;
    }
    return (
      <Flex
        grow
        // the rail keeps its place in the banner but takes no width in the bar while the band holds a page header
        className="group-has-[.oui-main-nav-band:not(:empty)]/main-nav:oui-absolute group-has-[.oui-main-nav-band:not(:empty)]/main-nav:oui-grow-0"
      >
        {props.children}
      </Flex>
    );
  }, [props.children]);

  const showChainMenu = isDesktop;

  const renderContent = () => {
    const title = <MainLogo {...props.logo} />;
    const accountSummary = <AccountSummaryWidget />;
    const linkDevice = showLinkIcon && <LinkDeviceWidget />;
    const languageSwitcher = <LanguageSwitcherWidget />;
    const subAccount = showSubAccount && <SubAccountWidget />;
    const chainMenu = showChainMenu && <ChainMenuWidget />;
    const notify = <MessageCenterWidget />;
    const walletConnect = !hideWalletConnectButton && (
      <WalletConnectButtonExtension />
    );

    const mainNav = (
      <>
        <MainNavMenusExtension
          {...props.mainMenus}
          classNames={classNames?.mainNav}
        />
        {!!showCampaignButton && (
          <CampaignButton
            {...campaigns}
            className={classNames?.campaignButton}
          />
        )}
      </>
    );

    if (typeof props.customRender === "function") {
      return props.customRender?.({
        title,
        mainNav,
        accountSummary,
        linkDevice,
        languageSwitcher,
        subAccount,
        chainMenu,
        notify,
        walletConnect,
      });
    }

    return (
      <>
        <Flex
          itemAlign={"center"}
          className={cn(
            "oui-gap-3",
            // let the left and right views show spacing when overlapping
            "oui-overflow-auto",
            // when a page places its header in the band, the left part takes the free width
            "has-[.oui-main-nav-band:not(:empty)]:oui-min-w-0 has-[.oui-main-nav-band:not(:empty)]:oui-flex-1",
          )}
        >
          {/* empty target that a page may fill with its header row through a portal */}
          <div className="oui-main-nav-band oui-flex oui-min-w-0 oui-flex-1 oui-items-center empty:oui-hidden" />
          {!navRail && title}
          {props.leading}
          {navRail ? (
            !!showCampaignButton && (
              <CampaignButton
                {...campaigns}
                className={classNames?.campaignButton}
              />
            )
          ) : (
            <Flex
              className="oui-gap-3 oui-overflow-x-auto"
              style={{ scrollbarWidth: "none" }}
            >
              {mainNav}
            </Flex>
          )}
          {props.trailing}
        </Flex>

        {children}

        <Flex itemAlign={"center"} className="oui-gap-2">
          {accountSummary}
          {showLinkIcon && (
            <>
              <Divider direction="vertical" className="oui-h-8" intensity={8} />
              {linkDevice}
            </>
          )}
          {notify}
          {languageSwitcher}
          {subAccount}
          {chainMenu}
          {walletConnect}
        </Flex>
      </>
    );
  };

  return (
    <Flex
      width="100%"
      as="header"
      itemAlign={"center"}
      justify={"between"}
      px={3}
      gapX={3}
      className={cn(
        "oui-main-nav oui-group/main-nav oui-h-12 oui-font-semibold oui-border-0",
        // the bar is 64 tall while the band holds a page header, 48 otherwise; the header's controls sit 8 from the account controls
        "has-[.oui-main-nav-band:not(:empty)]:oui-h-16 has-[.oui-main-nav-band:not(:empty)]:oui-gap-x-2",
        className,
        classNames?.root,
      )}
    >
      {renderContent()}
    </Flex>
  );
};

MainNav.displayName = "MainNav";

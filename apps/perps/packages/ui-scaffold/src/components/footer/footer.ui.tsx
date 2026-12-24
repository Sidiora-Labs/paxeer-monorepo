import { FC, useMemo } from "react";
import { WsNetworkStatus } from "@paxeer-network/hooks";
import { useTranslation } from "@paxeer-network/i18n";
import { Divider, Flex, Text } from "@paxeer-network/ui";
import {
  CommuntiyDiscordIcon,
  CommuntiyTelegramIcon,
  CommuntiyXIcon,
  PaxeerNetworkTextIcon,
  SignalIcon,
} from "../icons/index";
import type { FooterReturns } from "./footer.script";
import type { FooterProps } from "./footer.widget";

export const Footer: FC<FooterReturns & FooterProps> = (props) => {
  const { t } = useTranslation();

  const signalClsName = useMemo(() => {
    switch (props.wsStatus) {
      case WsNetworkStatus.Connected:
        return "oui-fill-success-light oui-text-success-light";
      case WsNetworkStatus.Disconnected:
        return "oui-fill-danger-light oui-text-danger-light";
      case WsNetworkStatus.Unstable:
        return "oui-fill-warning-light oui-text-warning-light";
    }
  }, [props.wsStatus]);

  const openUrl = (url?: string) => {
    window.open(url, "_blank");
  };

  const poweredBy =
    props.poweredBy === true ? (
      <>
        <Text intensity={54} size="xs">
          {t("scaffold.footer.poweredBy")}
        </Text>
        <PaxeerNetworkTextIcon />
      </>
    ) : (
      props.poweredBy
    );

  return (
    <Flex
      direction={"row"}
      justify={"between"}
      itemAlign={"center"}
      height={32}
      px={4}
      width={"100%"}
    >
      <Flex itemAlign={"center"} gap={4}>
        <Flex
          direction={"row"}
          itemAlign={"center"}
          gap={1}
          className={`${signalClsName ?? ""} oui-font-normal`}
        >
          <SignalIcon
            // className={cn(signalClsName, "oui-fill-success-light")}
            size={8}
            fillOpacity={1}
            fill="currentColor"
          />
          <Text size="xs">{t("scaffold.footer.operational")}</Text>
        </Flex>
        <Divider direction="vertical" className="oui-h-4 oui-border-line" />
        {(props.telegramUrl || props.discordUrl || props.twitterUrl) && (
          <Flex itemAlign={"center"} gap={2}>
            <Text intensity={54} size="xs" weight="regular">
              {t("scaffold.footer.joinCommunity")}
            </Text>
            <Flex direction={"row"} itemAlign={"center"} gap={4}>
              {typeof props.telegramUrl !== "undefined" && (
                <CommuntiyTelegramIcon
                  size={16}
                  className="oui-cursor-pointer oui-fill-base-contrast-54 oui-transition-colors hover:oui-fill-base-contrast"
                  fill="currentColor"
                  fillOpacity={1}
                  onClick={(e) => openUrl(props.telegramUrl)}
                />
              )}
              {typeof props.discordUrl !== "undefined" && (
                <CommuntiyDiscordIcon
                  size={16}
                  className="oui-cursor-pointer oui-fill-base-contrast-54 oui-transition-colors hover:oui-fill-base-contrast"
                  fill="currentColor"
                  fillOpacity={1}
                  onClick={(e) => openUrl(props.discordUrl)}
                />
              )}
              {typeof props.twitterUrl !== "undefined" && (
                <CommuntiyXIcon
                  size={16}
                  className="oui-cursor-pointer oui-fill-base-contrast-54 oui-transition-colors hover:oui-fill-base-contrast"
                  fill="currentColor"
                  fillOpacity={1}
                  onClick={(e) => openUrl(props.twitterUrl)}
                />
              )}
            </Flex>
          </Flex>
        )}
        {typeof props?.trailing !== "undefined" && (
          <>
            <Divider
              direction="vertical"
              className="oui-mx-2 oui-h-4 oui-border-line"
            />
            {props?.trailing}
          </>
        )}
      </Flex>
      {poweredBy && (
        <Flex
          direction={"row"}
          itemAlign={"center"}
          gap={1}
          className="oui-scaffold-footer-powered-by"
        >
          {poweredBy}
        </Flex>
      )}
    </Flex>
  );
};

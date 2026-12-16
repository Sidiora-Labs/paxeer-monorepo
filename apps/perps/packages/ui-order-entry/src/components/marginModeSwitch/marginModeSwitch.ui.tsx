import { FC } from "react";
import { Trans, useTranslation } from "@paxeer-network/i18n";
import { MarginMode } from "@paxeer-network/types";
import {
  ChevronRightIcon,
  CloseIcon,
  Divider,
  Flex,
  IconButton,
  Text,
  TokenIcon,
  cn,
} from "@paxeer-network/ui";
import { SymbolBadge } from "../symbolBadge";
import type { MarginModeSwitchState } from "./marginModeSwitch.script";

export type MarginModeSwitchProps = Pick<
  MarginModeSwitchState,
  | "symbol"
  | "isMobile"
  | "currentMarginMode"
  | "selectedMarginMode"
  | "isPermissionlessListing"
  | "onSelect"
> & {
  close?: () => void;
  onOpenSettings?: () => void;
};

export const MarginModeSwitch: FC<MarginModeSwitchProps> = (props) => {
  const { t } = useTranslation();

  const handleSelect = (mode: MarginMode) => {
    props.onSelect(mode);
  };

  const titleClassName = props.isMobile
    ? "oui-min-w-0 oui-truncate oui-text-lg"
    : "oui-min-w-0 oui-truncate oui-text-lg";

  const headerPadding = props.isMobile ? "oui-pt-2" : "oui-px-6 oui-pt-2";
  const contentPadding = props.isMobile ? "oui-py-4" : "oui-p-6";

  return (
    <Flex
      direction="column"
      className={cn(
        "oui-w-full",
        props.isMobile
          ? "oui-rounded-t-xl oui-bg-base-8"
          : "oui-rounded-lg oui-border oui-border-line oui-bg-base-8 oui-shadow-lg",
      )}
      data-testid="oui-testid-marginModeSwitch"
    >
      <div className={cn("oui-w-full", headerPadding)}>
        <Flex
          itemAlign="center"
          justify="between"
          className={cn("oui-min-h-control-lg", props.isMobile && "oui-px-4")}
        >
          {props.isMobile ? (
            <button
              type="button"
              className="oui-size-10 oui-opacity-0"
              aria-hidden="true"
              tabIndex={-1}
            />
          ) : null}

          <Text
            className={cn("oui-font-semibold", titleClassName)}
            intensity={98}
          >
            {t("marginMode.switchMarginMode")}
          </Text>

          <IconButton
            color="light"
            className={cn(
              // Icon button: 32 circle with a 16 icon at desktop, 40 with 20 on phones.
              "oui-rounded-full oui-bg-base-6 oui-text-base-contrast-54 hover:oui-bg-base-5",
              props.isMobile
                ? "oui-size-10 [&>svg]:oui-size-5"
                : "oui-size-8 [&>svg]:oui-size-4",
            )}
            onClick={props.close}
            aria-label="Close"
            data-testid="oui-testid-marginModeSwitch-close"
          >
            <CloseIcon size={16} color="inherit" opacity={0.98} />
          </IconButton>
        </Flex>
        <Divider className="oui-mt-2 oui-w-full" />
      </div>

      <div
        className={cn(
          "oui-w-full",
          contentPadding,
          props.isMobile && "oui-px-4",
        )}
      >
        <Flex itemAlign="center" gap={2}>
          <TokenIcon symbol={props.symbol} className="oui-size-6" />
          <Text.formatted
            className=""
            rule="symbol"
            formatString="base"
            size="base"
            weight="semibold"
            intensity={98}
            suffix={<SymbolBadge symbol={props.symbol} />}
          >
            {props.symbol}
          </Text.formatted>
        </Flex>

        <Flex direction="column" gap={3} className="oui-mt-3 oui-w-full">
          <OptionCard
            mode={MarginMode.CROSS}
            selected={props.selectedMarginMode === MarginMode.CROSS}
            isCurrent={props.currentMarginMode === MarginMode.CROSS}
            onClick={() => handleSelect(MarginMode.CROSS)}
            disabled={props.isPermissionlessListing}
          />
          <OptionCard
            mode={MarginMode.ISOLATED}
            selected={props.selectedMarginMode === MarginMode.ISOLATED}
            isCurrent={props.currentMarginMode === MarginMode.ISOLATED}
            onClick={() => handleSelect(MarginMode.ISOLATED)}
          />
        </Flex>

        <Flex justify="center" className="oui-mt-3 oui-w-full">
          <button
            type="button"
            className={cn(
              "oui-flex oui-items-center oui-gap-1",
              "oui-group",
              "oui-h-control-sm oui-text-xs oui-font-semibold oui-text-base-contrast-54",
              props.onOpenSettings
                ? "oui-cursor-pointer hover:oui-text-base-contrast-80 oui-transition-colors"
                : "oui-cursor-default",
            )}
            onClick={props.onOpenSettings}
            disabled={!props.onOpenSettings}
            data-testid="oui-testid-marginModeSwitch-settings"
          >
            <span>{t("marginMode.marginModeSettings")}</span>
            <ChevronRightIcon
              size={18}
              color="white"
              opacity={1}
              className={cn(
                "oui-text-base-contrast-54 oui-transition-colors",
                props.onOpenSettings && "group-hover:oui-text-base-contrast-80",
              )}
            />
          </button>
        </Flex>

        {props.isMobile ? (
          <div className="oui-mt-4 oui-h-8 oui-w-full" />
        ) : null}
      </div>
    </Flex>
  );
};

const OptionCard: FC<{
  mode: MarginMode;
  selected: boolean;
  isCurrent: boolean;
  onClick: () => void;
  disabled?: boolean;
}> = (props) => {
  const { t } = useTranslation();

  const title =
    props.mode === MarginMode.CROSS
      ? t("marginMode.crossMargin")
      : t("marginMode.isolatedMargin");
  return (
    <div
      role="button"
      tabIndex={props.disabled ? -1 : 0}
      className={cn(
        // Choice row: 56 on desktop, 64 on phones (row-setting).
        "oui-relative oui-flex oui-min-h-row-setting oui-w-full oui-items-center oui-rounded oui-px-4 oui-py-3",
        "oui-bg-base-6 oui-transition-colors",
        "oui-text-start",
        props.disabled
          ? "oui-cursor-not-allowed oui-opacity-50 oui-border oui-border-transparent"
          : props.selected
            ? "oui-border oui-border-primary oui-bg-primary/[0.08]"
            : "oui-border oui-border-transparent hover:oui-border-line-12",
        !props.disabled && "oui-cursor-pointer",
      )}
      onClick={props.disabled ? undefined : props.onClick}
      onKeyDown={(e) => {
        if (props.disabled) return;
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          props.onClick();
        }
      }}
      aria-disabled={props.disabled}
      data-testid={`oui-testid-marginModeSwitch-option-${props.mode}`}
    >
      <Flex direction="column" gap={1} itemAlign="start" className="oui-w-full">
        <Text className="oui-text-sm oui-font-semibold" intensity={98}>
          {title}
        </Text>
        {props.mode === MarginMode.ISOLATED ? (
          <Text className="oui-text-xs oui-text-base-contrast-54">
            <Trans
              i18nKey="marginMode.isolatedMarginDescription"
              components={[
                <a
                  key="isolated-margin-doc"
                  href="https://paxeer-network.network/docs/introduction/trade-on-paxeer-network/perpetual-futures/isolated-margin"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="whitespace-nowrap oui-font-semibold oui-text-warning oui-underline oui-underline-offset-2 hover:oui-text-warning/90"
                  onClick={(e) => e.stopPropagation()}
                />,
              ]}
            />
          </Text>
        ) : (
          <Text className="oui-text-xs oui-text-base-contrast-54">
            {t("marginMode.crossMarginDescription")}
          </Text>
        )}
      </Flex>

      {props.isCurrent ? (
        <div
          className={cn(
            "oui-absolute -oui-end-px -oui-top-px",
            "oui-rounded-bl oui-rounded-tr",
            "oui-bg-primary oui-px-1 oui-py-0.5",
          )}
        >
          <Text className="oui-text-2xs oui-font-semibold oui-text-primary-contrast">
            {t("marginMode.current")}
          </Text>
        </div>
      ) : null}
    </div>
  );
};

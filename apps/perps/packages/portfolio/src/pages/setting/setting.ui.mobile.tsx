import { FC, SVGProps, useCallback, useRef, useState } from "react";
import { useTranslation } from "@paxeer-network/i18n";
import {
  Card,
  cn,
  Flex,
  Switch,
  Text,
  ChevronRightIcon,
} from "@paxeer-network/ui";
import { AuthGuardTooltip } from "@paxeer-network/ui-connector";
import { LanguageSwitcherWidget } from "@paxeer-network/ui-scaffold";
import { SoundRadioButton } from "./components/soundRadioButton";
import { ThemeSettingCard } from "./components/themeSettingCard";
import type { SettingScriptReturns } from "./setting.script";

type OrderPanelPosition = "left" | "right";

export const SettingMobile: FC<SettingScriptReturns> = (props) => {
  const { t } = useTranslation();
  const [open, setOpen] = useState<boolean>(false);
  const onLanguageChange = () => {
    setOpen(true);
  };

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const playPreview = useCallback((media?: string) => {
    if (!media) return;
    try {
      if (!audioRef.current) {
        audioRef.current = new Audio();
      }
      const audio = audioRef.current;
      audio.pause();
      audio.currentTime = 0;
      audio.src = media;
      void audio.play().catch(() => undefined);
    } catch {
      // ignore runtime audio errors
    }
  }, []);

  const renderItem = (position: OrderPanelPosition) => {
    const isSelected = props.orderPanelLayout === position;
    const handleClick = () => props.setOrderPanelLayout(position);
    const handleKeyDown = (e: React.KeyboardEvent) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        handleClick();
      }
    };
    return (
      <Flex
        key={position}
        direction="column"
        gapY={2}
        className="oui-group oui-flex-1 oui-cursor-pointer"
        onClick={handleClick}
        onKeyDown={handleKeyDown}
        role="button"
        tabIndex={0}
        aria-pressed={isSelected}
        aria-label={`Layout ${position}`}
      >
        <Flex
          direction="column"
          className={cn(
            "oui-h-40 oui-w-32 oui-shrink-0 oui-overflow-hidden oui-rounded-lg oui-border-2 oui-border-base-5 oui-bg-base-10 oui-p-1",
            "group-hover:oui-border-base-4",
            isSelected && "!oui-border-primary-light",
          )}
        >
          <Flex
            direction="row"
            itemAlign="stretch"
            className="oui-h-36 oui-shrink-0 oui-gap-1"
          >
            {position === "left" ? (
              <>
                <OrderEntryStripIcon />
                <EmptyBlockIcon />
              </>
            ) : (
              <>
                <EmptyBlockIcon />
                <OrderEntryStripIcon />
              </>
            )}
          </Flex>
          <div className="oui-min-h-1 oui-flex-1 oui-bg-base-10" />
        </Flex>
        <Text
          size="xs"
          intensity={54}
          className={cn(
            "oui-text-center oui-text-base-contrast-54 group-hover:oui-text-base-contrast-80",
            isSelected && "oui-text-base-contrast-80",
          )}
        >
          {position === "left"
            ? t("trading.layout.advanced.left")
            : t("trading.layout.advanced.right")}
        </Text>
      </Flex>
    );
  };

  return (
    <>
      <Flex mt={2} mx={1} px={4} intensity={900} r="base" itemAlign="center">
        <LanguageSwitcherWidget open={open} onOpenChange={setOpen} />
        <Flex
          className="oui-min-h-row-setting oui-cursor-pointer"
          itemAlign="center"
          width="100%"
          onClick={onLanguageChange}
        >
          <Text
            size="base"
            weight="semibold"
            intensity={80}
            className="oui-ms-2"
          >
            {t("languageSwitcher.language")}
          </Text>
          <ChevronRightIcon
            size={16}
            className="oui-ms-auto oui-text-base-contrast-36"
          />
        </Flex>
      </Flex>

      <Card
        // @ts-ignore
        title={
          <div className="oui-text-sm">
            {t("portfolio.setting.systemUpgrade")}
          </div>
        }
        id="portfolio-apikey-manager"
        className="oui-mx-1 oui-mt-2 oui-bg-base-9 oui-font-semibold"
        classNames={{ root: "oui-px-4 oui-py-4", content: "!oui-pt-3" }}
      >
        <Flex
          direction={"row"}
          gap={4}
          width={"100%"}
          itemAlign={"center"}
          pt={3}
          className="oui-min-h-row-setting oui-border-t oui-border-line-6 oui-font-semibold"
        >
          <Flex
            direction={"column"}
            itemAlign={"start"}
            className="oui-flex-1 !oui-grid oui-grid-cols-[1fr_auto] oui-gap-x-4 oui-gap-y-2 [&>*:last-child]:oui-col-start-2 [&>*:last-child]:oui-row-start-1 [&>*:last-child]:oui-row-span-2 [&>*:last-child]:oui-flex [&>*:last-child]:oui-self-center"
          >
            <Text intensity={80} size="base" weight="regular">
              {t("portfolio.setting.cancelOpenOrders")}
            </Text>
            <Text intensity={54} size="xs" className="oui-font-normal">
              {t("portfolio.setting.cancelOpenOrders.description")}
            </Text>
            <AuthGuardTooltip>
              <Switch
                className="oui-shrink-0"
                checked={props.maintenance_cancel_orders}
                onCheckedChange={(e) => {
                  props.setMaintainConfig(e);
                }}
                disabled={props.isSetting || !props.canTouch}
                data-testid="oui-testid-setting-switch-btn"
              />
            </AuthGuardTooltip>
          </Flex>
        </Flex>
      </Card>

      {props.showSounds && (
        <Card
          // @ts-ignore
          title={
            <div className="oui-text-sm">{t("portfolio.setting.feedback")}</div>
          }
          id="portfolio-sound-alert-setting"
          className="oui-mx-1 oui-mt-2 oui-bg-base-9 oui-font-semibold"
          classNames={{ root: "oui-px-4 oui-py-4", content: "!oui-pt-3" }}
        >
          <Flex
            direction={"row"}
            gap={4}
            width={"100%"}
            itemAlign={"center"}
            pt={3}
            className="oui-min-h-row-setting oui-border-t oui-border-line-6 oui-font-semibold"
          >
            <Flex
              direction={"column"}
              itemAlign={"start"}
              className="oui-flex-1 !oui-grid oui-grid-cols-[1fr_auto] oui-gap-x-4 oui-gap-y-2 [&>*:nth-child(2)]:oui-col-start-2 [&>*:nth-child(2)]:oui-row-start-1 [&>*:nth-child(2)]:oui-flex [&>*:nth-child(2)]:oui-self-center [&>*:nth-child(3)]:oui-col-span-2"
            >
              <Text intensity={80} size="base" weight="regular">
                {t("portfolio.setting.sounds")}
              </Text>
              <Switch
                className="oui-shrink-0"
                aria-label={t("portfolio.setting.sounds")}
                checked={props.soundOn}
                onCheckedChange={(e) => {
                  props.setSoundOn(e);
                }}
                data-testid="oui-testid-setting-sound-switch-btn"
              />

              {props.hasSoundOptions &&
                props.soundOptions?.length &&
                props.soundAlert && (
                  <Flex direction="row" gap={3} wrap="wrap">
                    {props.soundOptions.map((option) => {
                      const sel = props.selectedSoundValue === option.value;
                      return (
                        <SoundRadioButton
                          key={option.value}
                          sel={sel}
                          label={option.label}
                          onCheckChange={() => {
                            props.setSelectedSoundValue(option.value);
                            props.setSoundAlert(Boolean(option.media));
                            playPreview(option.media);
                          }}
                        />
                      );
                    })}
                  </Flex>
                )}
            </Flex>
          </Flex>

          {props.showHaptics && (
            <Flex
              direction={"row"}
              gap={4}
              width={"100%"}
              itemAlign={"center"}
              pt={3}
              className="oui-min-h-row-setting oui-border-t oui-border-line-6 oui-font-semibold"
            >
              <Text
                intensity={80}
                size="base"
                weight="regular"
                className="oui-flex-1"
              >
                {t("portfolio.setting.haptics")}
              </Text>
              <Switch
                className="oui-shrink-0"
                aria-label={t("portfolio.setting.haptics")}
                checked={props.hapticsOn}
                onCheckedChange={(e) => {
                  props.setHapticsOn(e);
                }}
                data-testid="oui-testid-setting-haptics-switch-btn"
              />
            </Flex>
          )}
        </Card>
      )}

      <ThemeSettingCard
        themes={props.themes}
        currentThemeId={props.currentThemeId}
        setCurrentThemeId={props.setCurrentThemeId}
        classNames={{
          card: "oui-mx-1 oui-mt-2 oui-bg-base-9 oui-font-semibold oui-p-4",
          content: "oui-pt-3",
        }}
      />

      <Card
        // @ts-ignore
        title={<div className="oui-text-sm">{t("trading.layout")}</div>}
        id="portfolio-order-panel-setting"
        className="oui-mx-1 oui-mt-2 oui-bg-base-9 oui-font-semibold"
        classNames={{ root: "oui-px-4 oui-py-4", content: "!oui-pt-3" }}
      >
        <Flex
          direction="row"
          gap={4}
          width="100%"
          itemAlign="center"
          pt={3}
          className="oui-min-h-row-setting oui-border-t oui-border-line-6 oui-font-semibold"
        >
          {renderItem("left")}
          {renderItem("right")}
        </Flex>
      </Card>
    </>
  );
};

const EmptyBlockIcon: FC<SVGProps<SVGSVGElement>> = (props) => (
  <svg
    width="50"
    height="80"
    viewBox="0 0 50 80"
    fill="currentColor"
    className="oui-fill-base-7"
    xmlns="http://www.w3.org/2000/svg"
    {...props}
  >
    <rect width="50" height="80" rx="2" />
  </svg>
);

const OrderEntryStripIcon: FC<SVGProps<SVGSVGElement>> = (props) => (
  <svg
    width="50"
    height="80"
    viewBox="0 0 50 80"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    {...props}
  >
    <rect width="50" height="80" rx="2" fill="rgb(var(--oui-color-base-7))" />
    <rect
      x="3"
      y="3"
      width="21"
      height="11"
      rx="2"
      fill="rgb(var(--oui-color-success-darken))"
    />
    <rect
      x="26"
      y="3"
      width="21"
      height="11"
      rx="2"
      fill="rgb(var(--oui-color-danger-darken))"
    />
    <rect
      x="3"
      y="69"
      width="44"
      height="8"
      rx="2"
      fill="rgb(var(--oui-color-success-darken))"
    />
  </svg>
);

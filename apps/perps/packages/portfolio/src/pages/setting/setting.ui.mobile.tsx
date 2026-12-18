import { FC, useCallback, useRef, useState } from "react";
import { useTranslation } from "@paxeer-network/i18n";
import {
  Card,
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

      {props.supportsMaintenance && (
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
      )}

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
    </>
  );
};

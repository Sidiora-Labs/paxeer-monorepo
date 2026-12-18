import { FC, useCallback, useRef } from "react";
import { useTranslation } from "@paxeer-network/i18n";
import { Card, Flex, Switch, Text } from "@paxeer-network/ui";
import { AuthGuardTooltip } from "@paxeer-network/ui-connector";
import { SoundRadioButton } from "./components/soundRadioButton";
import { ThemeSettingCard } from "./components/themeSettingCard";
import type { SettingScriptReturns } from "./setting.script";

export const SettingDesktop: FC<SettingScriptReturns> = (props) => {
  const { t } = useTranslation();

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
      // ignore play promise rejection (e.g. autoplay policy)
      void audio.play().catch(() => undefined);
    } catch {
      // ignore runtime audio errors
    }
  }, []);

  return (
    <>
      {props.supportsMaintenance && (
        <Card
          title={t("portfolio.setting.systemUpgrade")}
          id="portfolio-apikey-manager"
          className="oui-rounded oui-bg-base-9 oui-font-normal"
        >
          <Flex
            direction={"row"}
            gap={4}
            width={"100%"}
            itemAlign={"center"}
            className="oui-min-h-row-setting oui-border-t oui-border-line oui-py-2"
          >
            <Flex
              direction={"column"}
              itemAlign={"start"}
              gap={1}
              className="oui-min-w-0 oui-flex-1"
            >
              <Text intensity={98} size="sm" weight="semibold">
                {t("portfolio.setting.cancelOpenOrders")}
              </Text>
              <Text intensity={54} size="xs">
                {t("portfolio.setting.cancelOpenOrders.description")}
              </Text>
            </Flex>

            <AuthGuardTooltip align="end">
              <Switch
                checked={props.maintenance_cancel_orders}
                onCheckedChange={(e) => {
                  props.setMaintainConfig(e);
                }}
                disabled={props.isSetting || !props.canTouch}
                data-testid="oui-testid-setting-switch-btn"
              />
            </AuthGuardTooltip>
          </Flex>
        </Card>
      )}

      {props.showSounds && (
        <Card
          title={t("portfolio.setting.feedback")}
          id="portfolio-sound-alert-setting"
          className="oui-mt-3 oui-rounded oui-bg-base-9 oui-font-normal"
        >
          <Flex
            direction={"column"}
            gap={0}
            width={"100%"}
            itemAlign={"start"}
            className="oui-border-t oui-border-line [&>*:first-child]:oui-min-h-row-setting [&>*:first-child]:oui-py-2"
          >
            <Flex direction={"row"} gap={4} width={"100%"} itemAlign={"center"}>
              <Flex
                direction={"column"}
                itemAlign={"start"}
                gap={1}
                className="oui-min-w-0 oui-flex-1"
              >
                <Text intensity={98} size="sm" weight="semibold">
                  {t("portfolio.setting.sounds")}
                </Text>
                <Text intensity={54} size="xs">
                  {t("portfolio.setting.sounds.description")}
                </Text>
              </Flex>

              <Switch
                aria-label={t("portfolio.setting.sounds")}
                checked={props.soundOn}
                onCheckedChange={(checked) => props.setSoundOn(checked)}
                data-testid="oui-testid-setting-sound-switch-btn"
              />
            </Flex>

            {props.hasSoundOptions &&
              props.soundOptions?.length &&
              props.soundAlert && (
                <AuthGuardTooltip align="end">
                  <Flex
                    direction="row"
                    gap={2}
                    wrap="wrap"
                    className="oui-cursor-pointer oui-pb-2"
                  >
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
                </AuthGuardTooltip>
              )}
          </Flex>
        </Card>
      )}
      <ThemeSettingCard
        themes={props.themes}
        currentThemeId={props.currentThemeId}
        setCurrentThemeId={props.setCurrentThemeId}
        classNames={{
          card: "oui-mt-3 oui-rounded oui-bg-base-9 oui-font-normal",
          content: "oui-justify-end",
        }}
      />
    </>
  );
};

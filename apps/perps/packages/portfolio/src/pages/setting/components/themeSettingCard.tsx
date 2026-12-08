import { FC } from "react";
import { useTranslation } from "@paxeer-network/i18n";
import { Card, Flex, Select, Button, cn } from "@paxeer-network/ui";
import type { SettingScriptReturns } from "../setting.script";

type ThemeSettingCardProps = Pick<
  SettingScriptReturns,
  "themes" | "currentThemeId" | "setCurrentThemeId"
> & {
  classNames?: {
    card?: string;
    content?: string;
  };
};

export const ThemeSettingCard: FC<ThemeSettingCardProps> = (props) => {
  const { t } = useTranslation();

  const { themes, currentThemeId, setCurrentThemeId, classNames } = props;

  if (!themes || themes.length <= 1) {
    return null;
  }

  return (
    <Card
      title={t("portfolio.setting.theme")}
      id="portfolio-theme-setting"
      classNames={{ root: classNames?.card }}
    >
      <Flex
        direction={"row"}
        gap={4}
        width={"100%"}
        itemAlign={"center"}
        className={cn(
          "oui-min-h-row-setting oui-border-t oui-border-line oui-py-2",
          // Dark / Light pill switch: a 2px track around 32px pills (36 on
          // the phone), pills drop to 28px from 1024 so the track is 32.
          // The idle pill drops its outline and sits on the track; both
          // pills share one width.
          "[&>.oui-rounded-full]:oui-p-0.5 xl:[&_.oui-button]:oui-h-7 [&_.oui-button]:oui-min-w-20 [&_.oui-button.oui-border]:oui-border-transparent [&_.oui-button.oui-border]:oui-text-base-contrast-54 [&_.oui-button.oui-border:hover]:oui-bg-transparent [&_.oui-button.oui-border:hover]:oui-text-base-contrast",
          classNames?.content,
        )}
      >
        {themes.length === 2 ? (
          <Flex
            direction="row"
            itemAlign="center"
            gap={1}
            r="full"
            intensity={600}
          >
            {themes.map((theme) => (
              <Button
                variant={theme.id === currentThemeId ? "contained" : "outlined"}
                size="sm"
                key={theme.id}
                onClick={() => setCurrentThemeId?.(theme.id)}
              >
                {theme.displayName}
              </Button>
            ))}
          </Flex>
        ) : (
          <Flex>
            <Select.options
              value={currentThemeId}
              onValueChange={(value) => {
                setCurrentThemeId?.(value);
              }}
              options={themes.map((theme) => ({
                value: theme.id,
                label: theme.displayName,
              }))}
              size="sm"
              testid="oui-testid-setting-theme-select"
              classNames={{ trigger: "oui-min-w-24" }}
            />
          </Flex>
        )}
      </Flex>
    </Card>
  );
};

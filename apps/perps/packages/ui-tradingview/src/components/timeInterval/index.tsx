import React, { ReactNode, useMemo } from "react";
import { useTranslation, i18n } from "@paxeer-network/i18n";
import {
  Box,
  cn,
  DropdownMenuContent,
  DropdownMenuPortal,
  DropdownMenuRoot,
  DropdownMenuTrigger,
  Flex,
  Text,
  useScreen,
} from "@paxeer-network/ui";
import { CaretIcon } from "../../icons";

interface IProps {
  changeInterval: (interval: string) => void;
  interval: string;
}

const useMobileTimeIntervalMoreMap = () => {
  const { t } = useTranslation();
  const mobileTimeIntervalMoreMap = useMemo(() => {
    return [
      [
        {
          value: "3",
          label: t("tradingView.timeInterval.3m"),
        },
        {
          value: "5",
          label: t("tradingView.timeInterval.5m"),
        },

        {
          value: "30",
          label: t("tradingView.timeInterval.30m"),
        },

        {
          value: "120",
          label: t("tradingView.timeInterval.2h"),
        },
      ],
      [
        {
          value: "360",
          label: t("tradingView.timeInterval.6h"),
        },
        {
          value: "720",
          label: t("tradingView.timeInterval.12h"),
        },
        {
          value: "3D",
          label: t("tradingView.timeInterval.3d"),
        },
        {
          value: "1M",
          label: t("tradingView.timeInterval.1M"),
        },
      ],
    ];
  }, [t]);

  return { mobileTimeIntervalMoreMap };
};

export const TimeInterval: React.FC<IProps> = (props) => {
  const { isMobile } = useScreen();
  if (isMobile) {
    return <MobileTimeInterval {...props} />;
  }
  return <DesktopTimeInterval {...props} />;
};

const DesktopTimeInterval: React.FC<IProps> = (props) => {
  const { t } = useTranslation();
  const timeIntervalMap = useMemo(() => {
    return [
      {
        value: "1",
        label: t("tradingView.timeInterval.1m"),
      },
      {
        value: "3",
        label: t("tradingView.timeInterval.3m"),
      },
      {
        value: "5",
        label: t("tradingView.timeInterval.5m"),
      },
      {
        value: "15",
        label: t("tradingView.timeInterval.15m"),
      },
      {
        value: "30",
        label: t("tradingView.timeInterval.30m"),
      },

      {
        value: "60",
        label: t("tradingView.timeInterval.1h"),
      },

      {
        value: "240",
        label: t("tradingView.timeInterval.4h"),
      },

      {
        value: "720",
        label: t("tradingView.timeInterval.12h"),
      },
      {
        value: "1D",
        label: t("tradingView.timeInterval.1d"),
      },

      {
        value: "1W",
        label: t("tradingView.timeInterval.1w"),
      },
      {
        value: "1M",
        label: t("tradingView.timeInterval.1M"),
      },
    ];
  }, [t]);

  return (
    <div
      className={cn(
        "oui-flex oui-items-center oui-gap-1 oui-me-2 oui-text-xs oui-font-semibold oui-text-base-contrast-54",
        "oui-overflow-auto",
      )}
    >
      {timeIntervalMap.map((item) => (
        <div
          key={item.value}
          className={cn(
            "oui-flex oui-h-control-xs oui-cursor-pointer oui-items-center oui-rounded-full oui-px-2",
            "hover:oui-text-base-contrast",
            "oui-break-normal oui-whitespace-nowrap",
            props.interval === item.value &&
              "oui-bg-primary/[0.12] oui-text-primary hover:oui-text-primary",
          )}
          id={item.value}
          onClick={() => props.changeInterval(item.value)}
        >
          {item.label}
        </div>
      ))}
    </div>
  );
};

export const MobileTimeInterval: React.FC<IProps> = (props) => {
  const { t } = useTranslation();

  const mobileTimeIntervalDefaultMap = useMemo(() => {
    return [
      {
        value: "1",
        label: t("tradingView.timeInterval.1m"),
      },
      {
        value: "15",
        label: t("tradingView.timeInterval.15m"),
      },
      {
        value: "60",
        label: t("tradingView.timeInterval.1h"),
      },
      {
        value: "240",
        label: t("tradingView.timeInterval.4h"),
      },
      {
        value: "1D",
        label: t("tradingView.timeInterval.1d"),
      },

      {
        value: "1W",
        label: t("tradingView.timeInterval.1w"),
      },
    ];
  }, [t]);

  const { mobileTimeIntervalMoreMap } = useMobileTimeIntervalMoreMap();

  const currentIntervalIsInExpand = useMemo(() => {
    for (const row of mobileTimeIntervalMoreMap) {
      for (const item of row) {
        if (item.value === props.interval) {
          return item.label;
        }
      }
    }
    return null;
  }, [props.interval, mobileTimeIntervalMoreMap]);

  return (
    <Flex
      justify="start"
      itemAlign="center"
      gap={2}
      className={cn(
        "oui-text-sm oui-font-semibold oui-text-base-contrast-54",
        "oui-overflow-auto",
      )}
    >
      <div className="oui-flex oui-items-center oui-gap-2">
        {mobileTimeIntervalDefaultMap.map((item) => (
          <div
            className={cn(
              "oui-flex oui-h-9 oui-items-center oui-rounded-full oui-bg-base-6 oui-px-3",
              "oui-break-normal oui-whitespace-nowrap",
              props.interval === item.value &&
                "!oui-bg-primary/[0.12] oui-text-primary",
            )}
            key={item.value}
            onClick={() => props.changeInterval(item.value)}
          >
            {item.label}
          </div>
        ))}
      </div>
      <DropDownTimeInterval {...props}>
        {currentIntervalIsInExpand ? (
          <div className="oui-flex oui-h-9 oui-items-center oui-rounded-full oui-bg-primary/[0.12] oui-px-3 oui-text-primary">
            {currentIntervalIsInExpand}
          </div>
        ) : (
          <Text className="oui-break-normal oui-whitespace-nowrap">
            {t("tradingView.timeInterval.more")}
          </Text>
        )}
      </DropDownTimeInterval>
    </Flex>
  );
};

const DropDownTimeInterval: React.FC<React.PropsWithChildren<IProps>> = (
  props,
) => {
  const [open, setOpen] = React.useState(false);
  const { mobileTimeIntervalMoreMap } = useMobileTimeIntervalMoreMap();

  return (
    <DropdownMenuRoot open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <div className="oui-flex oui-h-9 oui-cursor-pointer oui-items-center oui-justify-start oui-gap-1 oui-rounded-full oui-bg-base-6 oui-px-3">
          {props.children}
          <CaretIcon
            className={cn(
              "oui-size-4",
              open && "oui-rotate-180 oui-text-base-contrast",
            )}
          />
        </div>
      </DropdownMenuTrigger>
      <DropdownMenuPortal>
        <DropdownMenuContent
          onCloseAutoFocus={(e) => e.preventDefault()}
          onClick={(e) => e.stopPropagation()}
          align="start"
          alignOffset={0}
          sideOffset={0}
          className={cn(
            "oui-markets-dropdown-menu-content oui-flex oui-w-screen oui-flex-col oui-bg-base-8 oui-px-0 oui-py-2",
          )}
        >
          {mobileTimeIntervalMoreMap.map((row, id) => (
            <div className="oui-flex oui-flex-col" key={id}>
              {row.map((item) => (
                <div
                  className={cn(
                    "oui-flex oui-h-16 oui-w-full oui-items-center oui-justify-start oui-rounded-none oui-px-4 oui-text-base oui-font-normal",
                    item.value === props.interval
                      ? "oui-bg-primary/[0.12] oui-text-primary"
                      : "oui-bg-transparent oui-text-base-contrast-54",
                  )}
                  key={item.value}
                  onClick={() => {
                    setOpen(false);
                    props.changeInterval(item.value);
                  }}
                >
                  <div>{item.label}</div>
                </div>
              ))}
            </div>
          ))}
        </DropdownMenuContent>
      </DropdownMenuPortal>
    </DropdownMenuRoot>
  );
};

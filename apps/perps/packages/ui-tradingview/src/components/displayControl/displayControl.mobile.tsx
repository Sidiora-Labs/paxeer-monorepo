import { useMemo, useState } from "react";
import { useTranslation } from "@paxeer-network/i18n";
import {
  DropdownMenuContent,
  DropdownMenuPortal,
  DropdownMenuRoot,
  DropdownMenuTrigger,
  cn,
} from "@paxeer-network/ui";
import {
  CaretIcon,
  DisplaySettingIcon,
  SelectedIcon,
  UnSelectIcon,
} from "../../icons";
import { DisplayControl, IProps } from "./common";

export const MobileDisplayControl: React.FC<IProps> = (props) => {
  const [open, setOpen] = useState(false);
  const { t } = useTranslation();

  const mobileDisplayControlMap = useMemo<DisplayControl[][]>(() => {
    return [
      [
        {
          label: t("common.position"),
          id: "position",
        },

        {
          label: t("tradingView.displayControl.limitOrders"),
          id: "limitOrders",
        },
      ],
      [
        {
          label: t("tradingView.displayControl.stopOrders"),
          id: "stopOrders",
        },
        {
          label: t("common.tpsl"),
          id: "tpsl",
        },
      ],
      [
        {
          label: t("tpsl.positionTpsl"),
          id: "positionTpsl",
        },
        {
          label: t("tradingView.displayControl.buySell"),
          id: "buySell",
        },
      ],
      [
        {
          label: t("orderEntry.orderType.trailingStop"),
          id: "trailingStop",
        },
        {
          label: t("tradingView.displayControl.liquidationPrice"),
          id: "liquidationPrice",
        },
      ],
    ];
  }, [t]);

  return (
    <DropdownMenuRoot open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <div
          className={cn(
            "oui-flex oui-h-toolbar oui-shrink-0 oui-items-center oui-justify-center oui-gap-1 oui-rounded-full oui-bg-base-6 oui-px-3 oui-text-sm oui-font-semibold oui-text-base-contrast-80",
            open && "oui-bg-base-5 oui-text-base-contrast",
          )}
        >
          <DisplaySettingIcon
            className={cn("oui-size-4", open && "oui-text-base-contrast")}
          />
          <CaretIcon
            className={cn(
              "oui-size-3",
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
            "oui-tradingview-display-control-dropdown-menu-content oui-flex oui-w-screen oui-flex-col oui-gap-0 oui-bg-base-8 oui-px-4 oui-py-2 oui-shadow-lg !oui-rounded-none",
          )}
        >
          {mobileDisplayControlMap.map((row, id) => (
            <div className="oui-flex oui-flex-col oui-gap-0" key={id}>
              {row.map((item, index) => {
                return (
                  <div
                    className={cn(
                      "oui-flex oui-h-row-setting oui-w-full oui-items-center oui-justify-between oui-gap-2",
                      "oui-border-b oui-border-line-6 oui-px-2 oui-text-sm oui-font-normal",
                      item.id && "oui-cursor-pointer",
                      (props.displayControlState[item.id] ?? true)
                        ? "oui-text-base-contrast"
                        : "oui-text-base-contrast-54",
                    )}
                    key={item.id || index}
                    onClick={() => {
                      if (!item.id) {
                        return;
                      }
                      props.changeDisplayControlState({
                        ...props.displayControlState,
                        [item.id]: !props.displayControlState[item.id],
                      });
                    }}
                  >
                    {item.id && (
                      <>
                        <div>{item.label}</div>
                        {(props.displayControlState[item.id] ?? true) ? (
                          <SelectedIcon className="oui-size-4 oui-text-base-contrast" />
                        ) : (
                          <UnSelectIcon className="oui-size-4" />
                        )}
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          ))}
        </DropdownMenuContent>
      </DropdownMenuPortal>
    </DropdownMenuRoot>
  );
};

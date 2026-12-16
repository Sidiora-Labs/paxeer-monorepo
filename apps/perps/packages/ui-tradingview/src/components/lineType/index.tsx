import React, { useMemo, useState } from "react";
import { useTranslation } from "@paxeer-network/i18n";
import {
  Box,
  cn,
  DropdownMenuContent,
  DropdownMenuPortal,
  DropdownMenuRoot,
  DropdownMenuTrigger,
  Flex,
  Text,
} from "@paxeer-network/ui";
import {
  AreaIcon,
  BarIcon,
  BaseLineIcon,
  CandlesIcon,
  HollowCandlesIcon,
  LineIcon,
} from "../../icons";

interface IProps {
  lineType: string;
  changeLineType: (type: string) => void;
}

const LineType: React.FC<IProps> = (props) => {
  const [open, setOpen] = useState(false);
  const { t } = useTranslation();
  const lineTypeList = useMemo(() => {
    return [
      {
        icon: <BarIcon fill="currentColor" className="oui-h-4 oui-w-4" />,
        label: t("tradingView.lineType.bars"),
        value: "0",
      },
      {
        icon: <CandlesIcon fill="currentColor" className="oui-h-4 oui-w-4" />,
        label: t("tradingView.lineType.candles"),
        value: "1",
      },
      {
        icon: (
          <HollowCandlesIcon fill="currentColor" className="oui-h-4 oui-w-4" />
        ),
        label: t("tradingView.lineType.hollowCandles"),
        value: "9",
      },
      {
        icon: <LineIcon fill="currentColor" className="oui-h-4 oui-w-4" />,
        label: t("tradingView.lineType.line"),
        value: "2",
      },
      {
        icon: <AreaIcon fill="currentColor" className="oui-h-4 oui-w-4" />,
        label: t("tradingView.lineType.area"),
        value: "3",
      },
      {
        icon: <BaseLineIcon fill="currentColor" className="oui-h-4 oui-w-4" />,
        label: t("tradingView.lineType.baseline"),
        value: "10",
      },
    ];
  }, [t]);

  const currentLineTypeIcon = useMemo(() => {
    const data = lineTypeList.find((item) => item.value === props.lineType);
    if (data) {
      return data.icon;
    }
    return lineTypeList[1].icon;
  }, [props.lineType]);

  return (
    <DropdownMenuRoot open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <Box
          className={cn(
            "oui-flex oui-h-control-xs oui-shrink-0 oui-cursor-pointer oui-items-center oui-justify-center oui-rounded-full oui-px-2 oui-text-base-contrast-54 hover:oui-bg-base-contrast-6 hover:oui-text-base-contrast",
            open && "oui-bg-base-contrast-6 oui-text-base-contrast",
          )}
        >
          {currentLineTypeIcon}
        </Box>
      </DropdownMenuTrigger>
      <DropdownMenuPortal>
        <DropdownMenuContent
          onCloseAutoFocus={(e) => e.preventDefault()}
          onClick={(e) => e.stopPropagation()}
          align="start"
          sideOffset={8}
          className="oui-bg-base-8"
        >
          <Flex
            direction="column"
            gap={1}
            px={2}
            py={1}
            width={240}
            justify="start"
            itemAlign="start"
          >
            {lineTypeList.map((item) => (
              <Flex
                key={item.value}
                justify={"start"}
                itemAlign={"center"}
                gap={2}
                className={cn(
                  "oui-h-control-sm oui-w-full oui-cursor-pointer oui-rounded oui-px-2 oui-text-base-contrast-54 hover:oui-bg-base-contrast-6 hover:oui-text-base-contrast",
                  props.lineType === item.value &&
                    "oui-bg-primary/[0.12] oui-text-primary hover:oui-text-primary",
                )}
                onClick={() => props.changeLineType(item.value)}
              >
                {item.icon}
                <Text className="oui-text-sm">{item.label}</Text>
              </Flex>
            ))}
          </Flex>
        </DropdownMenuContent>
      </DropdownMenuPortal>
    </DropdownMenuRoot>
  );
};

export default LineType;

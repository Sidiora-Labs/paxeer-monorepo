import React from "react";
import { useTranslation } from "@paxeer-network/i18n";
import {
  Box,
  CloseIcon,
  cn,
  Divider,
  DropdownMenuContent,
  DropdownMenuPortal,
  DropdownMenuRoot,
  DropdownMenuTrigger,
  Flex,
  Text,
} from "@paxeer-network/ui";
import {
  MarketLeftIcon,
  MarketTopIcon,
  MarketBottomIcon,
  MarketHideIcon,
} from "./icons";
import { OrderEntryIcon } from "./icons/OrderEntryIcon";

type LayoutPosition = "left" | "right";

// Local copy of market layout positions
type MarketLayoutPosition = "left" | "top" | "bottom" | "hide";

interface LayoutSwitchButtonProps {
  layout: LayoutPosition;
  markets: MarketLayoutPosition;
  onLayoutChange: (layout: LayoutPosition) => void;
  onMarketChange: (markets: MarketLayoutPosition) => void;
}

/**
 * Dropdown UI for switching between advanced left/right and markets left/top/bottom/hide.
 */
const LayoutSwitchButton: React.FC<LayoutSwitchButtonProps> = ({
  layout,
  markets,
  onLayoutChange,
  onMarketChange,
}) => {
  const { t } = useTranslation();
  const [open, setOpen] = React.useState(false);
  const [hoveredMarket, setHoveredMarket] =
    React.useState<MarketLayoutPosition | null>(null);

  const renderLayoutItem = (position: LayoutPosition) => (
    <Flex
      direction="column"
      gapY={2}
      onClick={() => {
        onLayoutChange(position);
        setOpen(false);
      }}
      className="oui-group"
    >
      <Flex
        justify={position === "right" ? "end" : "start"}
        className={cn(
          "oui-h-24 oui-w-36",
          "oui-rounded oui-bg-base-10",
          "oui-border-2 oui-border-base-5 group-hover:oui-border-primary-light",
          layout === position && "!oui-border-primary-light",
        )}
      >
        <Box p={1}>
          <OrderEntryIcon />
        </Box>
      </Flex>
      <Text
        size="xs"
        intensity={54}
        className={cn(
          "oui-text-base-contrast-54 group-hover:oui-text-base-contrast-80",
          layout === position && "oui-text-base-contrast-80",
        )}
      >
        {String(
          position === "right"
            ? t("trading.layout.advanced.right")
            : t("trading.layout.advanced.left"),
        )}
      </Text>
    </Flex>
  );

  const renderMarketItem = (position: MarketLayoutPosition) => {
    const isSelected = markets === position;
    const isHovered = hoveredMarket === position;

    const getLabel = () => {
      switch (position) {
        case "left":
          return t("trading.layout.markets.left");
        case "top":
          return t("trading.layout.markets.top");
        case "bottom":
          return t("trading.layout.markets.bottom");
        case "hide":
          return t("trading.layout.markets.hide");
        default:
          return t("trading.layout.markets.left");
      }
    };

    return (
      <Flex
        direction="column"
        gapY={2}
        onClick={() => {
          onMarketChange(position);
          setOpen(false);
        }}
        onMouseEnter={() => setHoveredMarket(position)}
        onMouseLeave={() => setHoveredMarket(null)}
        className="oui-group"
      >
        <Flex justify="center" className="oui-h-24 oui-w-36">
          {position === "left" && (
            <MarketLeftIcon isSelected={isSelected} isHovered={isHovered} />
          )}
          {position === "top" && (
            <MarketTopIcon isSelected={isSelected} isHovered={isHovered} />
          )}
          {position === "bottom" && (
            <MarketBottomIcon isSelected={isSelected} isHovered={isHovered} />
          )}
          {position === "hide" && (
            <MarketHideIcon isSelected={isSelected} isHovered={isHovered} />
          )}
        </Flex>
        <Text
          size="xs"
          intensity={54}
          className={cn(
            "oui-text-base-contrast-54 group-hover:oui-text-base-contrast-80",
            isSelected && "oui-text-base-contrast-80",
          )}
        >
          {String(getLabel())}
        </Text>
      </Flex>
    );
  };

  const content = (
    <>
      <Flex
        itemAlign="center"
        justify="between"
        mt={3}
        className="oui-mb-3 oui-w-full oui-px-5"
      >
        <Text size="sm" weight="semibold" intensity={98}>
          {t("trading.layout")}
        </Text>
        <CloseIcon
          size={16}
          className="oui-cursor-pointer oui-text-base-contrast-80"
          opacity={0.98}
          onClick={() => {
            setOpen(false);
          }}
        />
      </Flex>
      <Divider />
      <Flex direction="column" gapY={2} mt={4} px={5} itemAlign="start">
        <Text size="xs" weight="semibold" intensity={54}>
          {String(t("trading.layout.advanced"))}
        </Text>
        <Flex gapX={4}>
          {renderLayoutItem("left")}
          {renderLayoutItem("right")}
        </Flex>
      </Flex>
      <Flex direction="column" gapY={2} mt={4} px={5} pb={3} itemAlign="start">
        <Text size="xs" weight="semibold" intensity={54}>
          {String(t("trading.layout.markets"))}
        </Text>
        <Flex gapX={4}>
          {renderMarketItem("left")}
          {renderMarketItem("top")}
          {renderMarketItem("bottom")}
          {renderMarketItem("hide")}
        </Flex>
      </Flex>
    </>
  );

  return (
    <DropdownMenuRoot open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <Flex
          px={3}
          className={cn(
            "oui-rounded-full",
            "oui-h-control-sm",
            "oui-cursor-pointer oui-transition-colors",
            "oui-bg-base-6 hover:oui-bg-base-5",
            "oui-text-base-contrast-80 hover:oui-text-base-contrast",
          )}
          gapX={1}
          ml={3}
          justify="center"
          itemAlign="center"
        >
          <Text size="sm" weight="semibold">
            {t("trading.layout")}
          </Text>
        </Flex>
      </DropdownMenuTrigger>
      <DropdownMenuPortal>
        <DropdownMenuContent
          onCloseAutoFocus={(e) => e.preventDefault()}
          onClick={(e) => e.stopPropagation()}
          align="end"
          className={cn("oui-bg-base-8 oui-px-0 oui-py-2")}
        >
          {content}
        </DropdownMenuContent>
      </DropdownMenuPortal>
    </DropdownMenuRoot>
  );
};

/**
 * Symbol bar trailing control for layout switching.
 * Note: In the fixed layout approach, this component needs to be connected to
 * the layout state management (e.g., via context or props).
 * This is a simplified version that shows the UI but requires external state management.
 */
export const SymbolBarLayoutSwitcher: React.FC<{
  layout?: LayoutPosition;
  marketLayout?: MarketLayoutPosition;
  onLayoutChange?: (layout: LayoutPosition) => void;
  onMarketLayoutChange?: (markets: MarketLayoutPosition) => void;
}> = ({
  layout = "right",
  marketLayout = "left",
  onLayoutChange,
  onMarketLayoutChange,
}) => {
  if (!onLayoutChange || !onMarketLayoutChange) {
    // When no callbacks provided, don't render
    return <></>;
  }

  return (
    <LayoutSwitchButton
      layout={layout}
      markets={marketLayout}
      onLayoutChange={onLayoutChange}
      onMarketChange={onMarketLayoutChange}
    />
  );
};

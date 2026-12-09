import { tokenDisplayName } from "@paxeer-network/utils";
import React, { FC, ReactNode, useMemo } from "react";
import { useLocalStorage } from "@paxeer-network/hooks";
import { useTranslation } from "@paxeer-network/i18n";
import {
  Box,
  CaretDownIcon,
  CaretUpIcon,
  cn,
  Flex,
  Popover,
} from "@paxeer-network/ui";
import { optimizeSymbolDisplay } from "@paxeer-network/utils";
import {
  ORDERBOOK_COIN_TYPE_KEY,
  useOrderBookContext,
} from "../../base/orderBook/orderContext";

interface DesktopHeaderProps {
  quote: string;
  base: string;
}

const Option: React.FC<{
  item: string;
  base: string;
  onClick: React.MouseEventHandler<HTMLElement>;
}> = (props) => {
  const { item, base, onClick } = props;
  const { t } = useTranslation();
  const [coinType, setCoinType] = useLocalStorage(
    ORDERBOOK_COIN_TYPE_KEY,
    base,
  );

  const optimizedItem = useMemo(() => {
    return optimizeSymbolDisplay(tokenDisplayName(item));
  }, [item]);

  return (
    <Flex
      justify="between"
      itemAlign="center"
      className={cn(
        "oui-w-full oui-px-2 oui-py-1",
        "oui-cursor-pointer",
        "oui-text-xs",
        "oui-text-base-contrast-54",
        "hover:oui-bg-base-6",
        "oui-rounded-sm",
        "oui-transition-all",
        coinType === item && "oui-bg-base-5",
      )}
      onClick={(e) => {
        setCoinType(item);
        onClick(e);
      }}
    >
      <div className="oui-overflow-hidden oui-text-ellipsis ">{`${t("common.total")}(${optimizedItem})`}</div>
      <div
        className={cn(
          "oui-transition-all",
          "oui-w-1",
          "oui-h-1",
          "oui-rounded-full",
          "oui-bg-gradient-to-r",
          coinType === item &&
            "oui-from-[rgb(var(--oui-gradient-brand-start))] oui-to-[rgb(var(--oui-gradient-brand-end))]",
        )}
      />
    </Flex>
  );
};

export const DesktopHeader: FC<DesktopHeaderProps> = (props) => {
  const { base, quote = "USDC" } = props;
  const { showTotal } = useOrderBookContext();
  const { t } = useTranslation();
  const [popoverOpen, setOpen] = React.useState<boolean>(false);
  const [coinType] = useLocalStorage(ORDERBOOK_COIN_TYPE_KEY, base);
  const TriggerIcon = popoverOpen ? CaretUpIcon : CaretDownIcon;
  const optimizedBase = useMemo(() => {
    return optimizeSymbolDisplay(base);
  }, [base]);
  const optimizedCoinType = useMemo(() => {
    return optimizeSymbolDisplay(tokenDisplayName(coinType));
  }, [coinType]);
  return (
    <Flex
      pl={3}
      justify={"between"}
      className="oui-h-control-xs oui-shrink-0 oui-items-center"
    >
      <Flex
        gap={1}
        className={cn("oui-basis-7/12", showTotal && "oui-basis-1/2")}
      >
        <Box width={"100%"}>
          <Title
            id="oui-order-book-header-price"
            className="oui-orderBook-header-price"
          >
            {`${t("common.price")}(${tokenDisplayName(quote)})`}
          </Title>
        </Box>
        <Box width={"100%"}>
          <Title
            justifyEnd
            id="oui-order-book-header-qty"
            className="oui-orderBook-header-qty"
          >
            {`${t("common.qty")}(${optimizedBase})`}
          </Title>
        </Box>
      </Flex>
      <Flex
        gap={1}
        pr={3}
        className={cn(
          "oui-basis-5/12 max-[1439px]:[.oui-layout-grid-item_&]:oui-pr-1",
          showTotal && "oui-basis-1/2",
        )}
      >
        {showTotal ? (
          <>
            <Box className="oui-min-w-0" width={"100%"}>
              <Title
                id="oui-order-book-header-total-quote"
                className="oui-orderBook-header-total-quote"
                justifyEnd
              >
                {`${t("common.total")}(${optimizedBase})`}
              </Title>
            </Box>
            <Box className="oui-min-w-0" width={"100%"}>
              <Title
                id="oui-order-book-header-total-base"
                className="oui-orderBook-header-total-base"
                justifyEnd
              >
                {`${t("common.total")}(${tokenDisplayName(quote)})`}
              </Title>
            </Box>
          </>
        ) : (
          <Box width={"100%"}>
            <Popover
              open={popoverOpen}
              onOpenChange={setOpen}
              contentProps={{ className: cn("oui-w-28 oui-p-1") }}
              content={
                <Flex
                  direction="column"
                  itemAlign="start"
                  className={cn("oui-w-full oui-gap-0.5")}
                >
                  {[base, quote].map((item) => {
                    return (
                      <Option
                        key={`type-${item}`}
                        item={item}
                        base={base}
                        onClick={() => setOpen(false)}
                      />
                    );
                  })}
                </Flex>
              }
            >
              <Flex
                justify="end"
                itemAlign="center"
                className="oui-cursor-pointer oui-select-none oui-text-base-contrast-54 oui-transition-colors hover:oui-text-base-contrast"
              >
                <Title
                  id="oui-order-book-header-total-base"
                  className="oui-orderBook-header-total-base oui-text-inherit"
                  justifyEnd
                >
                  {`${t("common.total")}(${optimizedCoinType})`}
                </Title>
                <TriggerIcon color="inherit" className="oui-size-3" />
              </Flex>
            </Popover>
          </Box>
        )}
      </Flex>
    </Flex>
  );
};

const Title: FC<{
  justifyEnd?: boolean;
  id?: string;
  children: ReactNode;
  className?: string;
}> = (props) => {
  const { children, className, justifyEnd = false } = props;
  return (
    <Flex
      id={props.id}
      className={cn(
        className,
        // Column heads: micro labels (11/16, 600, 54%), centred in 24.
        "oui-micro oui-items-center oui-whitespace-nowrap max-[1439px]:[.oui-layout-grid-item_&]:oui-tracking-normal",
        justifyEnd && "oui-justify-end",
      )}
    >
      {children}
    </Flex>
  );
};

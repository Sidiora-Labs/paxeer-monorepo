import { useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "@paxeer-network/i18n";
import { MarginMode, OrderSide, OrderType } from "@paxeer-network/types";
import {
  Button,
  cn,
  cue,
  injectable,
  Select,
  Text,
  ThrottledButton,
  useScreen,
} from "@paxeer-network/ui";
import { AuthGuard } from "@paxeer-network/ui-connector";
import { AssetInfo } from "./assetInfo";
import { Available } from "./available";
import { OrderTypeSelect } from "./orderTypeSelect";
import { QuantitySlider } from "./quantitySlider";

/** One entry in the order-type dropdown. */
export type OrderTypeOption = { value: string; label: string };

/** Props for the Advanced order-type dropdown interceptor target. */
export type OrderTypeAdvancedSelectProps = {
  items: OrderTypeOption[];
  /** Current selection: a real OrderType value, or a custom-type id. */
  value: string;
  placeholder: string;
  disabled?: boolean;
  onValueChange: (value: string) => void;
};

/** Props for the mobile order-type dropdown interceptor target. */
export type MobileTypeSelectProps = {
  items: OrderTypeOption[];
  /** Current selection: a real OrderType value, or a custom-type id. */
  value: string;
  disabled?: boolean;
  onValueChange: (value: string) => void;
};

/** Props exposed for plugin interceptors targeting OrderType tabs area. */
export type OrderEntryTypeTabsProps = {
  type: OrderType;
  side: OrderSide;
  canTrade: boolean;
  onChange: (type: OrderType) => void;
  marketOrderDisabled?: boolean;
  marketOrderDisabledTooltip?: string;
  /** Active custom order-type id (null for a real OrderType). */
  selectedExtraId?: string | null;
  onExtraSelect?: (id: string | null) => void;
};

/** Props exposed for plugin interceptors targeting Buy/Sell switch area. */
export type OrderEntryBuySellSwitchProps = {
  side: OrderSide;
  canTrade: boolean;
  onSideChange: (side: OrderSide) => void;
  /** Active custom order-type id; a plugin can intercept to hide Buy/Sell for its own type. */
  selectedCustomTypeId?: string | null;
};

/** Props for the order-entry form-body interceptor target. */
export type OrderEntryBodyProps = {
  symbol: string;
  side: OrderSide;
  selectedCustomTypeId?: string | null;
  children?: ReactNode;
};

/** Props exposed for plugin interceptors targeting Available balance row. */
export type OrderEntryAvailableProps = {
  currentLtv: number;
  canTrade: boolean;
  quote?: string;
  freeCollateral: number;
  marginMode?: MarginMode;
};

/** Props exposed for plugin interceptors targeting quantity slider area. */
export type OrderEntryQuantitySliderProps = {
  canTrade: boolean;
  side: OrderSide;
  order_quantity?: string;
  maxQty: number;
};

/** Props exposed for plugin interceptors targeting submit+asset-info section. */
export type OrderEntrySubmitSectionProps = {
  buttonLabel: string;
  side: OrderSide;
  canTrade: boolean;
  isMutating: boolean;
  onSubmit: () => void;
  assetInfo: {
    canTrade: boolean;
    quote: string;
    estLiqPrice: number | null;
    estLiqPriceDistance: number | null;
    estLeverage: number | null;
    currentLeverage: number | null;
    slippage: string;
    dp: number;
    setSlippage: (slippage: string) => void;
    estSlippage: number | null;
    orderType: OrderType;
    disableFeatures?: ("slippageSetting" | "feesInfo")[];
    symbol: string;
    side: OrderSide;
  };
};

/** Default renderer for the Advanced order-type dropdown. */
const OrderTypeAdvancedSelect = (props: OrderTypeAdvancedSelectProps) => (
  <Select.options
    testid="oui-testid-orderEntry-orderType-advanced-select"
    currentValue={props.value}
    value={props.value}
    options={props.items}
    onValueChange={(v: string) => props.onValueChange(v)}
    placeholder={props.placeholder}
    disabled={props.disabled}
    contentProps={{ className: "" }}
    classNames={{
      trigger: "",
    }}
    valueFormatter={(value, option) => {
      const item = props.items.find((i) => i.value === value);
      return (
        <Text className="oui-text-inherit">
          {item ? item.label : option.placeholder}
        </Text>
      );
    }}
    variant="contained"
    size="sm"
  />
);

export const OrderTypeAdvancedSelectInjectabled =
  injectable<OrderTypeAdvancedSelectProps>(
    OrderTypeAdvancedSelect,
    "Trading.OrderEntry.AdvancedSelect",
  );

/** Default renderer for the mobile order-type dropdown. */
const MobileTypeSelect = (props: MobileTypeSelectProps) => (
  <Select.options
    testid="oui-testid-orderEntry-orderType-button"
    currentValue={props.value}
    value={props.value}
    options={props.items}
    onValueChange={(v: string) => props.onValueChange(v)}
    disabled={props.disabled}
    contentProps={{
      className: cn("oui-orderEntry-orderTypeSelect-content"),
    }}
    classNames={{
      trigger: cn("oui-orderEntry-orderTypeSelect-btn"),
    }}
    valueFormatter={(value, option) => {
      const item = props.items.find((i) => i.value === value);
      return (
        <Text size="base" weight="regular" className="oui-text-base-contrast">
          {item ? item.label : option.placeholder}
        </Text>
      );
    }}
    size="md"
  />
);

export const OrderTypeMobileSelectInjectabled =
  injectable<MobileTypeSelectProps>(
    MobileTypeSelect,
    "Trading.OrderEntry.MobileTypeSelect",
  );

/** Wraps the order-entry form body; default renders children unchanged. */
export const OrderEntryBodyInjectabled = injectable<OrderEntryBodyProps>(
  (props: OrderEntryBodyProps) => <>{props.children}</>,
  "Trading.OrderEntry.Body",
);

export const OrderEntryTypeTabsInjectabled =
  injectable<OrderEntryTypeTabsProps>((props: OrderEntryTypeTabsProps) => {
    return (
      <div className="oui-w-full">
        <OrderTypeSelect
          type={props.type}
          side={props.side}
          canTrade={props.canTrade}
          onChange={props.onChange}
          marketOrderDisabled={props.marketOrderDisabled}
          marketOrderDisabledTooltip={props.marketOrderDisabledTooltip}
          selectedExtraId={props.selectedExtraId}
          onExtraSelect={props.onExtraSelect}
        />
      </div>
    );
  }, "Trading.OrderEntry.TypeTabs");

export const OrderEntryBuySellSwitchInjectabled =
  injectable<OrderEntryBuySellSwitchProps>(
    (props: OrderEntryBuySellSwitchProps) => {
      const { t } = useTranslation();
      return (
        <div
          className={cn(
            "oui-orderEntry-side",
            "oui-grid oui-w-full oui-flex-1 oui-gap-x-2 xl:oui-flex",
            "oui-grid-cols-2",
          )}
        >
          <Button
            onClick={() => {
              if (props.side !== OrderSide.BUY) cue("side-change");
              props.onSideChange(OrderSide.BUY);
            }}
            size={"md"}
            color={"buy"}
            fullWidth
            data-type={OrderSide.BUY}
            className={cn(
              "oui-orderEntry-side-buy-btn",
              props.side === OrderSide.BUY
                ? "oui-bg-trade-profit oui-text-trade-profit-contrast"
                : "oui-border oui-border-line-16 oui-bg-transparent oui-text-base-contrast-54 hover:oui-bg-base-4/20 active:oui-bg-base-4/70",
            )}
            data-testid="oui-testid-orderEntry-side-buy-button"
          >
            {t("common.buy")}
          </Button>
          <Button
            onClick={() => {
              if (props.side !== OrderSide.SELL) cue("side-change");
              props.onSideChange(OrderSide.SELL);
            }}
            data-type={OrderSide.SELL}
            fullWidth
            size={"md"}
            color={"sell"}
            className={cn(
              "oui-orderEntry-side-sell-btn",
              props.side === OrderSide.SELL
                ? "oui-bg-trade-loss oui-text-trade-loss-contrast"
                : "oui-border oui-border-line-16 oui-bg-transparent oui-text-base-contrast-54 hover:oui-bg-base-4/20 active:oui-bg-base-4/70",
            )}
            data-testid="oui-testid-orderEntry-side-sell-button"
          >
            {t("common.sell")}
          </Button>
        </div>
      );
    },
    "Trading.OrderEntry.BuySellSwitch",
  );

export const OrderEntryAvailableInjectabled =
  injectable<OrderEntryAvailableProps>((props: OrderEntryAvailableProps) => {
    return (
      <Available
        currentLtv={props.currentLtv}
        canTrade={props.canTrade}
        quote={props.quote}
        freeCollateral={props.freeCollateral}
        marginMode={props.marginMode}
      />
    );
  }, "Trading.OrderEntry.Available");

export const OrderEntryQuantitySliderInjectabled =
  injectable<OrderEntryQuantitySliderProps>(
    (props: OrderEntryQuantitySliderProps) => {
      return (
        <QuantitySlider
          canTrade={props.canTrade}
          side={props.side}
          order_quantity={props.order_quantity}
          maxQty={props.maxQty}
        />
      );
    },
    "Trading.OrderEntry.QuantitySlider",
  );

export const OrderEntrySubmitSectionInjectabled =
  injectable<OrderEntrySubmitSectionProps>(
    (props: OrderEntrySubmitSectionProps) => {
      const { isMobile } = useScreen();
      const [slow, setSlow] = useState(false);
      const [walletRequested, setWalletRequested] = useState(false);
      useEffect(() => {
        if (!props.isMutating) {
          setSlow(false);
          setWalletRequested(false);
          return;
        }
        const onWalletRequested = () => setWalletRequested(true);
        window.addEventListener(
          "paxeer-network:wallet-requested",
          onWalletRequested,
        );
        const timer = setTimeout(() => setSlow(true), 4_000);
        return () => {
          clearTimeout(timer);
          window.removeEventListener(
            "paxeer-network:wallet-requested",
            onWalletRequested,
          );
        };
      }, [props.isMutating]);
      const { t } = useTranslation();
      return (
        <>
          {props.isMutating && !walletRequested && (
            <Text
              role="status"
              className="oui-text-xs oui-text-base-contrast-54"
            >
              {slow
                ? t("orderEntry.networkSlow")
                : t("orderEntry.networkWaiting")}
            </Text>
          )}
          {isMobile && !props.canTrade ? (
            <AuthGuard buttonProps={{ fullWidth: true, size: "lg" }} />
          ) : (
            <ThrottledButton
              fullWidth
              size={"lg"}
              color={"buy"}
              id={"order-entry-submit-button"}
              data-type={OrderSide.BUY}
              className={cn(
                "oui-orderEntry-submit-btn",
                props.side === OrderSide.BUY
                  ? "paxeer-network-order-entry-submit-button-buy"
                  : "paxeer-network-order-entry-submit-button-sell oui-bg-trade-loss oui-text-trade-loss-contrast hover:oui-bg-danger/80 active:oui-bg-danger/70",
              )}
              onClick={props.onSubmit}
              loading={props.isMutating}
              disabled={!props.canTrade}
            >
              {props.buttonLabel}
            </ThrottledButton>
          )}

          {/* Asset info */}
          <AssetInfo
            canTrade={props.assetInfo.canTrade}
            quote={props.assetInfo.quote}
            estLiqPrice={props.assetInfo.estLiqPrice}
            estLiqPriceDistance={props.assetInfo.estLiqPriceDistance}
            estLeverage={props.assetInfo.estLeverage}
            currentLeverage={props.assetInfo.currentLeverage}
            slippage={props.assetInfo.slippage}
            dp={props.assetInfo.dp}
            setSlippage={props.assetInfo.setSlippage}
            estSlippage={props.assetInfo.estSlippage}
            orderType={props.assetInfo.orderType}
            disableFeatures={props.assetInfo.disableFeatures}
            symbol={props.assetInfo.symbol}
            side={props.assetInfo.side}
          />
        </>
      );
    },
    "Trading.OrderEntry.SubmitSection",
  );

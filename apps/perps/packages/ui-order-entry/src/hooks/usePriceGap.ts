import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useObservedBookPrice } from "@paxeer-network/paxeer-backend/hooks/perps/useSidPaxMarketStream";
import { toNativeSymbol } from "@paxeer-network/paxeer-backend/nativeMetadata";
import {
  getNativeSnapshot,
  subscribeNativeSnapshot,
} from "@paxeer-network/paxeer-backend/runtime";
import {
  OrderSide,
  OrderType,
  type PaxeerNetworkOrder,
} from "@paxeer-network/types";
import { Decimal } from "@paxeer-network/utils";
import type { LimitPriceWarning } from "../components/dialog/limitPriceWarningRules";

export const MIN_PRESS_INTERVAL = 600;
const CONSENT_MS = 15_000;

function distance(price: number | undefined, index: number) {
  if (!price || price <= 0 || !Number.isFinite(price)) return null;
  const difference = new Decimal(price).minus(index);
  return {
    above: difference.isPositive(),
    size: difference.abs().times(100).div(index),
  };
}

function selectGap(
  best: number | undefined,
  mark: number | undefined,
  index: number,
  visible: boolean,
) {
  if (!Number.isFinite(index) || index <= 0) return null;
  const bookGap = distance(best, index);
  if (bookGap?.size.gt(1)) return bookGap;
  const markGap = distance(mark, index);
  if (markGap?.size.gt(1)) return markGap;
  if (!visible) return null;
  if (bookGap?.size.gte(0.9)) return bookGap;
  return markGap?.size.gte(0.9) ? markGap : null;
}

export function usePriceGap(
  symbol: string,
  side: OrderSide,
  limitWarning: LimitPriceWarning | null,
  initiallyVisible = false,
) {
  const native = toNativeSymbol(symbol);
  const readMarket = () =>
    getNativeSnapshot().markets.find((row) => row.symbol === native);
  const market = useSyncExternalStore(
    subscribeNativeSnapshot,
    readMarket,
    readMarket,
  );
  const best = useObservedBookPrice(
    native,
    side === OrderSide.BUY ? "asks" : "bids",
  );
  const key = symbol + ":" + side;
  const visibleFor = useRef(initiallyVisible ? key : null);
  const [, refresh] = useState(0);
  const suppressed =
    limitWarning?.far || limitWarning?.crossing || limitWarning?.unavailable;
  const receivedAt: number | null = market?.price_updated_at;
  const expires = receivedAt == null ? 0 : receivedAt + 60_001;
  const gap =
    !suppressed && Number.isFinite(expires) && Date.now() < expires
      ? selectGap(
          best,
          market.mark_price,
          market.index_price,
          visibleFor.current === key,
        )
      : null;
  const visible = !!gap;
  useEffect(() => {
    visibleFor.current = visible ? key : null;
    if (!visible) return;
    const timer = setTimeout(
      () => refresh((n) => n + 1),
      Math.max(0, expires - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [visible, key, expires]);

  return (
    gap && {
      ...gap,
      percent: gap.size.toFixed(1, Decimal.ROUND_UP),
      adverse: gap.above === (side === OrderSide.BUY),
      expires,
    }
  );
}

export type PriceGap = NonNullable<ReturnType<typeof usePriceGap>>;

export function useGapConsent(
  order: Partial<PaxeerNetworkOrder>,
  gap: PriceGap | null,
  needConfirm: boolean,
  position: number,
) {
  const [press, setPress] = useState<{
    key: string;
    at: number;
    size: Decimal;
  } | null>(null);
  const closesPosition =
    (order.side === OrderSide.BUY ? position < 0 : position > 0) &&
    Number(order.order_quantity) <= Math.abs(position);
  const required =
    order.order_type === OrderType.MARKET &&
    !order.reduce_only &&
    !closesPosition &&
    gap?.adverse;
  const key = required
    ? JSON.stringify([
        order.symbol,
        order.side,
        order.order_quantity,
        order.total,
        order.order_type_ext,
      ])
    : "";
  const armed =
    press &&
    required &&
    !needConfirm &&
    press.key === key &&
    gap.size.minus(press.size).lt(0.5) &&
    Date.now() - press.at < CONSENT_MS;
  if (press && !armed) setPress(null);

  useEffect(() => {
    if (!press) return;
    const timeout = setTimeout(
      () => setPress(null),
      Math.max(0, press.at + CONSENT_MS - Date.now()),
    );
    return () => clearTimeout(timeout);
  }, [press]);

  function allowPress() {
    const now = Date.now();
    if (!required || needConfirm || now >= gap.expires) return true;
    if (!armed || !press || now - press.at >= CONSENT_MS) {
      setPress({ key, at: now, size: gap.size });
      return false;
    }
    if (now - press.at < MIN_PRESS_INTERVAL) return false;
    setPress(null);
    return true;
  }

  return { armed: !!armed, allowPress, required };
}

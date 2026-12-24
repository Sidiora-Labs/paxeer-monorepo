import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { useEventEmitter, useLocalStorage } from "@paxeer-network/hooks";
import { useTranslation } from "@paxeer-network/i18n";
import { OrderSide } from "@paxeer-network/types";
import { Button, cn, SimpleSheet } from "@paxeer-network/ui";
import { OrderEntryWidget } from "@paxeer-network/ui-order-entry";
import { formatSymbol } from "@paxeer-network/utils";
import type { OrderBookAndEntryState } from "./orderBookAndEntry.script";

import { BalanceWidget } from "../bottomNavBar/balance";

/** Side the order form keeps in local storage (written by the form itself). */
const ORDER_SIDE_KEY = "paxeer-network-order-entry-order-side";

const SIDE_BUTTON_TESTID: Record<OrderSide, string> = {
  [OrderSide.BUY]: "oui-testid-orderEntry-side-buy-button",
  [OrderSide.SELL]: "oui-testid-orderEntry-side-sell-button",
};

/**
 * Phone order step. The order form is mounted once for the page's lifetime,
 * rendered into one detached node; while the sheet is open that node sits in
 * the sheet's body, otherwise in a hidden holder in the page. The form keeps
 * its state (side, type, price, quantity, leverage) and its event
 * subscriptions across closing and reopening, because it never unmounts.
 */
export const OrderBookAndEntry: React.FC<
  OrderBookAndEntryState & { className?: string }
> = (props) => {
  const { t } = useTranslation();
  const ee = useEventEmitter();
  const [open, setOpen] = useState(false);
  const [side] = useLocalStorage<OrderSide>(ORDER_SIDE_KEY, OrderSide.BUY);

  const [formNode] = useState<HTMLDivElement | null>(() =>
    typeof document === "undefined" ? null : document.createElement("div"),
  );
  const parkRef = useRef<HTMLDivElement | null>(null);

  const park = useCallback(
    (el: HTMLDivElement | null) => {
      parkRef.current = el;
      if (el && formNode && !formNode.parentNode) {
        el.appendChild(formNode);
      }
    },
    [formNode],
  );

  const dock = useCallback(
    (el: HTMLDivElement | null) => {
      if (!formNode) return;
      if (el) {
        el.appendChild(formNode);
      } else {
        parkRef.current?.appendChild(formNode);
      }
    },
    [formNode],
  );

  // Buy / Sell: select the side with the form's own side control, then open.
  const openWithSide = (next: OrderSide) => {
    formNode
      ?.querySelector<HTMLButtonElement>(
        `[data-testid="${SIDE_BUTTON_TESTID[next]}"]`,
      )
      ?.click();
    setOpen(true);
  };

  // A tap on a book row sets the price through the existing event (the form
  // subscribes to it); the step opens with it.
  useEffect(() => {
    const onBookItem = () => setOpen(true);
    ee.on("orderbook:item:click", onBookItem);
    return () => {
      ee.off("orderbook:item:click", onBookItem);
    };
  }, [ee]);

  useEffect(() => {
    const closeAfterSuccess = () => setOpen(false);
    ee.on("order-entry:success", closeAfterSuccess);
    return () => {
      ee.off("order-entry:success", closeAfterSuccess);
    };
  }, [ee]);

  // Taps inside the form, or in a menu or dialog it opened, stay inside the step.
  const keepInside = (event: Event) => {
    const target = event.target as Node | null;
    if (!target) return;
    if (formNode?.contains(target)) {
      event.preventDefault();
      return;
    }
    if (
      target instanceof Element &&
      target.closest(
        '[data-radix-popper-content-wrapper],[role="dialog"],[role="alertdialog"],[role="listbox"],[role="menu"]',
      )
    ) {
      event.preventDefault();
    }
  };

  // The pinned bar sits on the bottom navigation; its in-flow spacer keeps the
  // end of the page clear of it. Both heights are read at run time. The bar
  // takes the viewport's width, like the navigation under it.
  const barRef = useRef<HTMLDivElement>(null);
  const [navHeight, setNavHeight] = useState(0);
  const [barHeight, setBarHeight] = useState(0);
  useLayoutEffect(() => {
    const nav = document.querySelector<HTMLElement>(".oui-scaffold-bottomNav");
    const bar = barRef.current;
    const measure = () => {
      setNavHeight(nav?.offsetHeight ?? 0);
      setBarHeight(bar?.offsetHeight ?? 0);
    };
    measure();
    const observer = new ResizeObserver(measure);
    if (nav) observer.observe(nav);
    if (bar) observer.observe(bar);
    return () => observer.disconnect();
  }, []);

  const sideLabel =
    side === OrderSide.SELL ? t("common.sell") : t("common.buy");
  const title = `${sideLabel} ${formatSymbol(props.symbol, "base")}`;

  return (
    <div
      className={cn(
        "oui-trading-orderBookAndEntry oui-w-full",
        props.className,
      )}
    >
      <div ref={park} className="oui-hidden" />
      {formNode
        ? createPortal(<OrderEntryWidget symbol={props.symbol} />, formNode)
        : null}

      <SimpleSheet
        open={open}
        onOpenChange={setOpen}
        title={title}
        classNames={{
          content: "oui-max-h-[85dvh] oui-overflow-y-auto",
        }}
        contentProps={{
          onPointerDownOutside: keepInside,
          onInteractOutside: keepInside,
        }}
      >
        <div ref={dock} />
      </SimpleSheet>

      <div aria-hidden style={{ height: barHeight }} />
      <div
        ref={barRef}
        className="oui-trading-mobile-actions oui-fixed oui-start-0 oui-z-10 oui-w-screen oui-bg-base-10 oui-px-4 oui-pb-2 oui-pt-2"
        style={{ bottom: navHeight }}
      >
        <div className="oui-grid oui-grid-cols-2 oui-gap-2">
          <Button
            color="buy"
            size="lg"
            fullWidth
            className="oui-h-11"
            onClick={() => openWithSide(OrderSide.BUY)}
          >
            {t("common.buy")}
          </Button>
          <Button
            color="sell"
            size="lg"
            fullWidth
            className="oui-h-11"
            onClick={() => openWithSide(OrderSide.SELL)}
          >
            {t("common.sell")}
          </Button>
        </div>
        <BalanceWidget />
      </div>
    </div>
  );
};

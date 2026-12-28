import { formatUnits, parseUnits, type Address } from "viem";
import { FundingNotice, type Terms } from "./nativeFunding";
import { OpeningNotice } from "./openingNotice";
import {
  useMarketPause,
  canReduceAtLimit,
  isLimitReduction,
} from "@paxeer-network/paxeer-backend/marketPause";
import { errorMessageForDisplay } from "@paxeer-network/paxeer-backend/core/errors/classify";
import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  ERROR_MSG_CODES,
  OrderValidationResult,
  USDCBorrowLimitExceededError,
  useLocalStorage,
  useMemoizedFn,
  useOrderSlippage,
  usePaxeerNetworkContext,
  useEventEmitter,
  utils,
} from "@paxeer-network/hooks";
import { useTranslation } from "@paxeer-network/i18n";
import { useOrderEntryFormErrorMsg } from "@paxeer-network/react-app";
import {
  PaxeerNetworkOrder,
  OrderSide,
  OrderType,
  PositionType,
} from "@paxeer-network/types";
import {
  Box,
  cn,
  cue,
  Divider,
  Flex,
  modal,
  setSound,
  SimpleSheet,
  Switch,
  toast,
  useScreen,
} from "@paxeer-network/ui";
import { TPSLAdvancedWidget } from "@paxeer-network/ui-tpsl";
import { formatSymbol } from "@paxeer-network/utils";
import { AdditionalConfigButton } from "./components/additional/additionalConfigButton";
import {
  AdditionalInfo,
  AdditionalInfoProps,
} from "./components/additional/additionalInfo";
import { PinButton } from "./components/additional/pinButton";
import { AdvancedTPSLResult } from "./components/advancedTPSLResult";
import { useGapConsent, usePriceGap } from "./hooks/usePriceGap";
import { PriceGapWarning } from "./components/PriceGapWarning";
import { orderConfirmDialogId } from "./components/dialog/confirm.ui";
import {
  openNativeConfirmWindow,
  updateNativeConfirmWindow,
  type NativeConfirmWindowState,
} from "./nativeConfirmWindowState";
import {
  getLimitPriceWarning,
  limitPriceWarningDialogId,
  LimitPriceWarningText,
} from "./components/dialog/limitPriceWarning";
import {
  permissionlessMarketNoticeDesktopDialogId,
  permissionlessMarketNoticeDialogId,
} from "./components/dialog/permissionlessMarketNotice.ui";
import { scaledOrderConfirmDialogId } from "./components/dialog/scaledOrderConfirm";
import { OrderEntryHeader } from "./components/header";
import {
  OrderEntryAvailableInjectabled,
  OrderEntryBodyInjectabled,
  OrderEntryQuantitySliderInjectabled,
  OrderEntrySubmitSectionInjectabled,
} from "./components/orderEntry.injectabled";
import { OrderEntryProvider } from "./components/orderEntryProvider";
import { OrderInput } from "./components/orderInput";
import { ReduceOnlySwitch } from "./components/reduceOnlySwitch";
import { OrderTPSL } from "./components/tpsl";
import { type OrderEntryScriptReturn } from "./orderEntry.script";
import { isConfirmationDismissal } from "@paxeer-network/paxeer-backend/core/perps/traderFacingError";
import { shouldShowGenericOrderFailureToast } from "./orderFailure";
import { getScaledPlaceOrderMessage } from "./utils";
import {
  canStartOrderSubmit,
  getReceiptOrderToastKey,
  getOrderSuccessToastKey,
  successfulOrderFormReset,
} from "./orderFeedback";

export type OrderEntryProps = OrderEntryScriptReturn & {
  nativeQuoteReview?: {
    terms?: Terms;
    boundPrice: number;
    shownBound?: { key: string; price: string };
    toleranceBps: number;
    estimated: boolean;
    closeOnly: boolean;
    walletFunding: boolean;
  } | null;
  nativeQuotePending?: boolean;
  nativeQuoteKey?: string;
  nativeQuoteReady?: boolean;
  getNativeQuoteReview?: () => OrderEntryProps["nativeQuoteReview"];
  waitForNativeQuote?: (key: string, timeoutMs?: number) => Promise<boolean>;
  isNativeQuotePending?: (key: string) => boolean;
  containerRef?: React.RefObject<HTMLDivElement>;
  disableFeatures?: ("slippageSetting" | "feesInfo")[];
};

export const OrderEntry: React.FC<OrderEntryProps> = (props) => {
  const {
    side,
    formattedOrder,
    setOrderValue: setOrderValueProp,
    manualSetOrderValue: manualSetOrderValueProp,
    setOrderValues,
    setOrderValuesRaw,
    symbolInfo,
    maxQty: openingMaxQty,
    freeCollateral,
    helper,
    submit,
    metaState,
    bboStatus,
    bboType,
    onBBOChange,
    toggleBBO,
    disableFeatures,
    currentLtv,
    fillMiddleValue,
    currentFocusInput,
    walletAddress,
    isPermissionlessListing,
    symbol,
    usdcBorrowLimit,
    markPrice,
  } = props;
  const [oversizeRefusal, setOversizeRefusal] = useState<{
    maxQty: string;
    displayMaxQty: string;
  } | null>(null);
  const [selectedExtraId, setSelectedExtraId] = useState<string | null>(null);

  const limitPriceWarning = useMemo(
    () =>
      getLimitPriceWarning({
        orderType: formattedOrder.order_type,
        side: formattedOrder.side,
        orderPrice: formattedOrder.order_price,
        markPrice,
      }),
    [
      formattedOrder.order_price,
      formattedOrder.order_type,
      formattedOrder.side,
      markPrice,
    ],
  );

  const [permissionlessAcknowledgedKeys, setPermissionlessAcknowledgedKeys] =
    useLocalStorage<string[]>(
      "paxeer-network-permissionless-market-notice",
      [],
    );

  const { t } = useTranslation();

  const clearOversizeRefusal = useMemoizedFn((key: string) => {
    if (["order_quantity", "order_price", "side", "leverage"].includes(key)) {
      setOversizeRefusal(null);
    }
  });
  useEffect(() => {
    setOversizeRefusal(null);
  }, [props.symbolLeverage]);
  const setOrderValue = useMemoizedFn((key: any, value: any, options?: any) => {
    clearOversizeRefusal(key);
    return setOrderValueProp(key, value, options);
  });
  const manualSetOrderValue = useMemoizedFn(
    (key: any, value: any, options?: any) => {
      clearOversizeRefusal(key);
      return manualSetOrderValueProp(key, value, options);
    },
  );

  const { isMobile } = useScreen();
  const [hasAdvancedTPSLResult, setHasAdvancedTPSLResult] =
    useState<boolean>(false);

  const { errors, validated } = metaState;

  const [errorMsgVisible, setErrorMsgVisible] = useState(false);

  const [savedConfirm, setNeedConfirm] = useLocalStorage(
    "paxeerNetwork_order_confirm",
    true,
  );
  const marketEntry =
    formattedOrder.order_type === OrderType.MARKET &&
    !formattedOrder.reduce_only;
  const terms = marketEntry ? props.nativeQuoteReview?.terms : undefined;
  const walletReview =
    marketEntry &&
    !props.nativeQuoteReview?.closeOnly &&
    (props.funding?.source === "wallet" ||
      props.funding?.source === "split" ||
      !!terms);
  const needConfirm = savedConfirm || walletReview;
  const [thin, setThin] = useState<{ key?: string; amount: string }>();
  const available =
    thin?.key === props.nativeQuoteKey && thin
      ? thin.amount
      : terms &&
          terms.fillable <
            parseUnits(String(formattedOrder.order_quantity || 0), 18)
        ? formatUnits(terms.fillable, 18)
        : undefined;
  useEffect(() => setThin(undefined), [props.nativeQuoteReview?.terms]);
  const gap = usePriceGap(symbol, side, limitPriceWarning);
  const consent = useGapConsent(
    formattedOrder,
    gap,
    needConfirm,
    props.currentPosition,
  );
  // the Sounds setting of Settings; this form's own sound switch shows it
  const [feelSound, setFeelSound] = useLocalStorage(
    "paxeerNetwork_feel_sound",
    true,
  );
  const [pinned, setPinned] = useLocalStorage(
    "paxeer-network-order-additional-pinned",
    true,
  );
  const [showTPSLAdvanced, setShowTPSLAdvanced] = useState(false);
  const [hidden, setHidden] = useLocalStorage(
    "paxeer-network-order-hidden",
    false,
  );

  const [slippage, setSlippage] = useOrderSlippage();

  const { notification } = usePaxeerNetworkContext();
  const ee = useEventEmitter();
  const submitInFlightRef = useRef(false);
  const mountedRef = useRef(true);
  const nativeQuoteReviewRef = useRef(props.nativeQuoteReview);
  const nativeQuoteKeyRef = useRef(props.nativeQuoteKey);
  const activeConfirmRef = useRef<{
    key?: string;
    order: any;
    window: NativeConfirmWindowState<OrderEntryProps["nativeQuoteReview"]>;
  } | null>(null);
  nativeQuoteReviewRef.current = props.nativeQuoteReview;
  nativeQuoteKeyRef.current = props.nativeQuoteKey;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      activeConfirmRef.current = null;
    };
  }, []);

  useEffect(() => {
    nativeQuoteReviewRef.current = props.nativeQuoteReview;
    nativeQuoteKeyRef.current = props.nativeQuoteKey;
    const active = activeConfirmRef.current;
    if (active && active.key === props.nativeQuoteKey) {
      const nextWindow = updateNativeConfirmWindow(active.window, {
        key: props.nativeQuoteKey,
        review: props.nativeQuoteReview ?? null,
        pending: Boolean(
          props.isNativeQuotePending?.(props.nativeQuoteKey ?? ""),
        ),
      });
      if (nextWindow !== active.window) {
        active.window = nextWindow;
        active.order = {
          ...active.order,
          native_quote_review: active.window.review,
          native_quote_pending: active.window.pending,
        };
        modal.updateArgs(orderConfirmDialogId, { order: active.order });
      }
    }
  }, [
    props.nativeQuoteKey,
    props.nativeQuoteReview,
    props.isNativeQuotePending,
  ]);

  const soundAlertId = useId();

  const { getErrorMsg } = useOrderEntryFormErrorMsg(validated ? errors : null);

  const buttonLabel = useMemo(() => {
    // TODO: remove this for bug handling
    // if (isMobile && freeCollateral <= 0) {
    //   return t("common.deposit");
    // }
    return side === OrderSide.BUY
      ? t("orderEntry.buyLong")
      : t("orderEntry.sellShort");
  }, [side, t, isMobile]);

  useEffect(() => {
    if (validated) {
      setErrorMsgVisible(true);
    }
  }, [validated]);

  // set slippage
  useEffect(() => {
    if (disableFeatures?.includes("slippageSetting")) {
      return;
    }
    if (slippage) {
      manualSetOrderValue("slippage", Number(slippage));
    } else {
      manualSetOrderValue("slippage", undefined);
    }
  }, [slippage, disableFeatures, manualSetOrderValue]);

  useEffect(() => {
    const clickHandler = (event: MouseEvent) => {
      const target = event.target as HTMLElement;
      if (
        target.closest("#order-entry-submit-button")
        // || target.closest(".paxeer-network-order-entry")
      ) {
        return;
      }
      if (oversizeRefusal) return;
      setErrorMsgVisible((visible) => {
        if (visible) {
          return false;
        }
        return visible;
      });
    };

    if (errorMsgVisible) {
      document.addEventListener("click", clickHandler);
    } else {
      document.removeEventListener("click", clickHandler);
    }

    return () => {
      document.removeEventListener("click", clickHandler);
    };
  }, [errorMsgVisible, oversizeRefusal]);

  const pause = useMarketPause(symbol);
  const reducing = canReduceAtLimit(
    formattedOrder.order_type,
    formattedOrder.reduce_only,
    side,
    props.currentPosition,
  );
  const maxQty = isLimitReduction(
    formattedOrder.order_type,
    formattedOrder.reduce_only,
  )
    ? Math.abs(props.currentPosition)
    : openingMaxQty;
  const onSubmit = useMemoizedFn(async () => {
    if (pause && !reducing) return;
    if (!canStartOrderSubmit(submitInFlightRef.current, props.isMutating)) {
      return;
    }
    if (!consent.allowPress()) return;
    const gapPressedAt =
      consent.required && needConfirm ? Date.now() : undefined;
    submitInFlightRef.current = true;
    const isScaledOrder = formattedOrder.order_type === OrderType.SCALED;
    const quantityAtPress = formattedOrder.order_quantity;
    const priceAtPress = formattedOrder.order_price;
    const slippageAtPress = disableFeatures?.includes("slippageSetting")
      ? undefined
      : Number(slippage);

    const quoteReviewAtPress = props.nativeQuoteReview;
    const orderKeyAtPress = props.nativeQuoteKey;
    const isNativeMarketEntry =
      formattedOrder.order_type === OrderType.MARKET &&
      !formattedOrder.reduce_only;
    const cancelledDuringQuoteWait = () => {
      const error = new Error("Order changed while waiting for its quote");
      error.name = "NativeQuoteWaitCancelled";
      return error;
    };

    // TODO: in the future, we will be add `level` to `OrderValidationItem`, use `level` manager ui state
    const isSlPriceError =
      props.slPriceError?.sl_trigger_price?.type ===
      ERROR_MSG_CODES.SL_PRICE_ERROR;
    return helper
      .validate(isSlPriceError ? props.slPriceError : undefined)
      .then(
        // validate success, it return the order
        // TODO: get order from other function
        (order: any) => order,
        // should catch validate error first, then submit
        (errors: OrderValidationResult) => {
          // slippage error message is not show input tooltip, so we need to manually show it by toast
          if (errors.slippage) {
            toast.error(t("orderEntry.slippage.error.max"));
          }

          // when switch order type, validated not changed, so we need to set it to true
          setErrorMsgVisible(true);

          // Preserve field errors for the final catch so it does not raise a
          // generic notice over the inline explanation.
          return Promise.reject(errors);
        },
      )
      .then((order) => {
        const projectedBorrow = helper.getProjectedUSDCBorrow(order);
        if (projectedBorrow !== null && projectedBorrow > usdcBorrowLimit) {
          throw new USDCBorrowLimitExceededError(
            projectedBorrow,
            usdcBorrowLimit,
          );
        }
        return order;
      })
      .then(async (order: any) => {
        if (
          needConfirm &&
          isNativeMarketEntry &&
          orderKeyAtPress &&
          props.waitForNativeQuote &&
          !props.nativeQuoteReady
        ) {
          await props.waitForNativeQuote(orderKeyAtPress, 3000);
          const latestReview = props.getNativeQuoteReview?.();
          if (latestReview) nativeQuoteReviewRef.current = latestReview;
          const active = activeConfirmRef.current;
          if (active && active.key === orderKeyAtPress) {
            const nextWindow = updateNativeConfirmWindow(active.window, {
              key: orderKeyAtPress,
              review: latestReview ?? null,
              pending: false,
              allowLateReview: false,
            });
            if (nextWindow !== active.window) {
              active.window = nextWindow;
              active.order = {
                ...active.order,
                native_quote_review: active.window.review,
                native_quote_pending: active.window.pending,
              };
              modal.updateArgs(orderConfirmDialogId, { order: active.order });
            }
          }
          if (
            !mountedRef.current ||
            nativeQuoteKeyRef.current !== orderKeyAtPress
          )
            throw cancelledDuringQuoteWait();
        }
        return order;
      })
      .then((order: any) => {
        if (
          needConfirm &&
          isNativeMarketEntry &&
          (!mountedRef.current ||
            (orderKeyAtPress && nativeQuoteKeyRef.current !== orderKeyAtPress))
        )
          throw cancelledDuringQuoteWait();
        const shouldShowPermissionlessNotice =
          isPermissionlessListing &&
          walletAddress &&
          !(permissionlessAcknowledgedKeys ?? []).includes(
            `${walletAddress}_${symbol}`,
          );

        if (shouldShowPermissionlessNotice) {
          return modal
            .show(
              isMobile
                ? permissionlessMarketNoticeDialogId
                : permissionlessMarketNoticeDesktopDialogId,
            )
            .then(() => {
              setPermissionlessAcknowledgedKeys([
                ...(Array.isArray(permissionlessAcknowledgedKeys)
                  ? permissionlessAcknowledgedKeys
                  : []),
                `${walletAddress}_${symbol}`,
              ]);
              return order;
            });
        }
        return Promise.resolve(order);
      })
      .then((order: any) => {
        const warning = getLimitPriceWarning({
          orderType: order.order_type,
          side: order.side,
          orderPrice: order.order_price,
          markPrice,
        });
        if (warning?.far || warning?.crossing) {
          cue("press");
          if (needConfirm) return order;
          return modal
            .show(limitPriceWarningDialogId, {
              order: { ...order, markPrice },
              quoteDp: symbolInfo.quote_dp,
            })
            .then(() => order);
        }
        return order;
      })
      .then((order: any) => {
        if (isScaledOrder) {
          cue("press");
          return modal.show(scaledOrderConfirmDialogId, {
            order,
            symbolInfo,
            size: isMobile ? "sm" : "md",
          });
        }
        if (needConfirm) {
          cue("press");
          const reviewAtOpen = nativeQuoteReviewRef.current;
          const window = openNativeConfirmWindow({
            key: orderKeyAtPress,
            review: reviewAtOpen,
            pending:
              isNativeMarketEntry &&
              Boolean(props.isNativeQuotePending?.(orderKeyAtPress ?? "")),
          });
          const review = window.review?.terms;
          if (walletReview && !review)
            throw new Error(t("orderEntry.nativeFunding.refresh"));
          if (
            review &&
            review.fillable < parseUnits(String(quantityAtPress), 18)
          ) {
            setThin({
              key: orderKeyAtPress,
              amount: formatUnits(review.fillable, 18),
            });
            throw cancelledDuringQuoteWait();
          }
          const confirmOrder = {
            ...formattedOrder,
            order_quantity: quantityAtPress,
            order_price: priceAtPress,
            native_funding: review?.funding ?? props.funding,
            native_quote_review: window.review,
            native_quote_pending: window.pending,
            markPrice,
          };
          activeConfirmRef.current = {
            key: orderKeyAtPress,
            order: confirmOrder,
            window,
          };
          return modal.show(orderConfirmDialogId, {
            order: confirmOrder,
            symbolInfo,
            gapPressedAt,
            gapVisible: !!gap,
          });
        }
        cue("confirm");
        return true;
      })
      .then((accepted) => {
        const activeConfirm = activeConfirmRef.current;
        let quoteReviewAtConfirm = quoteReviewAtPress;
        if (activeConfirm && activeConfirm.key === orderKeyAtPress)
          quoteReviewAtConfirm = activeConfirm.window.review;
        activeConfirmRef.current = null;
        const reviewed = quoteReviewAtConfirm?.terms;
        if (
          (reviewed || walletReview) &&
          (accepted !== true ||
            !activeConfirm ||
            !reviewed ||
            !orderKeyAtPress ||
            orderKeyAtPress !== nativeQuoteKeyRef.current)
        )
          throw cancelledDuringQuoteWait();
        const confirmedQuantity = quantityAtPress;
        if (confirmedQuantity !== formattedOrder.order_quantity) {
          manualSetOrderValue("order_quantity", confirmedQuantity);
        }
        // validate success, submit order
        return submit({
          resetOnSuccess: false,
          usdcBorrowLimit,
          order: {
            order_quantity: confirmedQuantity,
            order_price: priceAtPress,
            ...(slippageAtPress !== undefined && {
              slippage: slippageAtPress,
            }),
            ...(reviewed && {
              native_agreement: {
                key: orderKeyAtPress,
                amount: reviewed.funding.depositAmount.toString(),
                source: reviewed.funding.source,
                price: reviewed.price.toString(),
                approval: reviewed.allowance < reviewed.funding.depositAmount,
              },
            }),
            ...(needConfirm &&
              quoteReviewAtConfirm?.estimated &&
              !quoteReviewAtConfirm.closeOnly && {
                native_shown_bound: quoteReviewAtConfirm.shownBound,
              }),
          },
        }).then((result: any) => {
          if (shouldShowGenericOrderFailureToast(result)) {
            // Returned execution refusals need a visible generic notice.
            toast.error(errorMessageForDisplay(result));
          } else if (result.success && isScaledOrder) {
            const message = getScaledPlaceOrderMessage(result);
            if (message) {
              toast.success(message);
            }
          }
          if (result.success && !isScaledOrder) {
            const receiptFeedback = result.data ?? {};
            const isMarketOrder =
              formattedOrder.order_type === OrderType.MARKET;
            const filledQuantity = receiptFeedback.filled_quantity;
            const hasObservedFill =
              receiptFeedback.filled_quantity_known === true &&
              filledQuantity !== null &&
              filledQuantity !== undefined &&
              Number(filledQuantity) > 0;
            const useReceiptNotice =
              isMarketOrder ||
              hasObservedFill ||
              receiptFeedback.filled_quantity_known === false;
            const receiptKey = getReceiptOrderToastKey(
              formattedOrder,
              receiptFeedback,
            );
            if (Number(receiptFeedback.open_quantity) > 0) {
              toast.success(
                t("orderEntry.nativeFunding.result", {
                  filled: filledQuantity,
                  requested: receiptFeedback.requested_quantity,
                  remaining: receiptFeedback.open_quantity,
                }),
              );
            } else
              toast.success(
                t(
                  useReceiptNotice
                    ? receiptKey
                    : getOrderSuccessToastKey(formattedOrder),
                  {
                    side: t(
                      formattedOrder.side === OrderSide.BUY
                        ? "common.buy"
                        : "common.sell",
                    ),
                    quantity: formattedOrder.order_quantity,
                    filledQuantity,
                    market: formatSymbol(formattedOrder.symbol ?? "", "base"),
                  },
                ),
              );
            cue("success");
          }
          if (result.success) {
            setOrderValues(successfulOrderFormReset);
            ee.emit("order-entry:success");
          }
        });
      })
      .catch((error) => {
        // Closing a confirm window is the trader's own choice, not a failure.
        if (isConfirmationDismissal(error)) return;
        if (error?.name === "NativeQuoteWaitCancelled") return;
        if (error?.fillable !== undefined) {
          setThin({ key: orderKeyAtPress, amount: error.fillable });
          return;
        }
        if (error?.name === "NativeInsufficientBalanceError") {
          setOversizeRefusal({ maxQty: formattedMaxQty, displayMaxQty });
          setErrorMsgVisible(true);
          return;
        }
        if (error instanceof USDCBorrowLimitExceededError) {
          modal.alert({
            title: t("orderEntry.usdcBorrowLimit.title"),
            message: t("orderEntry.usdcBorrowLimit.content", {
              limit: new Intl.NumberFormat("en-US", {
                maximumFractionDigits: 8,
              }).format(error.borrowLimit),
            }),
          });
          return;
        }
        if (!error?.order_quantity && !error?.order_price) {
          toast.error(errorMessageForDisplay(error));
        }
      })
      .finally(() => {
        activeConfirmRef.current = null;
        submitInFlightRef.current = false;
      });
  });

  const formattedMaxQty = useMemo(
    () => utils.formatNumber(maxQty, symbolInfo.base_tick) ?? "0",
    [maxQty, symbolInfo.base_tick],
  );
  const displayMaxQty = useMemo(
    () =>
      new Intl.NumberFormat("en-US", {
        maximumFractionDigits: symbolInfo.base_dp,
      }).format(Number(formattedMaxQty)),
    [formattedMaxQty, symbolInfo.base_dp],
  );

  const validateSubmit = async () => {
    if (pause && !reducing) return;
    // show a prompt reminding the user. If the user confirms, automatically disable Reduce Only and proceed with the action.
    if (formattedOrder.reduce_only && maxQty === 0) {
      return modal.confirm({
        title: t("orderEntry.reduceOnly.reminder"),
        content: t("orderEntry.reduceOnly.reminder.content"),
        okLabel: t("orderEntry.reduceOnly.turnOff"),
        onOk: async () => {
          manualSetOrderValue("reduce_only", false);
          props.resetMetaState();
          return Promise.resolve(true);
        },
        onCancel: async () => {
          return Promise.resolve(false);
        },
      });
    } else if (Number(formattedOrder.order_quantity) > maxQty) {
      setOversizeRefusal({ maxQty: formattedMaxQty, displayMaxQty });
      setErrorMsgVisible(true);
    } else {
      onSubmit();
    }
  };

  const onShowTPSLAdvanced = () => {
    helper.validate().then(
      () => {
        setShowTPSLAdvanced(true);
      },
      (errors) => {
        const tpslKey = new Set(["tp_trigger_price", "sl_trigger_price"]);
        if (Object.keys(errors).every((key: string) => tpslKey.has(key))) {
          setShowTPSLAdvanced(true);
        }
      },
    );
    // modal.show(TPSLAdvancedDialogId, {
    //   order: formattedOrder,
    //   setOrderValue: setOrderValue,
    // });
    // setShowTPSLAdvanced(true);
  };

  const onSubmitAdvancedTPSL = (order: PaxeerNetworkOrder) => {
    if (order.side !== formattedOrder.side) {
      manualSetOrderValue("side", order.side);
    }
    setOrderValuesRaw({
      position_type: order.position_type,
      tp_order_type: order.tp_order_type,
      tp_pnl: order.tp_pnl,
      tp_offset: order.tp_offset,
      tp_offset_percentage: order.tp_offset_percentage,
      tp_offset_from_mark: order.tp_offset_from_mark,
      tp_offset_percentage_from_mark: order.tp_offset_percentage_from_mark,
      tp_ROI: order.tp_ROI,
      tp_trigger_price: order.tp_trigger_price,
      tp_order_price: order.tp_order_price,
      sl_order_type: order.sl_order_type,
      sl_trigger_price: order.sl_trigger_price,
      sl_order_price: order.sl_order_price,
      sl_pnl: order.sl_pnl,
      sl_offset: order.sl_offset,
      sl_offset_percentage: order.sl_offset_percentage,
      sl_offset_from_mark: order.sl_offset_from_mark,
      sl_offset_percentage_from_mark: order.sl_offset_percentage_from_mark,
      sl_ROI: order.sl_ROI,
    });
    setShowTPSLAdvanced(false);
    setHasAdvancedTPSLResult(true);
  };

  const onDeleteAdvancedTPSL = () => {
    setHasAdvancedTPSLResult(false);
    setOrderValues({
      tp_trigger_price: undefined,
      tp_order_price: undefined,
      tp_order_type: OrderType.MARKET,
      sl_trigger_price: undefined,
      sl_order_price: undefined,
      sl_order_type: OrderType.MARKET,
      tp_pnl: undefined,
      sl_pnl: undefined,
      tp_offset: undefined,
      tp_offset_percentage: undefined,
      tp_offset_from_mark: undefined,
      tp_offset_percentage_from_mark: undefined,
      sl_offset: undefined,
      sl_offset_percentage: undefined,
      sl_offset_from_mark: undefined,
      sl_offset_percentage_from_mark: undefined,
      position_type: PositionType.FULL,
    });
  };

  useEffect(() => {
    setHasAdvancedTPSLResult(false);
    // Clear plugin custom order type when switching symbols.
    setSelectedExtraId(null);
  }, [props.symbol]);

  const showReduceOnlySection =
    (!pause && formattedOrder.order_type === OrderType.MARKET) ||
    (formattedOrder.order_type === OrderType.LIMIT &&
      ((pause && !!props.currentPosition) || formattedOrder.reduce_only));
  const allowAttachedExits = false;

  const showSoundSection =
    (Boolean(notification?.orderFilled?.media) ||
      Boolean(notification?.orderFilled?.soundOptions?.length)) &&
    (notification?.orderFilled?.displayInOrderEntry ?? true);

  const additionalInfoProps: AdditionalInfoProps = {
    pinned,
    setPinned,
    needConfirm: savedConfirm,
    setNeedConfirm,
    hidden,
    setHidden,
    onValueChange: manualSetOrderValue,
    orderTypeExtra: formattedOrder["order_type_ext"],
    showExtra: false,
    allowHidden: false,
  };
  // Additional info （fok，ioc、post only， order confirm hidden）
  const extraButton = !pinned && (
    <AdditionalConfigButton {...additionalInfoProps} />
  );

  return (
    <OrderEntryProvider
      errors={errors}
      errorMsgVisible={errorMsgVisible}
      quantityError={
        oversizeRefusal
          ? maxQty === 0
            ? t("orderEntry.maxQty.zero")
            : t("orderEntry.maxQty.error", {
                maxQty: oversizeRefusal.displayMaxQty,
                base: symbolInfo.base,
                leverage: props.symbolLeverage,
              })
          : undefined
      }
      symbolInfo={symbolInfo}
      onFocus={props.onFocus}
      onBlur={props.onBlur}
      getErrorMsg={getErrorMsg}
      setOrderValue={setOrderValue}
      manualSetOrderValue={manualSetOrderValue}
      setOrderValues={setOrderValues}
      currentFocusInput={currentFocusInput.current}
      priceInputRef={props.priceInputRef}
      priceInputContainerRef={props.priceInputContainerRef}
      triggerPriceInputRef={props.triggerPriceInputRef}
      activatedPriceInputRef={props.activatedPriceInputRef}
      lastQuantityInputType={props.lastQuantityInputType}
      leverage={props.symbolLeverage}
    >
      <div
        className={cn(
          "oui-orderEntry",
          "oui-space-y-2 oui-text-base-contrast-54",
        )}
        ref={props.containerRef}
      >
        <OrderEntryHeader
          symbol={props.symbol}
          canTrade={props.canTrade}
          side={side}
          order_type={formattedOrder.order_type!}
          setOrderValue={manualSetOrderValue}
          symbolLeverage={props.symbolLeverage}
          marginMode={props.marginMode}
          marketOrderDisabled={props.isSymbolPostOnly}
          marketOrderDisabledTooltip={t(
            "orderEntry.orderType.symbolPostOnly.tooltip",
          )}
          selectedExtraId={selectedExtraId}
          onExtraSelect={setSelectedExtraId}
        />

        <OrderEntryBodyInjectabled
          symbol={props.symbol}
          side={side}
          selectedCustomTypeId={selectedExtraId}
        >
          <OrderEntryAvailableInjectabled
            currentLtv={currentLtv}
            canTrade={props.canTrade}
            quote={symbolInfo?.quote}
            freeCollateral={freeCollateral}
            accountAvailable={props.accountAvailable}
            walletAvailable={props.walletAvailable}
            marginMode={props.marginMode}
          />

          <OrderInput
            values={formattedOrder}
            priceInputContainerWidth={props.priceInputContainerWidth}
            fillMiddleValue={fillMiddleValue}
            bbo={{
              bboStatus,
              bboType,
              onBBOChange,
              toggleBBO,
            }}
          />

          {props.walletAddress && (
            <OpeningNotice
              key={props.walletAddress}
              owner={props.walletAddress as Address}
            />
          )}
          {terms ? (
            <FundingNotice terms={terms} />
          ) : marketEntry &&
            props.funding?.shortfall &&
            props.funding.shortfall > 0n ? (
            <p role="alert">
              {t("orderEntry.nativeFunding.short", {
                amount: formatUnits(props.funding.shortfall, 6),
              })}
            </p>
          ) : null}
          {available !== undefined && (
            <div role="alert" className="oui-text-sm oui-text-warning">
              {Number(available) > 0 ? (
                <button
                  type="button"
                  className="oui-py-2 oui-underline"
                  onClick={() => {
                    manualSetOrderValue("order_quantity", available);
                    setThin(undefined);
                  }}
                >
                  {t("orderEntry.nativeFunding.thin", {
                    quantity: available,
                    base: symbolInfo.base,
                  })}
                </button>
              ) : (
                t("orderEntry.nativeFunding.empty")
              )}
            </div>
          )}

          {limitPriceWarning && (
            <div
              className="oui-flex oui-flex-col oui-gap-1 oui-text-sm oui-text-warning"
              role="alert"
            >
              <LimitPriceWarningText
                warning={limitPriceWarning}
                quoteDp={symbolInfo.quote_dp}
              />
            </div>
          )}

          {oversizeRefusal && (
            <div
              className="oui-flex oui-items-center oui-justify-between oui-gap-3 oui-text-sm oui-text-danger"
              role="alert"
            >
              <span>
                {maxQty === 0
                  ? t("orderEntry.maxQty.zero")
                  : t("orderEntry.maxQty.error", {
                      maxQty: oversizeRefusal.displayMaxQty,
                      base: symbolInfo.base,
                      leverage: props.symbolLeverage,
                    })}
              </span>
              {maxQty > 0 && (
                <button
                  type="button"
                  className="oui-min-h-[44px] oui-shrink-0 oui-font-semibold oui-underline"
                  aria-label={t("orderEntry.maxQty.use", {
                    maxQty: oversizeRefusal.displayMaxQty,
                    base: symbolInfo.base,
                  })}
                  onClick={() => {
                    manualSetOrderValue(
                      "order_quantity",
                      oversizeRefusal.maxQty,
                    );
                    setOversizeRefusal(null);
                  }}
                >
                  {t("orderEntry.maxQty.use", {
                    maxQty: oversizeRefusal.displayMaxQty,
                    base: symbolInfo.base,
                  })}
                </button>
              )}
            </div>
          )}

          <OrderEntryQuantitySliderInjectabled
            canTrade={props.canTrade}
            side={props.side}
            order_quantity={formattedOrder.order_quantity}
            maxQty={maxQty}
          />

          {gap && (
            <PriceGapWarning key={`${symbol}:${side}:${gap.above}`} gap={gap} />
          )}
          <OrderEntrySubmitSectionInjectabled
            reduceOnly={formattedOrder.reduce_only}
            currentPosition={props.currentPosition}
            gapArmed={consent.armed}
            buttonLabel={
              consent.armed && gap
                ? t(
                    side === OrderSide.BUY
                      ? "orderEntry.buyAnyway.above"
                      : "orderEntry.sellAnyway.below",
                    { percent: gap.percent },
                  )
                : buttonLabel
            }
            side={side}
            canTrade={props.canTrade}
            isMutating={props.isMutating}
            onSubmit={validateSubmit}
            assetInfo={{
              canTrade: props.canTrade,
              quote: symbolInfo.quote,
              estLiqPrice: props.estLiqPrice,
              estLiqPriceDistance: props.estLiqPriceDistance,
              estLeverage: props.estLeverage,
              currentLeverage: props.currentLeverage,
              slippage,
              dp: symbolInfo.quote_dp,
              setSlippage,
              estSlippage: props.estSlippage,
              orderType: formattedOrder.order_type!,
              disableFeatures,
              symbol: props.symbol,
              side,
            }}
          />

          <Divider className="oui-w-full" />

          {/* TP SL switch and content */}
          {allowAttachedExits &&
            (hasAdvancedTPSLResult ? (
              <AdvancedTPSLResult
                order={formattedOrder}
                symbolInfo={props.symbolInfo}
                errors={validated ? errors : null}
                onEdit={() => {
                  setShowTPSLAdvanced(true);
                }}
                onDelete={() => {
                  onDeleteAdvancedTPSL();
                }}
              />
            ) : (
              <OrderTPSL
                // onCancelTPSL={props.cancelTP_SL}
                // onEnableTP_SL={props.enableTP_SL}
                quote_dp={props.symbolInfo.quote_dp}
                switchState={props.tpslSwitch}
                onSwitchChanged={props.setTpslSwitch}
                orderType={formattedOrder.order_type!}
                errors={
                  validated || props.slPriceError !== undefined
                    ? { ...errors, ...props.slPriceError }
                    : null
                }
                setOrderValue={manualSetOrderValue}
                reduceOnlyChecked={formattedOrder.reduce_only ?? false}
                onReduceOnlyChange={(checked) => {
                  manualSetOrderValue("reduce_only", checked);
                }}
                values={{
                  position_type:
                    formattedOrder.position_type ?? PositionType.PARTIAL,
                  tp: {
                    trigger_price: formattedOrder.tp_trigger_price ?? "",
                    PnL: formattedOrder.tp_pnl ?? "",
                    Offset: formattedOrder.tp_offset ?? "",
                    "Offset%": formattedOrder.tp_offset_percentage ?? "",
                    OffsetFromMark: formattedOrder.tp_offset_from_mark ?? "",
                    PercentageFromMark:
                      formattedOrder.tp_offset_percentage_from_mark ?? "",
                    ROI: formattedOrder.tp_ROI ?? "",
                  },
                  sl: {
                    trigger_price: formattedOrder.sl_trigger_price ?? "",
                    PnL: formattedOrder.sl_pnl ?? "",
                    Offset: formattedOrder.sl_offset ?? "",
                    "Offset%": formattedOrder.sl_offset_percentage ?? "",
                    OffsetFromMark: formattedOrder.sl_offset_from_mark ?? "",
                    PercentageFromMark:
                      formattedOrder.sl_offset_percentage_from_mark ?? "",
                    ROI: formattedOrder.sl_ROI ?? "",
                  },
                }}
                showTPSLAdvanced={onShowTPSLAdvanced}
                onChange={(key, value) => {
                  setOrderValue(key, value);
                }}
              />
            ))}

          {(showReduceOnlySection || (!showSoundSection && !pinned)) && (
            <Flex
              justify={"between"}
              itemAlign={"center"}
              className={cn(
                "oui-reduceOnly-container",
                "oui-min-h-control-md xl:oui-min-h-control-sm",
              )}
            >
              {showReduceOnlySection && (
                <ReduceOnlySwitch
                  checked={formattedOrder.reduce_only ?? false}
                  onCheckedChange={(checked) => {
                    manualSetOrderValue("reduce_only", checked);
                  }}
                />
              )}
              {!showSoundSection && extraButton}
            </Flex>
          )}
          {showSoundSection && (
            <Flex
              justify={"between"}
              itemAlign={"center"}
              className="oui-soundAlert-container oui-min-h-control-md xl:oui-min-h-control-sm"
            >
              <Flex itemAlign={"center"} gapX={2}>
                <Switch
                  className={cn("oui-soundAlert-switch")}
                  id={soundAlertId}
                  checked={feelSound}
                  onCheckedChange={(checked) => {
                    setFeelSound(checked);
                    setSound(checked);
                  }}
                />
                <label
                  htmlFor={soundAlertId}
                  className={cn(
                    "oui-soundAlert-label",
                    "oui-text-sm oui-text-base-contrast-80",
                  )}
                >
                  {t("portfolio.setting.soundAlerts")}
                </label>
              </Flex>
              {extraButton}
            </Flex>
          )}
          {/* Additional info （fok，ioc、post only， order confirm hidden） */}
          {pinned && (
            <Box
              p={3}
              r={"base"}
              intensity={700}
              position={"relative"}
              className="oui-additional-container"
            >
              <AdditionalInfo {...additionalInfoProps} />
              <PinButton
                onClick={() => {
                  setPinned(false);
                }}
                className={cn(
                  "oui-additional-pin-btn",
                  "oui-group oui-absolute oui-end-3 oui-top-3",
                )}
                data-testid="oui-testid-orderEntry-pinned-button"
              />
            </Box>
          )}
        </OrderEntryBodyInjectabled>
      </div>

      <SimpleSheet
        open={showTPSLAdvanced}
        onOpenChange={setShowTPSLAdvanced}
        classNames={{
          body: cn(
            "oui-tpslAdvanced-body",
            "oui-h-full oui-pb-0 oui-border-none",
          ),
          overlay: cn("oui-tpslAdvanced-overlay", "!oui-bg-base-10/60"),
          content: cn(
            "oui-tpslAdvanced-sheet",
            "oui-rounded-xl oui-border-none !oui-p-0",
            isMobile
              ? "oui-inset-y-0 oui-end-0 oui-w-72"
              : "!oui-bottom-10 oui-end-3 oui-top-11 !oui-h-auto oui-w-full oui-max-w-sm",
          ),
        }}
        contentProps={{ side: "right", closeable: false }}
      >
        {showTPSLAdvanced && (
          <TPSLAdvancedWidget
            setOrderValue={manualSetOrderValue}
            order={formattedOrder as PaxeerNetworkOrder}
            onSubmit={onSubmitAdvancedTPSL}
            onClose={() => {
              setShowTPSLAdvanced(false);
            }}
            symbolLeverage={props.symbolLeverage}
          />
        )}
      </SimpleSheet>
    </OrderEntryProvider>
  );
};

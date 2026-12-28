import React, { useEffect, useRef, useState } from "react";
import { useTranslation } from "@paxeer-network/i18n";
import {
  cancelNativeOrder,
  openingEvent,
  openingState,
  recoverOpening,
  type OpeningState,
} from "@paxeer-network/paxeer-backend/nativeTrading";
import { errorMessageForDisplay } from "@paxeer-network/paxeer-backend/core/errors/classify";
import type { Address } from "viem";

export function OpeningNotice({ owner }: { owner: Address }) {
  const { t } = useTranslation();
  const [state, setState] = useState<OpeningState>();
  const [working, setWorking] = useState(false);
  const action = useRef(false);
  const [failure, setFailure] = useState("");
  const watch = Boolean(
    state?.pending?.hash || state?.results.some((row) => row.active),
  );
  useEffect(() => {
    let live = true;
    let refreshing = false;
    const refresh = async () => {
      if (action.current || refreshing || document.hidden) return;
      refreshing = true;
      try {
        const stored = openingState(owner);
        if (live) setState(stored);
        if (!stored.pending && !stored.results.some((row) => row.active))
          return;
        const next = await recoverOpening(owner);
        if (live && !action.current) setState(next);
      } catch {
        /* A wallet prompt in this tab or another tab still owns the lock. */
      } finally {
        refreshing = false;
      }
    };
    const changed = () => {
      if (live) setState(openingState(owner));
    };
    // Watch only while this wallet has a residual order or a known pending hash.
    const timer = watch ? window.setInterval(refresh, 1000) : undefined;
    void refresh();
    window.addEventListener(openingEvent, changed);
    window.addEventListener("storage", refresh);
    window.addEventListener("focus", refresh);
    window.addEventListener("paxeer-network:transaction", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      live = false;
      window.clearInterval(timer);
      window.removeEventListener(openingEvent, changed);
      window.removeEventListener("storage", refresh);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("paxeer-network:transaction", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [owner, watch]);
  const check = async (id?: string) => {
    if (action.current) return;
    // Cancellation emits a transaction event before returning its receipt.
    // Let this action perform the single read after that receipt.
    action.current = true;
    setWorking(true);
    setFailure("");
    try {
      if (id) await cancelNativeOrder(id);
      setState(await recoverOpening(owner, id ? undefined : state));
    } catch (error) {
      setFailure(errorMessageForDisplay(error));
    } finally {
      action.current = false;
      setWorking(false);
    }
  };
  if (!state || (!state.pending && !state.results.length && !state.stopped))
    return null;
  return (
    <div
      role="status"
      className="oui-rounded-lg oui-bg-base-5 oui-p-2 oui-text-xs oui-leading-5 oui-text-base-contrast-80"
      style={{ overflowWrap: "anywhere" }}
    >
      {state.pending ? (
        <>
          <p>
            {t("orderEntry.nativeFunding.pending")} {state.pending.symbol}{" "}
            {state.pending.hash}
          </p>
          {state.changed && (
            <p>
              {t("orderEntry.nativeFunding.comparison", {
                changes: state.changed.join(", ") || "0",
              })}
            </p>
          )}
          <button
            type="button"
            disabled={working}
            className="oui-font-semibold oui-underline"
            onClick={() => check()}
          >
            {t(
              state.changed
                ? "orderEntry.nativeFunding.reviewed"
                : "orderEntry.nativeFunding.check",
            )}
          </button>
        </>
      ) : (
        state.stopped && (
          <p>
            {t("orderEntry.nativeFunding.stopped", { step: state.stopped })}
          </p>
        )
      )}
      {state.results
        .filter((row) => row.fixed || row.active)
        .map((row) => (
          <div key={row.id}>
            <p>
              #{row.id} · {row.symbol}{" "}
              {t("orderEntry.nativeFunding.result", {
                filled: row.filled,
                requested: row.requested,
                remaining: row.remaining,
              })}
            </p>
            {row.active && (
              <button
                disabled={working}
                type="button"
                className="oui-py-2 oui-font-semibold oui-underline"
                onClick={() => check(row.id)}
              >
                {t("orderEntry.nativeFunding.cancelRest")}
              </button>
            )}
          </div>
        ))}
      {failure && <p role="alert">{failure}</p>}
    </div>
  );
}

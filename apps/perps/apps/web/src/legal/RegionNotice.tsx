import React, { useEffect, useLayoutEffect, useState } from "react";
import { applyRegion, type Place } from "@paxeer-network/paxeer-backend/region";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogTrigger,
} from "@paxeer-network/ui/dialog/dialog";
import { InfoCircleIcon } from "@paxeer-network/ui/icon/infoCircle";

export const legalContact = "legal@paxeer.network";
export function Attribution() {
  return (
    <a href="https://db-ip.com/" className="oui-text-xs hover:oui-underline">
      IP Geolocation by DB-IP
    </a>
  );
}

const useBrowserLayout =
  typeof window === "undefined" ? useEffect : useLayoutEffect;
const repeat = 5 * 60_000;
const maxAge = 10 * 60_000;
const delays = [5000, 15000, 60000];

function isPlace(value: unknown): value is Place {
  return value === "open" || value === "restricted" || value === "unknown";
}

const StripContext = React.createContext<React.ReactNode>(null);

export function RegionStrip() {
  return React.useContext(StripContext);
}

export function RegionNotice({
  page,
  children,
}: React.PropsWithChildren<{ page: { place?: Place } }>) {
  const initial = isPlace(page.place) ? page.place : "unknown";
  const [visible, setVisible] = useState(initial);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const current = React.useRef(initial);
  const [checking, setChecking] = useState(false);
  const retry = React.useRef<() => void>();

  useBrowserLayout(() => {
    let lastValid = Date.now();
    let nextCheck = lastValid;
    let attempt = 0;
    let timer: ReturnType<typeof setTimeout>;
    let expiry: ReturnType<typeof setTimeout>;
    let pending: AbortController | undefined;
    let disposed = false;

    function update(next: Place) {
      if (next === "unknown" && current.current === "restricted") return;
      if (next !== "unknown" || current.current !== "unknown") attempt = 0;
      current.current = next;
      applyRegion(next);
      if (next === "open") setDetailsOpen(false);
      setVisible(next);
    }

    function schedule() {
      clearTimeout(timer);
      if (document.visibilityState !== "visible" || pending) return;
      const remaining = nextCheck - Date.now();
      if (remaining <= 0) void refresh();
      else timer = setTimeout(refresh, remaining);
    }

    function planNext(answer?: Place) {
      const now = Date.now();
      if (answer) {
        lastValid = now;
        clearTimeout(expiry);
        if (answer === "open") expiry = setTimeout(expire, maxAge);
        update(answer);
      }
      const retry =
        current.current === "unknown" ||
        (!answer && current.current === "open");
      const delay = retry
        ? delays[Math.min(attempt++, delays.length - 1)]
        : repeat;
      nextCheck = now + delay;
      schedule();
    }

    // Expire independently of the retry timer, even during a pending request.
    function expire() {
      update("unknown");
      if (!pending) planNext();
    }

    function visibilityChanged() {
      const now = Date.now();
      if (current.current === "open" && now - lastValid >= maxAge) {
        clearTimeout(expiry);
        expire();
      }
      if (now - lastValid >= repeat) nextCheck = now;
      schedule();
    }

    async function refresh() {
      if (pending || document.visibilityState !== "visible") return;
      clearTimeout(timer);
      const controller = new AbortController();
      pending = controller;
      setChecking(true);
      const timeout = setTimeout(() => controller.abort(), 12000);
      let answer: Place | undefined;
      try {
        const response = await fetch("/api/place", {
          cache: "no-store",
          signal: controller.signal,
        });
        if (!response.ok) return;
        const result = await response.json();
        if (
          !controller.signal.aborted &&
          isPlace(result?.place) &&
          Object.keys(result).length === 1
        )
          answer = result.place;
      } catch {
        // A failed check does not renew the last valid decision.
      } finally {
        clearTimeout(timeout);
        if (!disposed) {
          pending = undefined;
          setChecking(false);
          planNext(answer);
        }
      }
    }

    planNext(initial);
    setChecking(false);
    retry.current = refresh;
    document.addEventListener("visibilitychange", visibilityChanged);
    return () => {
      disposed = true;
      clearTimeout(timer);
      clearTimeout(expiry);
      pending?.abort();
      document.removeEventListener("visibilitychange", visibilityChanged);
    };
  }, [page, initial]);

  const unknown = visible === "unknown";
  const title = unknown ? "Location unavailable" : "Restricted jurisdiction";
  const icon = <InfoCircleIcon aria-hidden="true" opacity={1} />;
  const strip = visible !== "open" && (
    <div className="region-notice" role="region" aria-label={title}>
      {unknown ? (
        <DialogTrigger aria-label="Learn more">{icon}</DialogTrigger>
      ) : (
        icon
      )}
      <p>
        <span className="region-desktop">
          {unknown
            ? "We can't read your location. Opening and deposits are off for now; closing, cancelling and withdrawing work."
            : "You're accessing xTrades from a restricted jurisdiction. You can still close positions, cancel orders and withdraw."}
        </span>
        <span className="region-phone">
          {title}. You can still close positions and withdraw.
        </span>{" "}
        {unknown ? (
          <button
            type="button"
            disabled={checking}
            aria-busy={checking}
            onClick={() => retry.current?.()}
          >
            {checking ? "Checking…" : "Try again"}
          </button>
        ) : (
          <DialogTrigger>Learn more</DialogTrigger>
        )}
      </p>
    </div>
  );

  // Keep the dialog mounted when the live workspace replaces the server frame.
  return (
    <StripContext.Provider value={strip}>
      <Dialog open={detailsOpen} onOpenChange={setDetailsOpen}>
        {children ?? <RegionStrip />}
        {visible !== "open" && (
          <DialogContent
            className="region-details"
            aria-describedby={undefined}
          >
            <DialogTitle>{title}</DialogTitle>
            {unknown ? (
              <p>
                <strong>Location unavailable.</strong> We could not read where
                you are connecting from, so opening new positions and depositing
                are off for the moment. Closing, reducing, cancelling and
                withdrawing work as usual.
              </p>
            ) : (
              <p>
                <strong>
                  You are accessing our products and services from a restricted
                  jurisdiction.
                </strong>{" "}
                We do not allow access from certain jurisdictions including
                locations subject to sanctions restrictions and other
                jurisdictions where our services are ineligible for use. For
                more information, see our <a href="/terms">Terms of Use</a>. If
                you think this is an error, try refreshing the page or{" "}
                <a href={`mailto:${legalContact}?subject=Wrong%20location`}>
                  opening a support ticket
                </a>
                .
              </p>
            )}
            <h3>What still works</h3>
            <p>
              You can close and reduce positions, cancel orders, sell spot
              holdings, withdraw, and use funds already on the exchange to
              protect an open position; new positions, spot purchases and
              deposits from a wallet are not available.
            </p>
            <p>
              <a href="/terms">Terms of Use</a> ·{" "}
              <a href={`mailto:${legalContact}`}>{legalContact}</a>
            </p>
          </DialogContent>
        )}
      </Dialog>
    </StripContext.Provider>
  );
}

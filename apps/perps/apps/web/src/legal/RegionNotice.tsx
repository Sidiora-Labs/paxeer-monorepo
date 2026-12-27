import React, { useEffect, useLayoutEffect, useState } from "react";
import { applyRegion, type Place } from "@paxeer-network/paxeer-backend/region";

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
const lifetime = 30 * 60_000;

const delays = [5000, 15000, 60000];

function isPlace(value: unknown): value is Place {
  return value === "open" || value === "restricted" || value === "unknown";
}

export function RegionNotice({ page }: { page: { place?: Place } }) {
  const initial = isPlace(page.place) ? page.place : "unknown";
  const [visible, setVisible] = useState(initial);
  const current = React.useRef(initial);
  const [checking, setChecking] = useState(false);
  const retry = React.useRef<() => void>();

  useBrowserLayout(() => {
    let checked = Date.now();
    let attempt = 0;
    let timer: ReturnType<typeof setTimeout>;
    let pending: AbortController | undefined;
    let disposed = false;

    function update(next: Place) {
      if (next === "unknown" && current.current === "restricted") return;
      current.current = next;
      applyRegion(next);
      setVisible(next);
    }

    function schedule() {
      clearTimeout(timer);
      if (
        current.current !== "unknown" ||
        document.visibilityState !== "visible" ||
        pending
      )
        return;
      const delay = delays[Math.min(attempt, delays.length - 1)];
      timer = setTimeout(refresh, Math.max(0, checked + delay - Date.now()));
    }

    async function refresh() {
      if (pending || document.visibilityState !== "visible") return;
      clearTimeout(timer);
      const controller = new AbortController();
      pending = controller;
      setChecking(true);
      const timeout = setTimeout(() => controller.abort(), 12000);
      const previous = current.current;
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
          update(result.place);
      } catch {
        // Keep the last decision on transport or parsing failures.
      } finally {
        clearTimeout(timeout);
        if (!disposed) {
          pending = undefined;
          setChecking(false);
          checked = Date.now();
          attempt = previous === "unknown" ? attempt + 1 : 0;
          schedule();
        }
      }
    }

    function visibility() {
      if (Date.now() - checked >= lifetime) void refresh();
      else schedule();
    }

    update(initial);
    setChecking(false);
    retry.current = refresh;
    schedule();
    document.addEventListener("visibilitychange", visibility);
    return () => {
      disposed = true;
      clearTimeout(timer);
      pending?.abort();
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [page, initial]);

  const banner = React.useRef<HTMLDivElement>(null);
  useBrowserLayout(() => {
    const element = banner.current;
    if (!element) return;
    const style = document.documentElement.style;
    const measure = () =>
      style.setProperty("--region-height", element.offsetHeight + "px");
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => {
      observer.disconnect();
      style.removeProperty("--region-height");
    };
  }, [visible]);

  if (visible === "open") return null;
  if (visible === "unknown")
    return (
      <div
        ref={banner}
        className="region-notice"
        role="region"
        aria-label="Location unavailable"
      >
        <p>
          <strong>Location unavailable.</strong> We could not read where you are
          connecting from, so opening new positions and depositing are off for
          the moment. Closing, reducing, cancelling and withdrawing work as
          usual.
        </p>
        <p>
          <button
            type="button"
            disabled={checking}
            aria-busy={checking}
            onClick={() => retry.current?.()}
          >
            {checking ? "Checking…" : "Try again"}
          </button>
        </p>
      </div>
    );
  return (
    <div
      ref={banner}
      className="region-notice"
      role="region"
      aria-label="Restricted jurisdiction"
    >
      <p>
        <strong>
          You are accessing our products and services from a restricted
          jurisdiction.
        </strong>{" "}
        We do not allow access from certain jurisdictions including locations
        subject to sanctions restrictions and other jurisdictions where our
        services are ineligible for use. For more information, see our{" "}
        <a href="/terms">Terms of Use</a>. If you think this is an error, try
        refreshing the page or{" "}
        <a href={`mailto:${legalContact}?subject=Wrong%20location`}>
          opening a support ticket
        </a>
        .
      </p>
      <details>
        <summary>What still works</summary>
        <p>
          You can close and reduce positions, cancel orders, sell spot holdings,
          withdraw, and use funds already on the exchange to protect an open
          position; new positions, spot purchases and deposits from a wallet are
          not available.
        </p>
      </details>
    </div>
  );
}

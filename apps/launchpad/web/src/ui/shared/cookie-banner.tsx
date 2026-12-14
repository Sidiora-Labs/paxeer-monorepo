'use client';

import { useState, useEffect, useLayoutEffect, useRef, useSyncExternalStore, type KeyboardEvent } from 'react';
import Link from 'next/link';
import { BOTTOM_NAV_BREAKPOINT_PX } from '@/shell/mobile-bottom-nav';
import { Button } from '@/ui/primitives';
import { RULES_AGREED_EVENT, rulesAgreed } from './platform-rules-modal';

const COOKIE_KEY = 'sidiora_cookie_consent';

/** The visitor's stored cookie choice on this device. */
export type CookieConsent = 'accepted' | 'declined';
/** Window event fired with the new choice as `detail` whenever the visitor makes one. */
export const COOKIE_CONSENT_EVENT = 'sidiora:cookie-consent';
/** Window event that reopens the notice with the stored choice shown. */
export const COOKIE_PREFERENCES_EVENT = 'sidiora:cookie-preferences';

/** The stored choice, or null while the visitor has not chosen (or storage is blocked). */
export function cookieConsent(): CookieConsent | null {
  try {
    const value = window.localStorage.getItem(COOKIE_KEY);
    return value === 'accepted' || value === 'declined' ? value : null;
  } catch {
    return null;
  }
}

/**
 * Optional (performance and targeting) cookies may be set only after an explicit
 * Accept; no choice and Decline both keep them off.
 */
export function optionalCookiesAllowed(): boolean {
  return cookieConsent() === 'accepted';
}

/** Reopens the cookie notice so the visitor can review or change the stored choice. */
export function openCookiePreferences() {
  window.dispatchEvent(new Event(COOKIE_PREFERENCES_EVENT));
}

/**
 * The persistent "Cookie preferences" entry: the footer and the cookie policy render it. It sits in a
 * line of text in both, so on phones it keeps that line and takes a 44 px hit area instead.
 */
export function CookiePreferencesButton({ className }: { className?: string }) {
  return (
    <button
      type="button"
      data-cookie-preferences=""
      onClick={openCookiePreferences}
      data-keeps-size
      className={className ? `sl-hit-area ${className}` : 'sl-hit-area'}
    >
      Cookie preferences
    </button>
  );
}

/**
 * Fixed bars that sit at the viewport bottom. The notice rises above any of them
 * that it would cover; bars that already offset themselves by
 * `--sl-cookie-banner-height` move above the notice on their own and are left out.
 */
const BOTTOM_BARS =
  '[data-floating-action], [data-create-action], [data-chain-action], [data-mobile-trade-cta]';
const BANNER_HEIGHT_VAR = '--sl-cookie-banner-height';
const RAIL = 'aside[aria-label="Navigation rail"]';

const CHOICE_LABEL: Record<CookieConsent, string> = { accepted: 'Accepted', declined: 'Declined' };

/**
 * Below the bottom-nav breakpoint the phone tab bar is pinned to the viewport
 * bottom, so the banner sits directly above it (bar height plus the safe-area
 * inset the bar pads with) and never covers its targets. From the breakpoint
 * up there is no bar and the notice floats at the lower left.
 */
export const COOKIE_BANNER_PHONE_BOTTOM_CLASS =
  'bottom-[calc(var(--sl-bottom-nav-height)+env(safe-area-inset-bottom,0rem))]';
export const COOKIE_BANNER_WIDE_BOTTOM_CLASS = 'bottom-3';

const PHONE_QUERY = `(max-width: ${BOTTOM_NAV_BREAKPOINT_PX - 0.02}px)`;

function subscribePhone(onChange: () => void) {
  if (typeof window.matchMedia !== 'function') return () => {};
  const query = window.matchMedia(PHONE_QUERY);
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
}
const phoneSnapshot = () =>
  typeof window.matchMedia === 'function' && window.matchMedia(PHONE_QUERY).matches;
const serverSnapshot = () => false;

export default function CookieBanner() {
  // 'first-visit' waits for a choice; 'preferences' was reopened and shows the stored one.
  const [mode, setMode] = useState<'first-visit' | 'preferences' | null>(null);
  const [stored, setStored] = useState<CookieConsent | null>(null);
  const visible = mode !== null;
  const bannerRef = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const phone = useSyncExternalStore(subscribePhone, phoneSnapshot, serverSnapshot);

  useLayoutEffect(() => {
    const banner = bannerRef.current;
    if (!visible || !banner) return;
    const root = document.documentElement.style;
    const update = () => {
      // From the breakpoint up the side rail is shown: the notice starts to its right.
      const rail = document.querySelector<HTMLElement>(RAIL);
      const railRight =
        rail && rail.getClientRects().length > 0 ? rail.getBoundingClientRect().right : 0;
      banner.style.left = railRight > 0 ? `calc(${railRight}px + 0.75rem)` : '';

      // Measure the bars at rest (no notice offset) and with the offset applied: a bar
      // that moves with the offset clears the notice by itself.
      banner.style.marginBottom = '';
      root.removeProperty(BANNER_HEIGHT_VAR);
      const bars = [...document.querySelectorAll<HTMLElement>(BOTTOM_BARS)].filter(
        (bar) =>
          !banner.contains(bar) &&
          bar.getClientRects().length > 0 &&
          window.getComputedStyle(bar).position === 'fixed'
      );
      const rest = bars.map((bar) => bar.getBoundingClientRect());
      root.setProperty(BANNER_HEIGHT_VAR, `${banner.offsetHeight}px`);
      const notice = banner.getBoundingClientRect();
      let lift = 0;
      bars.forEach((bar, index) => {
        const at = rest[index];
        if (Math.abs(bar.getBoundingClientRect().top - at.top) > 0.5) return;
        if (at.right <= notice.left || at.left >= notice.right) return;
        if (at.bottom <= notice.top || at.top >= notice.bottom) return;
        lift = Math.max(lift, notice.bottom - at.top);
      });
      banner.style.marginBottom = lift > 0 ? `${lift}px` : '';
      root.setProperty(BANNER_HEIGHT_VAR, `${banner.offsetHeight + lift}px`);
    };
    update();
    let frame = 0;
    const schedule = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        update();
      });
    };
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(schedule) : null;
    observer?.observe(banner);
    const rail = document.querySelector<HTMLElement>(RAIL);
    if (rail) observer?.observe(rail);
    // Bars that mount after the notice (a page finishing its load) move it too.
    const touchesBar = (node: Node) =>
      node instanceof Element && (node.matches(BOTTOM_BARS) || node.querySelector(BOTTOM_BARS) !== null);
    const mutations =
      typeof MutationObserver === 'function'
        ? new MutationObserver((records) => {
            if (records.some((record) => [...record.addedNodes, ...record.removedNodes].some(touchesBar)))
              schedule();
          })
        : null;
    mutations?.observe(document.body, { childList: true, subtree: true });
    window.addEventListener('resize', update);
    window.addEventListener('kindle:navigation-complete', update);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      observer?.disconnect();
      mutations?.disconnect();
      window.removeEventListener('resize', update);
      window.removeEventListener('kindle:navigation-complete', update);
      root.removeProperty(BANNER_HEIGHT_VAR);
    };
  }, [visible]);

  // The platform rules modal is the first-visit consent; the cookie banner
  // waits until it has been accepted so the two never stack on screen.
  useEffect(() => {
    let pending = false;
    try {
      pending = !window.localStorage.getItem(COOKIE_KEY);
    } catch {
      pending = true;
    }
    if (!pending) return;
    const show = () => setMode((current) => current ?? 'first-visit');
    if (rulesAgreed()) {
      show();
      return;
    }
    window.addEventListener(RULES_AGREED_EVENT, show);
    return () => window.removeEventListener(RULES_AGREED_EVENT, show);
  }, []);

  // "Cookie preferences" reopens the notice at any time, on every page.
  useEffect(() => {
    const reopen = () => {
      const active = document.activeElement;
      opener.current = active instanceof HTMLElement && active !== document.body ? active : null;
      setStored(cookieConsent());
      setMode('preferences');
    };
    window.addEventListener(COOKIE_PREFERENCES_EVENT, reopen);
    return () => window.removeEventListener(COOKIE_PREFERENCES_EVENT, reopen);
  }, []);

  // A reopened notice takes focus on the stored choice (or the first choice).
  useEffect(() => {
    if (mode !== 'preferences') return;
    const banner = bannerRef.current;
    const target =
      banner?.querySelector<HTMLElement>('button[aria-pressed="true"]') ??
      banner?.querySelector<HTMLElement>('button');
    target?.focus({ preventScroll: true });
  }, [mode]);

  if (!visible) return null;
  const reopened = mode === 'preferences';

  const close = () => {
    const target = opener.current;
    opener.current = null;
    setMode(null);
    if (reopened && target?.isConnected) target.focus({ preventScroll: true });
  };
  const choose = (value: CookieConsent) => {
    try {
      window.localStorage.setItem(COOKIE_KEY, value);
    } catch {
      /* storage blocked: hide for this page view */
    }
    setStored(value);
    window.dispatchEvent(new CustomEvent(COOKIE_CONSENT_EVENT, { detail: value }));
    close();
  };
  const closeOnEscape = (event: KeyboardEvent) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    close();
  };
  const accept = () => choose('accepted');
  const decline = () => choose('declined');

  return (
    <div
      ref={bannerRef}
      data-cookie-banner=""
      data-placement={phone ? 'above-bottom-nav' : 'viewport-bottom'}
      role="region"
      aria-label="Cookie preferences"
      onKeyDown={reopened ? closeOnEscape : undefined}
      className={`fixed left-3 right-3 z-[var(--sl-z-dropdown)] max-w-[calc(var(--sl-space)*90)] rounded-md sl-floating sl-floating-opaque p-[calc(var(--sl-space-2)-var(--sl-edge-width))] md:right-auto md:p-3 ${phone ? COOKIE_BANNER_PHONE_BOTTOM_CLASS : COOKIE_BANNER_WIDE_BOTTOM_CLASS}`}
    >
      <div className={reopened
        ? 'flex min-w-0 flex-col gap-1'
        : 'flex min-w-0 flex-wrap items-center gap-2 md:flex-col md:items-stretch md:gap-1'
      }>
        <p className={`relative whitespace-normal text-xs text-text-muted max-md:min-h-touch-target-min ${reopened ? '' : 'max-md:flex-[1_0_8rem]'}`}>
          We use cookies to improve your experience. See our{' '}
          <Link
            prefetch={false}
            href="/docs/privacy"
            className="text-text underline hover:text-text-muted max-md:after:absolute max-md:after:inset-0"
          >
            privacy policy
          </Link>
        </p>
        {reopened ? (
          <p data-cookie-choice="" className="whitespace-normal text-xs text-text">
            {stored ? `Current choice: ${CHOICE_LABEL[stored]}` : 'No choice saved on this device yet'}
          </p>
        ) : null}
        <div className="flex items-center gap-2 max-md:grow">
          <Button
            variant="secondary"
            size="sm"
            onClick={decline}
            aria-pressed={reopened ? stored === 'declined' : undefined}
            className="flex-1 bg-surface-3 max-md:px-2"
          >
            Decline
          </Button>
          <Button
            variant="primary"
            size="sm"
            onClick={accept}
            aria-pressed={reopened ? stored === 'accepted' : undefined}
            className="flex-1 max-md:px-2"
          >
            Accept
          </Button>
          {reopened ? (
            <Button variant="ghost" size="sm" onClick={close}>
              Close
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

// @vitest-environment jsdom
import React, { act } from 'react';
import { afterEach, beforeAll, beforeEach, expect, test } from 'vitest';
import { createRoot, type Root } from 'react-dom/client';
import * as cookieBanner from './cookie-banner';
import { RULES_AGREED_KEY } from './platform-rules-modal';
import { BOTTOM_NAV_BREAKPOINT_PX } from '@/shell/mobile-bottom-nav';

const CookieBanner = cookieBanner.default;
const api = cookieBanner as unknown as {
  cookieConsent?: () => 'accepted' | 'declined' | null;
  optionalCookiesAllowed?: () => boolean;
  openCookiePreferences?: () => void;
  COOKIE_CONSENT_EVENT?: string;
};

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let viewportHeight = 844;
function setViewport(width: number, height: number) {
  viewportHeight = height;
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: height });
  window.matchMedia = (query: string) => {
    const max = /max-width:\s*([\d.]+)px/.exec(query);
    const min = /min-width:\s*([\d.]+)px/.exec(query);
    const matches = (!max || width <= Number(max[1])) && (!min || width >= Number(min[1]));
    return {
      matches,
      media: query,
      onchange: null,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
      dispatchEvent: () => false,
    } as MediaQueryList;
  };
}

const mounted: Array<{ root: Root; container: HTMLElement }> = [];
function mount(node: React.ReactNode = <CookieBanner />) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(node));
  mounted.push({ root, container });
  return container;
}
function unmountAll() {
  for (const { root, container } of mounted.splice(0)) {
    act(() => root.unmount());
    container.remove();
  }
}
const notice = () => document.querySelector<HTMLElement>('[data-cookie-banner]');
const button = (label: string) =>
  [...(notice()?.querySelectorAll('button') ?? [])].find(item => item.textContent?.trim() === label);

/* A small layout model: jsdom computes no geometry, so each element declares its own box. */
type Box = { top: number; bottom: number; left: number; right: number };
const layouts = new Map<Element, () => Box | null>();
const prototypeDescriptors = {
  rect: Object.getOwnPropertyDescriptor(Element.prototype, 'getBoundingClientRect')!,
  rects: Object.getOwnPropertyDescriptor(Element.prototype, 'getClientRects')!,
  offsetHeight: Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight')!,
};
const NOTICE_HEIGHT = 96;
const NAV_HEIGHT = 56;
function noticeBox(element: HTMLElement): Box {
  const phone = element.dataset.placement === 'above-bottom-nav';
  const bottom =
    (phone ? viewportHeight - NAV_HEIGHT : viewportHeight - 12) -
    (parseFloat(element.style.marginBottom) || 0);
  const leftMatch = /^calc\(([\d.]+)px \+ 0\.75rem\)$/.exec(element.style.left);
  const left = leftMatch ? Number(leftMatch[1]) + 12 : 12;
  return { top: bottom - NOTICE_HEIGHT, bottom, left, right: phone ? window.innerWidth - 12 : left + 360 };
}
function boxOf(element: Element): Box | null {
  if (element instanceof HTMLElement && element.hasAttribute('data-cookie-banner')) return noticeBox(element);
  return layouts.get(element)?.() ?? null;
}
function installLayoutModel() {
  Object.defineProperty(Element.prototype, 'getBoundingClientRect', {
    configurable: true,
    value(this: Element) {
      const box = boxOf(this) ?? { top: 0, bottom: 0, left: 0, right: 0 };
      return { ...box, x: box.left, y: box.top, width: box.right - box.left, height: box.bottom - box.top, toJSON() {} };
    },
  });
  Object.defineProperty(Element.prototype, 'getClientRects', {
    configurable: true,
    value(this: Element) {
      const box = boxOf(this);
      return box ? [box] : [];
    },
  });
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
    configurable: true,
    get(this: HTMLElement) {
      return this.hasAttribute('data-cookie-banner') ? NOTICE_HEIGHT : 0;
    },
  });
}
function restoreLayoutModel() {
  Object.defineProperty(Element.prototype, 'getBoundingClientRect', prototypeDescriptors.rect);
  Object.defineProperty(Element.prototype, 'getClientRects', prototypeDescriptors.rects);
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', prototypeDescriptors.offsetHeight);
  layouts.clear();
}
function place(attributes: Record<string, string>, box: () => Box | null, tag = 'div') {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  element.style.position = 'fixed';
  document.body.appendChild(element);
  layouts.set(element, box);
  return element;
}
const bannerVar = () =>
  parseFloat(document.documentElement.style.getPropertyValue('--sl-cookie-banner-height')) || 0;
const overlaps = (a: Box, b: Box) =>
  a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

beforeEach(() => {
  window.localStorage.clear();
  window.localStorage.setItem(RULES_AGREED_KEY, Date.now().toString());
  setViewport(390, 844);
});
afterEach(() => {
  unmountAll();
  restoreLayoutModel();
  document.body.innerHTML = '';
  document.documentElement.removeAttribute('style');
  window.localStorage.clear();
});

function cookieDeclineIsHonoured() {
  expect(typeof api.cookieConsent).toBe('function');
  expect(typeof api.optionalCookiesAllowed).toBe('function');
  expect(typeof api.openCookiePreferences).toBe('function');
  const choices: unknown[] = [];
  const record = (event: Event) => choices.push((event as CustomEvent).detail);
  window.addEventListener(api.COOKIE_CONSENT_EVENT!, record);
  try {
    // First visit: nothing is stored and optional cookies stay off until a choice is made.
    mount();
    expect(api.cookieConsent!()).toBeNull();
    expect(api.optionalCookiesAllowed!()).toBe(false);
    act(() => button('Decline')!.click());
    expect(notice()).toBeNull();
    expect(window.localStorage.getItem('sidiora_cookie_consent')).toBe('declined');
    expect(api.cookieConsent!()).toBe('declined');
    expect(api.optionalCookiesAllowed!()).toBe(false);
    expect(choices).toEqual(['declined']);

    // A later page view keeps the decision: the notice does not come back by itself.
    unmountAll();
    mount();
    expect(notice()).toBeNull();

    // Reopened, the notice shows the stored choice and lets the visitor change it.
    act(() => api.openCookiePreferences!());
    expect(notice()).not.toBeNull();
    expect(notice()!.textContent).toContain('Declined');
    expect(button('Decline')!.getAttribute('aria-pressed')).toBe('true');
    expect(button('Accept')!.getAttribute('aria-pressed')).toBe('false');
    act(() => button('Accept')!.click());
    expect(notice()).toBeNull();
    expect(api.cookieConsent!()).toBe('accepted');
    expect(api.optionalCookiesAllowed!()).toBe(true);

    // Declining again withdraws the consent.
    act(() => api.openCookiePreferences!());
    expect(button('Accept')!.getAttribute('aria-pressed')).toBe('true');
    act(() => button('Decline')!.click());
    expect(api.cookieConsent!()).toBe('declined');
    expect(api.optionalCookiesAllowed!()).toBe(false);
    expect(choices).toEqual(['declined', 'accepted', 'declined']);

    // An unknown stored value is no consent.
    window.localStorage.setItem('sidiora_cookie_consent', 'yes');
    expect(api.cookieConsent!()).toBeNull();
    expect(api.optionalCookiesAllowed!()).toBe(false);
  } finally {
    window.removeEventListener(api.COOKIE_CONSENT_EVENT!, record);
  }
}
test(cookieDeclineIsHonoured.name, cookieDeclineIsHonoured);

function cookieNoticeLeavesRailAndActionBarsReachable() {
  installLayoutModel();

  // Desktop: the notice starts to the right of the side rail, collapsed or expanded.
  setViewport(1440, 900);
  let railWidth = 56;
  const rail = place({ 'aria-label': 'Navigation rail' }, () => ({ top: 0, bottom: 900, left: 0, right: railWidth }), 'aside');
  mount();
  const wide = notice()!;
  expect(wide.dataset.placement).toBe('viewport-bottom');
  expect(overlaps(noticeBox(wide), rail.getBoundingClientRect())).toBe(false);
  railWidth = 232;
  act(() => window.dispatchEvent(new Event('resize')));
  expect(overlaps(noticeBox(wide), rail.getBoundingClientRect())).toBe(false);
  unmountAll();
  rail.remove();
  layouts.clear();

  // Phone: the rail is hidden; a fixed action bar above the tab bar stays uncovered.
  setViewport(390, 844);
  const navTop = 844 - NAV_HEIGHT;
  place({ 'aria-label': 'Mobile navigation' }, () => ({ top: navTop, bottom: 844, left: 0, right: 390 }), 'nav');
  const createBar = place({ 'data-create-action': '' }, () => ({ top: navTop - 8 - 72, bottom: navTop - 8, left: 16, right: 374 }));
  // A floating action that already offsets itself by the notice height moves above it on its own.
  const fab = place({ 'data-floating-action': '' }, () => {
    const bottom = navTop - 16 - bannerVar();
    return { top: bottom - 56, bottom, left: 318, right: 374 };
  });
  mount();
  const phone = notice()!;
  expect(phone.dataset.placement).toBe('above-bottom-nav');
  expect(phone.style.left).toBe('');
  expect(overlaps(noticeBox(phone), createBar.getBoundingClientRect())).toBe(false);
  expect(overlaps(noticeBox(phone), fab.getBoundingClientRect())).toBe(false);
  // The page reserves the notice plus its lift, so content scrolls clear of both.
  expect(bannerVar()).toBe(navTop - noticeBox(phone).top);

  // Repeated layout passes settle instead of pushing the notice further up.
  const settled = noticeBox(phone).top;
  for (let pass = 0; pass < 3; pass += 1) act(() => window.dispatchEvent(new Event('resize')));
  expect(noticeBox(phone).top).toBe(settled);
  expect(overlaps(noticeBox(phone), fab.getBoundingClientRect())).toBe(false);

  // Without the action bar the notice returns to its place above the tab bar.
  createBar.remove();
  act(() => window.dispatchEvent(new Event('kindle:navigation-complete')));
  expect(noticeBox(phone).bottom).toBe(navTop);
  expect(bannerVar()).toBe(NOTICE_HEIGHT);
  expect(BOTTOM_NAV_BREAKPOINT_PX).toBeGreaterThan(390);
}
test(cookieNoticeLeavesRailAndActionBarsReachable.name, cookieNoticeLeavesRailAndActionBarsReachable);

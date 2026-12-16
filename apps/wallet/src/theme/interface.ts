/**
 * The interface decision. The phone interface is used when `INTERFACE_QUERY` matches,
 * the desktop interface otherwise. A pre-paint script writes the answer, and the
 * platform, on the root element (`<html data-interface data-platform>`); the client
 * reads it from there, so the server never renders anything interface-specific.
 */
// Namespace import: the root layout (a server module) imports the bootstrap script from this
// file, and the hooks below only ever run on the client.
import * as React from 'react';

export type Interface = 'phone' | 'desktop';
export type Platform = 'ios' | 'android';

/** Matches → phone interface. */
export const INTERFACE_QUERY = '(max-width: 767px), (pointer: coarse) and (max-height: 599px)';
export const COARSE_POINTER_QUERY = '(pointer: coarse)';

export const INTERFACE_ATTRIBUTE = 'data-interface';
export const INTERFACE_POINTER_ATTRIBUTE = 'data-interface-pointer';
export const PLATFORM_ATTRIBUTE = 'data-platform';
export const INPUT_ATTRIBUTE = 'data-input';

/** Every pointer type follows the interface query. */
export function decideInterface(matches: boolean): Interface {
  return matches ? 'phone' : 'desktop';
}

/** Updates the live interface and notifies subscribers through the root observer. */
export function writeInterfaceAttribute(next: Interface): void {
  const root = document.documentElement;
  const coarse =
    typeof window.matchMedia === 'function' && window.matchMedia(COARSE_POINTER_QUERY).matches;
  root.setAttribute(INTERFACE_POINTER_ATTRIBUTE, coarse ? 'coarse' : 'fine');
  root.setAttribute(INTERFACE_ATTRIBUTE, next);
}

/** Platform signals include Android's desktop-site mode and iPadOS's desktop user agent. */
export function platformFromUserAgent(
  userAgent: string | undefined | null,
  maxTouchPoints = 0,
  platform?: string | null
): Platform {
  const agent = userAgent ?? '';
  if (platform === 'Android' || /android/i.test(agent)) return 'android';
  if (/iPhone|iPad|iPod/i.test(agent) || (/Macintosh/i.test(agent) && maxTouchPoints > 1)) {
    return 'ios';
  }
  return /Linux/i.test(agent) && maxTouchPoints > 0 ? 'android' : 'ios';
}

/** Runs in the page before first paint; self-contained (serialised with `toString`). */
function writeInterface(
  query: string,
  coarseQuery: string,
  detectPlatform: typeof platformFromUserAgent
): void {
  var root = document.documentElement;
  var phone = true;
  var coarse = false;
  try {
    phone = typeof window.matchMedia === 'function' ? window.matchMedia(query).matches : true;
    coarse = typeof window.matchMedia === 'function' && window.matchMedia(coarseQuery).matches;
  } catch (_error) {
    phone = true;
  }
  root.setAttribute('data-interface', phone ? 'phone' : 'desktop');
  root.setAttribute('data-interface-pointer', coarse ? 'coarse' : 'fine');
  var device = typeof navigator !== 'undefined' ? navigator : undefined;
  root.setAttribute(
    'data-platform',
    detectPlatform(
      device?.userAgent,
      device?.maxTouchPoints,
      (device as (Navigator & { userAgentData?: { platform?: string } }) | undefined)?.userAgentData
        ?.platform
    )
  );
  // Input flag: Tab sets `keyboard`, a pointer press sets `pointer` (the kit's `kbd:` variant).
  if (root.getAttribute('data-input') === null) root.setAttribute('data-input', 'pointer');
  if (!(window as unknown as { __walletInputFlag?: boolean }).__walletInputFlag) {
    (window as unknown as { __walletInputFlag?: boolean }).__walletInputFlag = true;
    document.addEventListener(
      'keydown',
      function (event) {
        if (event.key === 'Tab') root.setAttribute('data-input', 'keyboard');
      },
      true
    );
    document.addEventListener(
      'pointerdown',
      function () {
        root.setAttribute('data-input', 'pointer');
      },
      true
    );
  }
}

/** Inline pre-paint script: sets `<html data-interface data-platform data-input>` and keeps `data-input` current. */
export function interfaceBootstrapScript(): string {
  return `(${writeInterface.toString()})(${JSON.stringify(INTERFACE_QUERY)},${JSON.stringify(COARSE_POINTER_QUERY)},${platformFromUserAgent.toString()});`.replace(
    /</g,
    '\\u003c'
  );
}

function readAttribute<T extends string>(name: string, allowed: readonly T[]): T | null {
  if (typeof document === 'undefined') return null;
  const value = document.documentElement.getAttribute(name);
  return value !== null && (allowed as readonly string[]).includes(value) ? (value as T) : null;
}

/** The interface written on the root element, or null when there is none yet. */
export function readInterface(): Interface | null {
  return readAttribute<Interface>(INTERFACE_ATTRIBUTE, ['phone', 'desktop']);
}

/** The platform written before paint, or the same platform detection when no attribute exists. */
export function readPlatform(): Platform {
  return (
    readAttribute<Platform>(PLATFORM_ATTRIBUTE, ['ios', 'android']) ??
    platformFromUserAgent(
      typeof navigator !== 'undefined' ? navigator.userAgent : null,
      typeof navigator !== 'undefined' ? navigator.maxTouchPoints : 0,
      typeof navigator !== 'undefined'
        ? (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData
            ?.platform
        : undefined
    )
  );
}

function subscribeRoot(onChange: () => void): () => void {
  if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') {
    return () => undefined;
  }
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: [INTERFACE_ATTRIBUTE, PLATFORM_ATTRIBUTE],
  });
  return () => observer.disconnect();
}

const serverInterface = (): Interface | null => null;
const serverPlatform = (): Platform => 'ios';

/** The interface of this page: null on the server and before the attribute is read. */
export function useInterface(): Interface | null {
  return React.useSyncExternalStore(subscribeRoot, readInterface, serverInterface);
}

/** `android` when the user agent names Android, else `ios` (`ios` on the server). */
export function usePlatform(): Platform {
  return React.useSyncExternalStore(subscribeRoot, readPlatform, serverPlatform);
}

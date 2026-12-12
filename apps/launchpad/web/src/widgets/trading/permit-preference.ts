import { useSyncExternalStore } from 'react';

const key = 'incipio:exact-permits:125';
let fallback: boolean | undefined;

function subscribe(update: () => void) {
  window.addEventListener('storage', update);
  window.addEventListener(key, update);
  return () => {
    window.removeEventListener('storage', update);
    window.removeEventListener(key, update);
  };
}

function read() {
  if (fallback !== undefined) return fallback;
  try { return localStorage.getItem(key) === 'true'; }
  catch { return false; }
}

export function setExactPermits(enabled: boolean) {
  try {
    localStorage.setItem(key, String(enabled));
    fallback = undefined;
  } catch { fallback = enabled; }
  window.dispatchEvent(new Event(key));
}

export function useExactPermits() {
  return useSyncExternalStore(subscribe, read, () => false);
}

export function permissionText(symbol: string, amount: string, exact: boolean, action = 'sale') {
  return exact
    ? `Sign a 2-minute permit for exactly ${amount} ${symbol}, then confirm the ${action}.`
    : `One-time permission for unlimited ${symbol} spending, then one confirmation per trade.`;
}

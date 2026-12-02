'use client';

import { useEffect, useState } from 'react';
import { isPasskeySupported } from '@/lib/wallet/v2/passkey';
import { useInterface } from '@/theme/interface';

/** Whether this browser can use a passkey for the wallet's lock: null while it is being checked. */
export function usePasskeySupport(): boolean | null {
  const [supported, setSupported] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    const credentials = typeof navigator === 'undefined' ? undefined : navigator.credentials;
    const PublicKeyCredential =
      typeof window === 'undefined'
        ? undefined
        : (window as { PublicKeyCredential?: unknown }).PublicKeyCredential;
    isPasskeySupported({ credentials, PublicKeyCredential } as Parameters<
      typeof isPasskeySupported
    >[0])
      .then((value) => live && setSupported(value))
      .catch(() => live && setSupported(false));
    return () => {
      live = false;
    };
  }, []);
  return supported;
}

const COARSE = '(pointer: coarse)';

/** The on-screen keypad shows on a phone, and on the desktop interface only for a coarse pointer. */
export function useShowKeypad(): boolean {
  const ui = useInterface();
  const [coarse, setCoarse] = useState(false);
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const query = window.matchMedia(COARSE);
    setCoarse(query.matches);
    const change = () => setCoarse(query.matches);
    query.addEventListener?.('change', change);
    return () => query.removeEventListener?.('change', change);
  }, []);
  return ui !== 'desktop' || coarse;
}

/** Counts a wait given in seconds down to zero, once per second (display only; the provider sets the wait). */
export function useCountdown(seconds: number | undefined): number {
  const [left, setLeft] = useState(Math.max(0, Math.ceil(seconds ?? 0)));
  useEffect(() => {
    setLeft(Math.max(0, Math.ceil(seconds ?? 0)));
  }, [seconds]);
  useEffect(() => {
    if (left <= 0) return;
    const timer = window.setTimeout(() => setLeft((value) => Math.max(0, value - 1)), 1000);
    return () => window.clearTimeout(timer);
  }, [left]);
  return left;
}

export function formatPinWait(seconds: number): string {
  const remaining = Math.max(0, Math.ceil(seconds));
  return `${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, '0')}`;
}

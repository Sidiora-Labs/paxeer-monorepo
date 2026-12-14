'use client';

import { useEffect, useSyncExternalStore } from 'react';
import { useSearchParams } from 'next/navigation';
import { pnlApiUrl } from '@/core/sdk-config';

export interface Arrival {
  arrivalId: string;
  inviter: string;
  expiresAt: number;
}

const key = 'incipio.referral.v1';
const changed = 'incipio:referral';
let memory: string | null = null;
let latest = 0;

function read() {
  try { return localStorage.getItem(key); } catch { return memory; }
}

function store(arrival: Arrival | null) {
  memory = arrival && JSON.stringify(arrival);
  try {
    if (memory) localStorage.setItem(key, memory);
    else localStorage.removeItem(key);
  } catch { /* Private browsing can restrict storage. */ }
  window.dispatchEvent(new Event(changed));
}

function valid(value: unknown): value is Arrival {
  if (!value || typeof value !== 'object') return false;
  const a = value as Partial<Arrival>;
  return typeof a.arrivalId === 'string' &&
    /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(a.arrivalId) &&
    typeof a.inviter === 'string' && /^0x[\da-f]{4}…[\da-f]{4}$/i.test(a.inviter) &&
    typeof a.expiresAt === 'number' && Number.isSafeInteger(a.expiresAt);
}

function parse(raw: string | null): Arrival | null {
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    return valid(value) ? value : null;
  } catch { return null; }
}

export function forgetArrival(id: string) {
  if (parse(read())?.arrivalId === id) store(null);
}

export async function captureArrival() {
  const url = new URL(location.href);
  const codes = url.searchParams.getAll('ref');
  if (!codes.length) return;
  url.searchParams.delete('ref');
  history.replaceState(history.state, '', url.href);
  if (codes.length !== 1 || !/^[\w-]{12}$/.test(codes[0])) return;

  const visit = ++latest;
  try {
    const response = await fetch(pnlApiUrl('/v2/me/referrals:click?arrival=true'), {
      method: 'POST', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
      body: JSON.stringify({ code: codes[0] }),
    });
    if (!response.ok) return;
    const data: unknown = await response.json();
    if (visit !== latest || !valid(data) || data.expiresAt * 1000 <= Date.now()) return;
    const { arrivalId, inviter, expiresAt } = data;
    store({ arrivalId, inviter, expiresAt });
  } catch { /* A failed anonymous request must not block navigation. */ }
}

function subscribe(update: () => void) {
  window.addEventListener(changed, update);
  window.addEventListener('storage', update);
  return () => {
    window.removeEventListener(changed, update);
    window.removeEventListener('storage', update);
  };
}

export function useArrival() {
  const raw = useSyncExternalStore(subscribe, read, () => null);
  const arrival = parse(raw);
  useEffect(() => {
    const stored = parse(raw);
    if (!stored) return;
    const expire = () => {
      if (Date.now() >= stored.expiresAt * 1000) forgetArrival(stored.arrivalId);
    };
    const timer = setTimeout(expire, Math.max(0, stored.expiresAt * 1000 - Date.now()));
    window.addEventListener('pageshow', expire);
    return () => { clearTimeout(timer); window.removeEventListener('pageshow', expire); };
  }, [raw]);
  return arrival && arrival.expiresAt * 1000 > Date.now() ? arrival : null;
}

export function ReferralCapture() {
  const params = useSearchParams();
  useEffect(() => { void captureArrival(); }, [params]);
  return null;
}

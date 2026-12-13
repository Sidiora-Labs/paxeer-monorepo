'use client';

import { useCallback, useSyncExternalStore } from 'react';

interface AuthModalState {
  connectOnly?: boolean;
  open: boolean;
  reason: string | null;
}

let state: AuthModalState = { open: false, reason: null };
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function getSnapshot(): AuthModalState {
  return state;
}

const serverSnapshot: AuthModalState = { open: false, reason: null };

function getServerSnapshot(): AuthModalState {
  return serverSnapshot;
}

/** Plain sentences for the short reason keys callers pass; any other key-like reason is not shown. */
const reasonCopy: Record<string, string> = {
  watchlist: 'Sign in to save your watchlist',
  rewards: 'Sign in to see your rewards',
  trade: 'Connect wallet to trade',
  create: 'Connect a wallet to create your coin',
  'ticker-holdings': 'Sign in to see your holdings',
  'terminal-position': 'Sign in to see your position',
};

export function readableReason(reason: string | null | undefined): string | null {
  if (!reason) return null;
  if (Object.hasOwn(reasonCopy, reason)) return reasonCopy[reason];
  return /\s/.test(reason.trim()) ? reason.trim().replace(/\.$/, '') : null;
}

/** Open the sign-in modal from anywhere (event handlers, transports, non-React code). */
export function openAuthModal(reason?: string): void {
  state = { open: true, connectOnly: reason === 'trade' || reason === 'create', reason: readableReason(reason) };
  emit();
}

// The dialog owner can unmount when wallet state changes. Keep the pending
// notification with the modal until the toast layer is visible again.
let onClose: (() => void) | undefined;

export function afterAuthModalClose(callback: () => void) {
  if (state.open) onClose = callback;
  else callback();
}

export function closeAuthModal(): void {
  if (!state.open && state.reason === null) return;
  state = { open: false, reason: null };
  const callback = onClose;
  onClose = undefined;
  emit();
  callback?.();
}

export function useAuthModal(): {
  connectOnly?: boolean;
  open: boolean;
  reason: string | null;
  openModal: (reason?: string) => void;
  close: () => void;
} {
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  const openModal = useCallback((reason?: string) => openAuthModal(reason), []);
  const close = useCallback(() => closeAuthModal(), []);
  return { ...snapshot, openModal, close };
}

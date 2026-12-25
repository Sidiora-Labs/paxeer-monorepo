'use client';

/**
 * Reads and writes the choice between this wallet and the new Paxeer Wallet (see newWalletBoot.ts for the keys).
 * When storage is blocked the choice lives in memory for the page, so the pop-up and the card still work.
 */

import {
  newWalletLocalStorage,
  newWalletSessionStorage,
  newWalletStorageKeys,
} from './new-wallet-storage';

export const NEW_WALLET_URL = '/next/';
const { CHOICE_KEY, OPENED_KEY, SESSION_PREFIX } = newWalletStorageKeys;
export const SNOOZE_MS = 7 * 24 * 60 * 60 * 1000;

export type SessionFlag = 'classic' | 'handoff' | 'bounced' | 'prompted';
interface Choice {
  readonly choice: 'new' | 'later';
  readonly at: number;
}
interface Memory {
  s: Partial<Record<SessionFlag, 1>>;
  initial?: string;
  choice?: Choice | null;
}

function memory(): Memory {
  const w = window as unknown as { __paxeerNewWallet?: Memory };
  if (!w.__paxeerNewWallet) w.__paxeerNewWallet = { s: {} };
  if (!w.__paxeerNewWallet.s) w.__paxeerNewWallet.s = {};
  return w.__paxeerNewWallet;
}

function parse(raw: string | null): Choice | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<Choice> | null;
    if (value && (value.choice === 'new' || value.choice === 'later') && typeof value.at === 'number') {
      return { choice: value.choice, at: value.at };
    }
  } catch {
    /* an unreadable value counts as no choice */
  }
  return null;
}

export function readChoice(): Choice | null {
  try {
    const stored = newWalletLocalStorage.getItem(CHOICE_KEY);
    if (stored !== null) return parse(stored);
  } catch {
    /* blocked storage: the page's own memory */
  }
  return memory().choice ?? null;
}

function writeChoice(choice: Choice): void {
  memory().choice = choice;
  try {
    newWalletLocalStorage.setItem(CHOICE_KEY, JSON.stringify(choice));
  } catch {
    /* kept in memory for this page */
  }
}

function readOpened(): number {
  try {
    return Number(newWalletLocalStorage.getItem(OPENED_KEY)) || 0;
  } catch {
    return 0;
  }
}

/** The choice is the new wallet and the new app has reached its Home since it was made. */
export function newWalletChosen(): boolean {
  const choice = readChoice();
  const opened = readOpened();
  return choice?.choice === 'new' && opened > 0 && opened >= choice.at;
}

export function sessionFlag(flag: SessionFlag): boolean {
  if (memory().s[flag]) return true;
  try {
    return newWalletSessionStorage.getItem(SESSION_PREFIX + flag) === '1';
  } catch {
    return false;
  }
}

export function setSessionFlag(flag: SessionFlag): void {
  memory().s[flag] = 1;
  try {
    newWalletSessionStorage.setItem(SESSION_PREFIX + flag, '1');
  } catch {
    /* kept in memory for this page */
  }
}

/** The page was opened with a query or a fragment (a deep link, a request, a hand-off). */
export function openedByLink(): boolean {
  const initial = memory().initial;
  return typeof initial === 'string' ? initial.length > 0 : false;
}

/** "Switch to the new wallet": remember it as pending, then open the new app. */
export function switchToNewWallet(): void {
  writeChoice({ choice: 'new', at: Date.now() });
  window.location.assign(NEW_WALLET_URL);
}

/** "Not now": the pop-up stays away for seven days. */
export function postponeNewWallet(): void {
  writeChoice({ choice: 'later', at: Date.now() });
}

/** Whether the pop-up may be offered in this page now (only where the boot script ran, see newWalletBoot.ts). */
export function promptDue(now = Date.now()): boolean {
  if (typeof memory().initial !== 'string') return false;
  if (openedByLink() || sessionFlag('classic') || sessionFlag('handoff') || sessionFlag('prompted')) return false;
  const choice = readChoice();
  if (choice?.choice === 'new') return false;
  if (choice?.choice === 'later' && now - choice.at < SNOOZE_MS) return false;
  return true;
}

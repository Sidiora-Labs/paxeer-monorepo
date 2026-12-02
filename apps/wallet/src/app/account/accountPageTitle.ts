import { useEffect, useState } from 'react';
import { en, getMessages, type MessageCatalog } from '@/lib/locale/messages';
import { preferencesRepository } from '@/platform/storage/repositories';

/**
 * The account pages sit outside the language provider: their words come from the catalogue of
 * the stored language (English on the server and when nothing is stored).
 */
export function accountWords(): MessageCatalog['settings'] {
  if (typeof window === 'undefined') return en.settings;
  try {
    return getMessages(preferencesRepository.read().language).settings;
  } catch {
    return en.settings;
  }
}

/** The words of the account pages: English for the first render, then the stored language. */
export function useAccountWords(): MessageCatalog['settings'] {
  const [words, setWords] = useState<MessageCatalog['settings']>(en.settings);
  useEffect(() => setWords(accountWords()), []);
  return words;
}

function pathOf(pathname: string | null): string {
  return (pathname ?? '').replace(/^\/wallet(?=\/)/, '').replace(/\/+$/, '') || '/account';
}

/** Title of an account page by its path (the base path and a trailing slash removed). */
export function accountPageTitle(pathname: string | null, words: MessageCatalog['settings'] = en.settings): string {
  const path = pathOf(pathname);
  if (path === '/account/history') return words.accountHistory;
  if (path === '/account/plan') return words.accountMove;
  return words.accountTitle;
}

/** The back link of an account page on the desktop: the account page, or the wallet from it. */
export function accountPageBack(
  pathname: string | null,
  words: MessageCatalog['settings'] = en.settings
): { href: string; label: string } {
  const path = pathOf(pathname);
  return path === '/account' || !path.startsWith('/account/')
    ? { href: '/', label: words.backToWallet }
    : { href: '/account', label: words.accountTitle };
}

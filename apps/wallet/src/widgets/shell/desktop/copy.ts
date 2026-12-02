'use client';

/**
 * Wording of the desktop frame. The frame is also drawn on pages outside the wallet's
 * locale provider (surfaces, account, privacy); there it falls back to the English catalogue.
 */
import type { ShellRoute, ShellRouteName } from '@/domains/shell';
import { en, type MessageCatalog } from '@/lib/locale/messages';
import { useLocale } from '@/providers/LocaleProvider';

export interface DesktopCopy {
  desktop: MessageCatalog['desktop'];
  nav: MessageCatalog['nav'];
  common: MessageCatalog['common'];
  settings: MessageCatalog['settings'];
}

function pick(t: MessageCatalog | undefined): DesktopCopy {
  return {
    desktop: t?.desktop ?? en.desktop,
    nav: t?.nav ?? en.nav,
    common: t?.common ?? en.common,
    settings: t?.settings ?? en.settings,
  };
}

export function useDesktopCopy(): DesktopCopy {
  // useLocale throws outside its provider; it is called on every render, so the hook order holds.
  try {
    return pick(useLocale().t);
  } catch {
    return pick(undefined);
  }
}

/** Fills `{name}` placeholders. */
export function fill(text: string, values: Readonly<Record<string, string>>): string {
  return text.replace(/\{(\w+)\}/g, (all, key: string) => values[key] ?? all);
}

/** The title of a route when its view has set none. */
export function routeTitle(route: ShellRoute, copy: DesktopCopy): string {
  if (route.name === 'settings') {
    if (route.page === 'preferences/currency') return copy.settings.currency;
    if (route.page === 'preferences/language') return copy.settings.language;
  }
  const titles: Record<ShellRouteName, string> = {
    portfolio: copy.desktop.wallet,
    swap: copy.nav.swap,
    transactions: copy.nav.activity,
    discover: copy.nav.discover,
    send: copy.nav.send,
    receive: copy.nav.receive,
    pns: copy.desktop.names,
    settings: copy.settings.title,
    contacts: copy.nav.contacts,
    'token-detail': 'symbol' in route && route.symbol ? route.symbol : copy.desktop.token,
    'tx-detail': copy.desktop.transaction,
    accounts: copy.desktop.accounts,
    'swap-review': copy.desktop.review,
    'manage-tokens': copy.desktop.manageTokens,
    'discover-tokens': copy.desktop.tokens,
  };
  return titles[route.name];
}

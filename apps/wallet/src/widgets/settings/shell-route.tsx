'use client';

/** Shell registration of this view directory. View tasks edit only this file. */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useInterface } from '@/theme/interface';
import { useLocale } from '@/providers/LocaleProvider';
import {
  registerShellRoute,
  registryConfig,
  shellPageComponent,
} from '@/widgets/shell/registerShellRoute';
import {
  fromHistoryState,
  pushSheetPage as pageLocation,
  toHistoryState,
  toUrl,
  type ShellHistoryState,
} from '@/widgets/shell/navigator';
import { useFrameInfo, useShell, useShellHeader } from '@/widgets/shell/useShell';
import { contactsShellPages } from '@/widgets/contacts/shell-route';
import { securityDesktopPages, securityShellPages } from '@/widgets/security';
import { AccountDetails } from '@/widgets/accounts/AccountDetails';
import { SettingsWidget } from './SettingsWidget';
import { highlightSettingsRow } from './SettingsSearch';
import type { SettingsIndexEntry } from './settingsIndex';
import { SETTINGS_PAGES } from './settingsPages';

const SEARCH_DEBOUNCE_MS = 250;
/** The contacts forms on the desktop (the contacts module's `contactsDesktopPages`, imported once it lands). */
const CONTACTS_DESKTOP_PAGES = {
  'contacts/new': { form: 'dialog', width: 420 },
  'contacts/edit/:id': { form: 'dialog', width: 420 },
} as const;
/** The first section of the desktop list (Display preferences). */
const FIRST_SECTION = 'preferences';
/** The split's own breakpoint (`lg`): list and pane side by side from here. */
const SPLIT_QUERY = '(min-width: 1024px)';

const hasSettingsPage = (slug: string) => Boolean(shellPageComponent('settings', slug));

export function replaceInitialSettingsPage() {
  const state = window.history.state as Partial<ShellHistoryState> | null;
  const current = state?.paxportSession && fromHistoryState(state, state.paxportSession);
  if (!current || !state?.paxportSession) throw new Error('Settings navigation is not ready');
  const next = pageLocation(current.location, FIRST_SECTION, registryConfig);
  const updated = toHistoryState(next, state.paxportSession, current.depth);
  window.history.replaceState(updated, '', toUrl(next));
  window.dispatchEvent(new PopStateEvent('popstate', { state: updated }));
}

export function useInitialSettingsSection(split: boolean) {
  const { location } = useShell();
  const top = location.sheets.at(-1)?.at(-1)?.route;
  const topPage = top && top.name === 'settings' && 'page' in top ? top.page : undefined;
  const rootId = location.sheets.at(-1)?.find((frame) => frame.route.name === 'settings')?.id;
  const selectedFor = useRef<string | null>(null);
  useEffect(() => {
    if (!rootId) {
      selectedFor.current = null;
      return;
    }
    if (!split || topPage || !rootId || selectedFor.current === rootId) return;
    if (!hasSettingsPage(FIRST_SECTION)) return;
    selectedFor.current = rootId;
    replaceInitialSettingsPage();
  }, [split, topPage, rootId]);
}

function SettingsRoute() {
  const { t } = useLocale();
  const { pushSheetPage, push, replace, location, toast } = useShell();
  const frame = useFrameInfo();
  const [query, setQuery] = useState('');
  const [debounced, setDebounced] = useState('');

  useEffect(() => {
    const id = setTimeout(() => setDebounced(query.trim()), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(id);
  }, [query]);

  const cancel = useCallback(() => {
    setQuery('');
    setDebounced('');
    const active = document.activeElement;
    if (active instanceof HTMLElement) active.blur();
  }, []);

  // The search row draws its own Cancel (it clears the query and drops the focus).
  useShellHeader(
    {
      variant: 'sheet-root-search',
      title: t.settings.title,
      largeTitle: true,
      search: {
        value: query,
        placeholder: t.settings.searchPlaceholder,
        onChange: setQuery,
      },
    },
    [query, t]
  );

  const openPage = useCallback((slug: string) => pushSheetPage(slug), [pushSheetPage]);

  // Desktop: the open pane is the top Settings page of the top sheet; a section chosen while
  // a pane is open takes that pane's place (no deeper stack of panes).
  const top = location.sheets.at(-1)?.at(-1)?.route;
  const topPage = top && top.name === 'settings' && 'page' in top ? top.page : undefined;
  const currentPage = topPage ? topPage.split('/')[0] : null;
  const selectSection = useCallback(
    (slug: string) => {
      if (topPage && !topPage.includes('/')) replace({ name: 'settings', page: slug });
      else pushSheetPage(slug);
    },
    [topPage, replace, pushSheetPage]
  );
  const desktop = useInterface() === 'desktop';
  useInitialSettingsSection(
    desktop &&
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia(SPLIT_QUERY).matches
  );

  const selectResult = useCallback(
    (entry: SettingsIndexEntry) => {
      cancel();
      if (entry.slug) pushSheetPage(entry.slug);
      if (entry.row) highlightSettingsRow(entry.row, entry.slug ? 450 : 50);
    },
    [cancel, pushSheetPage]
  );

  return (
    <SettingsWidget
      // Re-read on return from a page (the frame turns top again): currency, mode, contacts.
      refreshKey={frame?.isTop ? 1 : 0}
      query={debounced}
      hasPage={hasSettingsPage}
      onOpenPage={openPage}
      onOpenAgentWallets={() => push({ name: 'agent-wallets' })}
      onSelectResult={selectResult}
      currentPage={currentPage}
      onSelectSection={selectSection}
      notify={(text) => toast({ title: text })}
    />
  );
}

// Settings is a page frame above the Accounts host frame: parent 'accounts'.
// The contacts pages come from the contacts module; Settings' own pages stand beside the spread.
registerShellRoute({
  screen: 'settings',
  kind: 'sheet',
  parent: 'accounts',
  component: SettingsRoute,
  pages: {
    ...SETTINGS_PAGES,
    account: AccountDetails,
    ...contactsShellPages,
    ...securityShellPages,
  },
  // Desktop: pages are panes beside the list; Account details and the RPC form are 420 dialogs,
  // currency and language 320 listbox popovers at their rows.
  desktop: {
    pages: {
      account: { form: 'dialog', width: 420 },
      'network/rpc': { form: 'dialog', width: 420 },
      'preferences/currency': { form: 'popover' },
      'preferences/language': { form: 'popover' },
      // The contacts forms (new, edit) as 420 dialogs; the list stays a pane.
      ...CONTACTS_DESKTOP_PAGES,
      // The security module's forms (Change PIN a 420 dialog); its other pages stay panes.
      ...securityDesktopPages,
    },
  },
});

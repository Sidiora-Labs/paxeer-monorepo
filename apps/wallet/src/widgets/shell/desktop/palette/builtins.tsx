/**
 * The palette's own items: the pages, the actions the shell can run, and the settings panes.
 * Accounts, tokens and contacts are registered by their views (`registerPaletteItems`).
 */

import type { ShellRouteName } from '@/domains/shell';
import { TAB_ITEMS } from '@/components/nav/items';
import type { RouteInput } from '@/widgets/shell/navigator';
import type { ShellApi } from '../../context';
import type { PaletteItem } from './registry';
import { sequenceFor, type ShortcutSequence } from './shortcuts';
import { paletteKeywords, paletteText, type PaletteWordingKey } from './wording';
import { PaletteGlyph, type PaletteGlyphName } from './PaletteGlyph';

/** The source name the built-in items are registered under. */
export const BUILTIN_SOURCE = 'palette';

function go(screen: ShellRouteName, page?: string) {
  return (shell: ShellApi) => {
    shell.navigate((page ? { screen, page } : { screen }) as RouteInput);
  };
}

/** The glyph of each tab page, by route (the tab bar's own glyphs, from the palette's outline set). */
const TAB_GLYPH: Partial<Record<string, PaletteGlyphName>> = {
  portfolio: 'wallet',
  swap: 'swap',
  transactions: 'clock',
  discover: 'compass',
};

/** The palette's wording of each tab, by the tab's `labelKey`; a tab without an entry is not listed. */
const TAB_WORDING: Record<string, { title: PaletteWordingKey; keywords: PaletteWordingKey }> = {
  'nav.portfolio': { title: 'page.wallet', keywords: 'page.walletKeywords' },
  'nav.swap': { title: 'page.swap', keywords: 'page.swapKeywords' },
  'nav.activity': { title: 'page.activity', keywords: 'page.activityKeywords' },
  'nav.discover': { title: 'page.discover', keywords: 'page.discoverKeywords' },
};

interface SettingsPane {
  page: string;
  title: PaletteWordingKey;
  keywords: PaletteWordingKey;
  icon: PaletteGlyphName;
  security?: boolean;
}

/** The pages outside the shell, each by its path. */
export const SURFACE_PAGES: readonly {
  id: string;
  title: PaletteWordingKey;
  keywords: PaletteWordingKey;
  icon: PaletteGlyphName;
}[] = [
  { id: 'exchange', title: 'page.exchange', keywords: 'page.exchangeKeywords', icon: 'chart' },
  { id: 'bridge', title: 'page.bridge', keywords: 'page.bridgeKeywords', icon: 'bridge' },
  { id: 'launchpad', title: 'page.launchpad', keywords: 'page.launchpadKeywords', icon: 'rocket' },
  { id: 'fees', title: 'page.fees', keywords: 'page.feesKeywords', icon: 'gas' },
  { id: 'web-data', title: 'page.webData', keywords: 'page.webDataKeywords', icon: 'search' },
  { id: 'inference', title: 'page.inference', keywords: 'page.inferenceKeywords', icon: 'zap' },
];

/** The settings panes, each by its page slug. */
export const SETTINGS_PANES: readonly SettingsPane[] = [
  { page: 'account', title: 'settings.account', keywords: 'settings.accountKeywords', icon: 'user' },
  { page: 'preferences', title: 'settings.preferences', keywords: 'settings.preferencesKeywords', icon: 'sliders' },
  { page: 'appearance', title: 'settings.appearance', keywords: 'settings.appearanceKeywords', icon: 'palette' },
  { page: 'network', title: 'settings.network', keywords: 'settings.networkKeywords', icon: 'network' },
  { page: 'notifications', title: 'settings.notifications', keywords: 'settings.notificationsKeywords', icon: 'bell' },
  { page: 'contacts', title: 'settings.contacts', keywords: 'settings.contactsKeywords', icon: 'profile' },
  { page: 'security', title: 'settings.security', keywords: 'settings.securityKeywords', icon: 'shield' },
  { page: 'security/pin', title: 'settings.pin', keywords: 'settings.pinKeywords', icon: 'lock', security: true },
  { page: 'security/auto-lock', title: 'settings.autoLock', keywords: 'settings.autoLockKeywords', icon: 'hourglass', security: true },
  { page: 'security/device-lock', title: 'settings.deviceLock', keywords: 'settings.deviceLockKeywords', icon: 'shield', security: true },
  { page: 'security/phrase', title: 'settings.phrase', keywords: 'settings.phraseKeywords', icon: 'key', security: true },
  { page: 'security/key', title: 'settings.key', keywords: 'settings.keyKeywords', icon: 'key', security: true },
  { page: 'advanced', title: 'settings.advanced', keywords: 'settings.advancedKeywords', icon: 'sliders' },
  { page: 'about', title: 'settings.about', keywords: 'settings.aboutKeywords', icon: 'info' },
];

export interface BuiltinTheme {
  /** The theme in effect now. */
  current: 'light' | 'dark';
  set(theme: 'light' | 'dark'): void;
}

/** The two-key sequence shown beside a built-in item, by item id. */
export const BUILTIN_SEQUENCES: Readonly<Record<string, ShortcutSequence>> = (() => {
  const out: Record<string, ShortcutSequence> = {};
  const entries: [string, ShortcutSequence | undefined][] = [
    ...TAB_ITEMS.map((t): [string, ShortcutSequence | undefined] => [`page-${t.route}`, sequenceFor(t.route)]),
    ['page-settings', sequenceFor('settings')],
  ];
  for (const [id, seq] of entries) if (seq) out[id] = seq;
  return out;
})();

export function builtinItems(theme: BuiltinTheme | null): PaletteItem[] {
  const pages: PaletteItem[] = [];
  for (const tab of TAB_ITEMS) {
    const w = TAB_WORDING[tab.labelKey];
    if (!w) continue;
    pages.push({
      id: `page-${tab.route}`,
      group: 'pages',
      title: paletteText(w.title),
      keywords: paletteKeywords(w.keywords),
      icon: <PaletteGlyph name={TAB_GLYPH[tab.route] ?? 'layout-grid'} />,
      run: go(tab.route),
    });
  }
  pages.push(
    {
      id: 'page-names',
      group: 'pages',
      title: paletteText('page.names'),
      keywords: paletteKeywords('page.namesKeywords'),
      icon: <PaletteGlyph name="hexagon" />,
      run: go('pns'),
    },
    {
      id: 'page-settings',
      group: 'pages',
      title: paletteText('page.settings'),
      keywords: paletteKeywords('page.settingsKeywords'),
      icon: <PaletteGlyph name="settings" />,
      run: go('settings'),
    }
  );

  for (const surface of SURFACE_PAGES) {
    pages.push({
      id: `page-surface-${surface.id}`,
      group: 'pages',
      title: paletteText(surface.title),
      keywords: paletteKeywords(surface.keywords),
      icon: <PaletteGlyph name={surface.icon} />,
      run: (shell) => shell.openPage(`/surfaces/${surface.id}/`),
    });
  }

  const actions: PaletteItem[] = [
    {
      id: 'action-send',
      group: 'actions',
      title: paletteText('action.send'),
      keywords: paletteKeywords('action.sendKeywords'),
      icon: <PaletteGlyph name="send" />,
      run: go('send'),
    },
    {
      id: 'action-receive',
      group: 'actions',
      title: paletteText('action.receive'),
      keywords: paletteKeywords('action.receiveKeywords'),
      icon: <PaletteGlyph name="qr-code" />,
      run: go('receive'),
    },
    {
      id: 'action-swap',
      group: 'actions',
      title: paletteText('action.swap'),
      keywords: paletteKeywords('action.swapKeywords'),
      icon: <PaletteGlyph name="swap" />,
      run: go('swap'),
    },
  ];
  if (theme) {
    const next = theme.current === 'dark' ? 'light' : 'dark';
    actions.push({
      id: 'action-theme',
      group: 'actions',
      title: paletteText(next === 'dark' ? 'action.themeDark' : 'action.themeLight'),
      keywords: paletteKeywords('action.themeKeywords'),
      // The target theme's glyph, as on the header's theme button.
      icon: <PaletteGlyph name={next === 'dark' ? 'moon' : 'sun'} />,
      run: () => theme.set(next),
    });
  }

  const settings: PaletteItem[] = SETTINGS_PANES.map((pane) => ({
    id: `settings-${pane.page.replace(/\//g, '-')}`,
    group: 'settings',
    title: paletteText(pane.title),
    hint: paletteText(pane.security ? 'settings.securityHint' : 'settings.hint'),
    keywords: paletteKeywords(pane.keywords),
    icon: <PaletteGlyph name={pane.icon} />,
    run: go('settings', pane.page),
  }));

  return [...pages, ...actions, ...settings];
}

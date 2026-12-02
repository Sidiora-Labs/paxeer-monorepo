/**
 * The Settings search index: every page and row of the Settings sheet (Parts A and C),
 * with the custody modes it exists in. A result whose page is not registered is left out.
 */
import type { CustodyMode } from '@/domains/shell';

export type SettingsIcon =
  'sliders' | 'palette' | 'bell' | 'shield' | 'network' | 'people' | 'code' | 'info' | 'logout';

export interface SettingsIndexEntry {
  /** Stable id of the entry. */
  readonly id: string;
  readonly title: string;
  /** The page that holds it; '' is the Settings root. */
  readonly slug: string;
  /** Name of the parent page (the result sub). */
  readonly parent: string;
  readonly keywords: readonly string[];
  readonly icon: SettingsIcon;
  /** A row inside the page (`data-settings-row`), scrolled into view and highlighted. */
  readonly row?: string;
  /** Custody modes the entry exists in; all when absent. */
  readonly modes?: readonly CustodyMode[];
  readonly developerOnly?: boolean;
}

const SETTINGS = 'Settings';

export const SETTINGS_INDEX: readonly SettingsIndexEntry[] = [
  {
    id: 'preferences',
    title: 'Preferences',
    slug: 'preferences',
    parent: SETTINGS,
    keywords: ['display', 'rates'],
    icon: 'sliders',
  },
  {
    id: 'currency',
    title: 'Currency',
    slug: 'preferences/currency',
    parent: 'Preferences',
    keywords: ['fiat', 'money'],
    icon: 'sliders',
  },
  {
    id: 'language',
    title: 'Language',
    slug: 'preferences/language',
    parent: 'Preferences',
    keywords: ['locale', 'translation'],
    icon: 'sliders',
  },
  {
    id: 'appearance',
    title: 'Appearance',
    slug: 'appearance',
    parent: SETTINGS,
    keywords: ['theme', 'dark', 'light', 'colour'],
    icon: 'palette',
  },
  {
    id: 'notifications',
    title: 'Notifications',
    slug: 'notifications',
    parent: SETTINGS,
    keywords: ['push', 'alerts'],
    icon: 'bell',
  },
  {
    id: 'security',
    title: 'Security and privacy',
    slug: 'security',
    parent: SETTINGS,
    keywords: ['lock', 'privacy'],
    icon: 'shield',
  },
  {
    id: 'pin',
    title: 'Change PIN',
    slug: 'security/change-pin',
    parent: 'Security and privacy',
    keywords: ['passcode', 'code'],
    icon: 'shield',
    modes: ['local'],
  },
  {
    id: 'auto-lock',
    title: 'Auto-lock',
    slug: 'security/auto-lock',
    parent: 'Security and privacy',
    keywords: ['timeout', 'idle'],
    icon: 'shield',
    modes: ['local'],
  },
  {
    id: 'device-lock',
    title: 'Device lock',
    slug: 'security/device-lock',
    parent: 'Security and privacy',
    keywords: ['pin', 'lock'],
    icon: 'shield',
    modes: ['embedded'],
  },
  {
    id: 'phrase',
    title: 'Show recovery phrase',
    slug: 'security/recovery-phrase',
    parent: 'Security and privacy',
    keywords: ['seed', 'backup', 'mnemonic'],
    icon: 'shield',
    modes: ['local'],
  },
  {
    id: 'key',
    title: 'Show private key',
    slug: 'security/private-key',
    parent: 'Security and privacy',
    keywords: ['export', 'backup'],
    icon: 'shield',
    modes: ['local'],
  },
  {
    id: 'network',
    title: 'Network and RPC',
    slug: 'network',
    parent: SETTINGS,
    keywords: ['chain', 'rpc', 'virtual'],
    icon: 'network',
  },
  {
    id: 'rpc',
    title: 'Custom RPC',
    slug: 'network/rpc',
    parent: 'Network and RPC',
    keywords: ['endpoint', 'node', 'url'],
    icon: 'network',
  },
  {
    id: 'contacts',
    title: 'Contacts',
    slug: 'contacts',
    parent: SETTINGS,
    keywords: ['address book', 'people'],
    icon: 'people',
  },
  {
    id: 'advanced',
    title: 'Advanced',
    slug: 'advanced',
    parent: SETTINGS,
    keywords: ['developer', 'gas'],
    icon: 'code',
  },
  {
    id: 'fee',
    developerOnly: true,
    title: 'Transaction fee',
    slug: 'advanced',
    row: 'fee',
    parent: 'Advanced',
    keywords: ['gas', 'gwei', 'priority'],
    icon: 'code',
  },
  {
    id: 'nonce',
    developerOnly: true,
    title: 'Custom nonce',
    slug: 'advanced',
    row: 'nonce',
    parent: 'Advanced',
    keywords: ['manual'],
    icon: 'code',
  },
  {
    id: 'about',
    title: 'About',
    slug: 'about',
    parent: SETTINGS,
    keywords: ['version'],
    icon: 'info',
  },
  {
    id: 'install',
    title: 'Install app',
    slug: 'about',
    row: 'install',
    parent: 'About',
    keywords: ['home screen', 'pwa'],
    icon: 'info',
  },
  {
    id: 'sign-out',
    title: 'Sign out',
    slug: '',
    row: 'sign-out',
    parent: SETTINGS,
    keywords: ['log out', 'logout'],
    icon: 'logout',
  },
];

function words(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[\s&/,-]+/)
    .filter(Boolean);
}

/** A case-insensitive prefix of any word of the title or keywords (or of the whole title). */
export function matchesQuery(entry: SettingsIndexEntry, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return false;
  if (entry.title.toLowerCase().startsWith(q)) return true;
  return [entry.title, ...entry.keywords].some(
    (text) =>
      text.toLowerCase().startsWith(q) ||
      words(text).some((_, index, terms) => terms.slice(index).join(' ').startsWith(q))
  );
}

export function searchSettings(
  query: string,
  options: { mode: CustodyMode | null; developerMode?: boolean; hasPage(slug: string): boolean }
): SettingsIndexEntry[] {
  return SETTINGS_INDEX.filter(
    (entry) =>
      matchesQuery(entry, query) &&
      (!entry.modes || (options.mode !== null && entry.modes.includes(options.mode))) &&
      (!entry.developerOnly || options.developerMode === true) &&
      (entry.slug === '' || options.hasPage(entry.slug))
  );
}

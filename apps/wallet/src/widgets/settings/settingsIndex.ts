/**
 * The Settings search index: every page and row of the Settings sheet (Parts A and C),
 * with the custody modes it exists in. A result whose page is not registered is left out.
 */
import type { CustodyMode } from '@/domains/shell';
import { AGENT_WALLETS_MESSAGES } from '@/lib/locale/agent-wallets-messages';
import { CONNECTED_APPS_MESSAGES } from '@/lib/locale/connected-apps-messages';
import { getNativeMessages } from '@/lib/locale/native-messages';
import { preferencesRepository } from '@/platform/storage/repositories';
import { securityWording } from '@/widgets/security/wording';

export type SettingsIcon =
  | 'sliders'
  | 'palette'
  | 'bell'
  | 'shield'
  | 'network'
  | 'people'
  | 'code'
  | 'info'
  | 'logout';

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

function nativeSecurity(): boolean {
  if (typeof window === 'undefined') return false;
  const capacitor = window.Capacitor;
  return Boolean(
    capacitor?.Plugins?.PaxeerNative &&
      capacitor.isNativePlatform?.() !== false &&
      (!capacitor.getPlatform || capacitor.getPlatform() === 'android')
  );
}

export const SETTINGS_INDEX: readonly SettingsIndexEntry[] = [
  {
    id: 'connected-apps',
    title: CONNECTED_APPS_MESSAGES.en.title,
    slug: 'connected-apps',
    parent: SETTINGS,
    keywords: ['dapp', 'connections', 'walletconnect'],
    icon: 'network',
  },
  {
    id: 'agent-wallets',
    title: AGENT_WALLETS_MESSAGES.en.title,
    slug: '',
    row: 'agent-wallets',
    parent: SETTINGS,
    keywords: ['agents', 'automation'],
    icon: 'people',
  },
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
    id: 'passkey',
    get title() {
      const language = preferencesRepository.read().language;
      return nativeSecurity()
        ? getNativeMessages(language).title
        : securityWording(language).passkey;
    },
    slug: 'security',
    get row() {
      return nativeSecurity() ? 'biometric' : 'passkey';
    },
    get parent() {
      return securityWording(preferencesRepository.read().language).security;
    },
    get keywords() {
      return ['biometric', 'face', 'fingerprint', 'unlock', this.title];
    },
    icon: 'shield',
    modes: ['local'],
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
    id: 'remove-wallet',
    get title() {
      return securityWording(preferencesRepository.read().language).removeWallet;
    },
    slug: 'security',
    row: 'remove-wallet',
    get parent() {
      return securityWording(preferencesRepository.read().language).security;
    },
    get keywords() {
      return ['remove wallet', 'delete', 'erase', this.title];
    },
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

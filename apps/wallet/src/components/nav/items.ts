import type { TabRoute } from '@/domains/shell';

/**
 * The four destinations, in order, shared by the phone tab bar and the desktop page links.
 * `labelKey` is a key of the message catalogue; `label` is the text in English.
 */
export const TAB_ITEMS: readonly {
  route: TabRoute;
  labelKey: string;
  label: string;
  icon: string;
}[] = [
  { route: 'portfolio', labelKey: 'nav.portfolio', label: 'Wallet', icon: 'wallet' },
  { route: 'swap', labelKey: 'nav.swap', label: 'Swap', icon: 'swap' },
  { route: 'transactions', labelKey: 'nav.activity', label: 'Activity', icon: 'clock' },
  { route: 'discover', labelKey: 'nav.discover', label: 'Discover', icon: 'compass' },
];

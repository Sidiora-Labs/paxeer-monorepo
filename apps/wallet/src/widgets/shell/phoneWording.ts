/** Wording shared by the phone chrome and interface loading screen. */
const TAB_WORDS: Record<string, string> = {
  'nav.portfolio': 'Wallet',
  'nav.swap': 'Swap',
  'nav.activity': 'Activity',
  'nav.discover': 'Discover',
  'nav.settings': 'Settings',
};

export const SHELL_WORDING = {
  nav: { label: 'Main' },
  discard: { title: 'Discard changes?', confirm: 'Discard', cancel: 'Keep editing' },
  loading: 'Loading wallet',
  account: { fallback: 'Account 1' },
} as const;

export const PHONE_WORDING = {
  primaryNavigation: SHELL_WORDING.nav.label,
  loading: SHELL_WORDING.loading,
  discardTitle: SHELL_WORDING.discard.title,
  discard: SHELL_WORDING.discard.confirm,
  keepEditing: SHELL_WORDING.discard.cancel,
  back: 'Back',
  close: 'Close',
  cancel: 'Cancel',
  /** Accessible name of the account control: "Accounts, <account name>". */
  accounts: (name: string) => `Accounts, ${name}`,
  /** Name shown when an account has none yet. */
  accountFallback: SHELL_WORDING.account.fallback,
  /** Product name that ends the document title. */
  product: 'Wallet',
  /** Tab label for a `labelKey` of the tab items; an unknown key shows as itself. */
  tab: (labelKey: string) => TAB_WORDS[labelKey] ?? labelKey,
} as const;

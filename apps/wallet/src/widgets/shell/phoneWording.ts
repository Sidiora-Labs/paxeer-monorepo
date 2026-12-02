/**
 * Words of the phone chrome (English). A later task moves them into the message catalogue with
 * every language; until then the chrome reads them only from here.
 */
const TAB_WORDS: Record<string, string> = {
  'nav.portfolio': 'Wallet',
  'nav.swap': 'Swap',
  'nav.activity': 'Activity',
  'nav.discover': 'Discover',
};

export const PHONE_WORDING = {
  primaryNavigation: 'Primary',
  loading: 'Loading wallet',
  discardTitle: 'Discard changes?',
  discard: 'Discard',
  keepEditing: 'Keep editing',
  back: 'Back',
  close: 'Close',
  cancel: 'Cancel',
  /** Accessible name of the account control: "Accounts, <account name>". */
  accounts: (name: string) => `Accounts, ${name}`,
  /** Name shown when an account has none yet. */
  accountFallback: 'Account 1',
  /** Product name that ends the document title. */
  product: 'Wallet',
  /** Tab label for a `labelKey` of the tab items; an unknown key shows as itself. */
  tab: (labelKey: string) => TAB_WORDS[labelKey] ?? labelKey,
} as const;

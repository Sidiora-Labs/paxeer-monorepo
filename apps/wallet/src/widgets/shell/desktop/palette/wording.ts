/**
 * Wording of the command palette, by key. Sentence case, second person, no full stop on titles.
 * Components read text only through `paletteText(key)`; no literal text in a component.
 */

export const PALETTE_WORDING = {
  'palette.label': 'Search the wallet',
  'palette.placeholder': 'Search pages, actions, tokens and contacts',
  'palette.results': 'Results',
  'palette.emptyTitle': 'Nothing to search yet',
  'palette.emptyBody': 'Pages, actions and settings appear here once the wallet has loaded.',
  'palette.noResultTitle': 'No results for “{query}”',
  'palette.noResultBody': 'Check the spelling or search for a page, a token or a contact.',
  'palette.hintMove': 'Move',
  'palette.hintRun': 'Open',
  'palette.hintClose': 'Close',
  'palette.keyEsc': 'Esc',
  'palette.keyEnter': 'Enter',
  'palette.keyArrows': '↑ ↓',
  'palette.sequence': '{leader} then {key}',
  'palette.keyAlt': 'Alt',
  'palette.keyShift': 'Shift',
  'palette.shortcut': '{modifier} + {key}',
  'palette.shiftShortcut': '{modifier} + {shift} + {key}',
  'palette.recentsReadFailed': 'Your recent searches could not be read on this device.',
  'palette.recentsWriteFailed': 'Your recent searches could not be saved on this device.',

  'group.recent': 'Recent',
  'group.pages': 'Pages',
  'group.actions': 'Actions',
  'group.accounts': 'Accounts',
  'group.tokens': 'Tokens',
  'group.settings': 'Settings',
  'group.contacts': 'Contacts',

  'page.heldHint': 'Finish the current step first',
  'page.wallet': 'Wallet',
  'page.swap': 'Swap',
  'page.activity': 'Activity',
  'page.discover': 'Discover',
  'page.names': 'Names',
  'page.settings': 'Settings',
  'page.walletKeywords': 'home,portfolio,balance,overview',
  'page.swapKeywords': 'trade,exchange,convert',
  'page.activityKeywords': 'transactions,history,transfers',
  'page.discoverKeywords': 'explore,apps,rankings,markets',
  'page.namesKeywords': 'domain,register,name service',
  'page.settingsKeywords': 'preferences,options',
  'page.exchange': 'Exchange',
  'page.exchangeKeywords': 'trade,markets,order book',
  'page.bridge': 'Bridge',
  'page.bridgeKeywords': 'move,chains,transfer',
  'page.launchpad': 'Launchpad',
  'page.launchpadKeywords': 'launch,new tokens,chain',
  'page.fees': 'Fees',
  'page.feesKeywords': 'gas,costs',
  'page.webData': 'Web data',
  'page.webDataKeywords': 'search,web,data',
  'page.inference': 'Inference',
  'page.inferenceKeywords': 'models,ai,compute',

  'action.send': 'Send',
  'action.sendKeywords': 'transfer,pay',
  'action.receive': 'Receive',
  'action.receiveKeywords': 'deposit,address,qr code',
  'action.swap': 'Swap tokens',
  'action.swapKeywords': 'trade,exchange,convert',
  'action.themeDark': 'Switch to dark theme',
  'action.themeLight': 'Switch to light theme',
  'action.themeKeywords': 'appearance,dark mode,light mode,colour,color',

  'settings.account': 'Account',
  'settings.accountKeywords': 'profile,name',
  'settings.preferences': 'Preferences',
  'settings.preferencesKeywords': 'currency,language',
  'settings.appearance': 'Appearance',
  'settings.appearanceKeywords': 'theme,dark,light',
  'settings.network': 'Network & RPC',
  'settings.networkKeywords': 'chain,node,rpc',
  'settings.notifications': 'Notifications',
  'settings.notificationsKeywords': 'alerts',
  'settings.contacts': 'Contacts',
  'settings.contactsKeywords': 'address book,people',
  'settings.security': 'Security',
  'settings.securityKeywords': 'pin,lock,passkey',
  'settings.pin': 'Change PIN',
  'settings.pinKeywords': 'passcode,security',
  'settings.autoLock': 'Auto-lock',
  'settings.autoLockKeywords': 'timeout,security',
  'settings.deviceLock': 'Device lock',
  'settings.deviceLockKeywords': 'passkey,biometrics,security',
  'settings.phrase': 'Show recovery phrase',
  'settings.phraseKeywords': 'seed,backup,secret,security',
  'settings.key': 'Show private key',
  'settings.keyKeywords': 'export,secret,security',
  'settings.advanced': 'Advanced',
  'settings.advancedKeywords': 'developer',
  'settings.about': 'About',
  'settings.aboutKeywords': 'version,privacy',
  'settings.hint': 'Settings',
  'settings.securityHint': 'Settings · Security',
} as const;

export type PaletteWordingKey = keyof typeof PALETTE_WORDING;

/** The text of a key, with `{name}` placeholders filled. */
export function paletteText(key: PaletteWordingKey, values?: Record<string, string>): string {
  const text: string = PALETTE_WORDING[key];
  if (!values) return text;
  return text.replace(/\{(\w+)\}/g, (whole, name: string) => values[name] ?? whole);
}

/** A comma-separated keyword entry as a list. */
export function paletteKeywords(key: PaletteWordingKey): readonly string[] {
  return PALETTE_WORDING[key]
    .split(',')
    .map((k) => k.trim())
    .filter(Boolean);
}

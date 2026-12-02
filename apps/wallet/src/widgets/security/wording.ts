/**
 * The English wording of the Security pages (R30a: one place per view directory; the catalogue keys of the
 * document are named beside each line so a later catalogue move is mechanical).
 */
export const W = {
  // titles
  security: 'Security', // settings.security
  changePin: 'Change PIN', // security.change-pin
  autoLock: 'Auto-lock', // security.auto-lock
  deviceLock: 'Device lock', // security.device-lock
  recoveryPhrase: 'Recovery phrase', // security.recovery-phrase
  privateKey: 'Private key', // security.private-key

  // Security page, self-custody
  passkey: 'Passkey',
  passkeySub: 'Unlock and confirm with a passkey',
  lockNow: 'Lock now',
  showPhrase: 'Show recovery phrase',
  showKey: 'Show private key',
  removeWallet: 'Remove wallet',
  minutes: (n: number) => (n === 1 ? '1 minute' : `${n} minutes`),

  // Security page, managed custody
  signedInAs: 'Signed in as',
  deviceLockSub: 'Ask for a PIN on this device',
  managedFootnote: 'Your sign-in provider keeps the keys of this account. The device lock protects this device only.',

  // Security page, browser wallet / none
  injectedInfo: 'Your browser wallet manages locking and keys.',
  noWallet: 'Add or sign in to a wallet to see its security settings.',

  // Auto-lock
  autoLockFootnote: 'Locks after this long without use.',
  autoLockSaved: 'Auto-lock saved', // toast.saved

  // Device lock
  deviceLockOnTitle: 'Device lock is on',
  deviceLockOnBody: 'This device asks for your PIN before it opens the account.',
  deviceLockOff: 'Turn off device lock',
  toastDeviceLockOn: 'Device lock on', // toast.device-lock-on
  toastDeviceLockOff: 'Device lock off',

  // Change PIN / passkey / lock
  toastPinChanged: 'PIN changed', // toast.pin-changed
  toastPinChangedSub: 'Unlock with your new PIN.',
  toastPasskeyAdded: 'Passkey added',
  toastPasskeyRemoved: 'Passkey removed',
  toastLocked: 'Wallet locked',

  // Secret pages
  neverShare: 'Never share this. Anyone who has it can take everything in this wallet.', // security.never-share
  neverShareTitle: 'Keep it private',
  revealPhrase: 'Reveal recovery phrase',
  revealKey: 'Reveal private key',
  hideAgain: 'Hides again after 60 seconds or when you leave this page.',
  copy: 'Copy',
  hide: 'Hide',
  done: 'Done',
  toastCopiedSecret: 'Copied to the clipboard', // toast.copied-secret
  toastCopiedSecretSub: 'The clipboard holds a secret. It is cleared after 60 seconds where the browser allows it.',
  phraseUnavailable: 'This wallet was added from a private key, so it has no recovery phrase.', // PHRASE_UNAVAILABLE
  keyUnavailable: 'The private key of this wallet cannot be shown.', // KEY_UNAVAILABLE
  word: (n: number) => `Word ${n}`,

  // Remove wallet
  removeTitle: 'Remove this wallet?',
  removeLoss:
    'The wallet is removed from this device. Without your recovery phrase or private key you lose access to its funds for good.',
  removeLossTitle: 'You lose what you cannot restore',
  haveBackupPhrase: 'I have my recovery phrase',
  haveBackupKey: 'I have my private key',
  haveBackupNeeded: 'Tick the box above to remove the wallet.',
  remove: 'Remove',
  cancel: 'Cancel',
  toastRemoved: 'Wallet removed', // toast.wallet-removed

  // States
  notAvailable: 'Not available on this device yet',
  pinRefused: 'That PIN is not right',
  waiting: 'Too many tries. Wait and try again.',
  sessionLocked: 'The wallet locked. Unlock it and try again.',
  failed: 'That did not work',
  failedSub: 'Nothing was changed. Try again.',
  busy: 'Working',
} as const;

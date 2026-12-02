/**
 * English wording of the wallet setup flows and the "Add or connect" choice (R30a: one wording file per module).
 * No secret, address or host ever enters a line built here.
 */
export const WORDING = {
  back: 'Back',
  close: 'Close',
  continueLabel: 'Continue',
  stepLabel: (current: number, total: number) => `Step ${current} of ${total}`,

  // Leaving a flow with entered values.
  discardTitle: 'Leave wallet setup?',
  discardBody: 'What you entered will be lost.',
  discard: 'Leave',
  keepEditing: 'Stay',

  // Phrase shown (create).
  phraseTitle: 'Your recovery phrase',
  phraseBody:
    'Write these words down in order and keep them offline. They are the only way back into this wallet.',
  phraseWarning: 'Anyone with these words can take your funds. Never share them.',
  phraseLength: 'Phrase length',
  words12: '12 words',
  words24: '24 words',
  reveal: 'Tap to reveal',
  revealDesktop: 'Click to reveal',
  hide: 'Hide',
  copy: 'Copy',
  copied: 'Copied',
  copyWarning: 'The phrase is on your clipboard. Clear it once you have stored the words.',
  wroteDown: 'I wrote down my recovery phrase',
  needReveal: 'Reveal the phrase to continue',
  needWroteDown: 'Confirm you wrote it down',
  hiddenAgain: 'The phrase is hidden again.',
  wordLabel: (n: number) => `Word ${n}`,

  // Phrase confirmed (create).
  confirmTitle: 'Confirm your phrase',
  confirmBody: 'Pick the right word.',
  confirmWord: (n: number) => `Word #${n}`,
  confirmWrong: 'That is not the word at this position. Try again.',
  confirmNeed: (left: number) => (left === 1 ? 'Pick 1 more word' : `Pick ${left} more words`),
  confirmChoices: (n: number) => `Choices for word ${n}`,

  // Restore.
  restoreTitle: 'Restore your wallet',
  restoreBody: 'Enter your recovery phrase.',
  paste: 'Paste',
  pasteFailed: 'Nothing could be read from the clipboard. Type the words instead.',
  suggestions: (n: number) => `Suggestions for word ${n}`,
  wordUnknown: (n: number) => `Word ${n} is not a recovery phrase word.`,
  wordMissing: (n: number) => `Word ${n} is missing.`,
  phraseChecksum:
    'These words are all valid, but not in an order any wallet uses. Check each word and its position.',
  restoreNeed: 'Enter every word',
  restoreAction: 'Import',

  // Import.
  importTitle: 'Import a private key',
  importBody: 'Paste the 64-character key of one account. It is encrypted on this device.',
  keyLabel: 'Private key',
  showKey: 'Show key',
  hideKey: 'Hide key',
  keyInvalid: 'Enter a 64-character hexadecimal key.',
  importNeed: 'Enter the key',
  importAction: 'Import',

  // PIN.
  devicePinTitle: 'Enter your device PIN',
  devicePinBody: 'This device already has a PIN. The new wallet unlocks with the same PIN.',
  devicePinLabel: 'Device PIN',
  devicePinNeed: 'Enter your PIN',
  saving: 'Saving',

  // Replace.
  replaceTitle: 'Replace the wallet on this device?',
  replaceBodyPhrase: 'The wallet on this device is replaced by the one from this phrase.',
  replaceBodyKey: 'The wallet on this device is replaced by the account of this key.',
  replaceBodyCreate: 'The wallet on this device is replaced by the new one.',
  replaceAction: 'Replace',
  cancel: 'Cancel',
  keepWallet: 'Keep it',
  lossTitlePhrase: 'This phrase opens a different wallet',
  lossTitleKey: 'This key opens a different wallet',
  lossTitleCreate: 'The new wallet is a different wallet',
  lossBody: 'The wallet on this device will be lost unless you hold its recovery phrase.',
  lossCheckPhrase: 'I have the recovery phrase of the wallet on this device',
  lossCheckKey: 'I have the private key of the wallet on this device',

  // All done.
  doneTitle: 'Your wallet is ready',
  doneBody: 'It is encrypted on this device and unlocks with your PIN.',
  donePhrase: 'Keep your recovery phrase offline.',
  doneKey: 'Keep your private key offline.',
  doneIdle: (minutes: number) => `The wallet locks itself after ${minutes} minutes of inactivity.`,
  openWallet: 'Open wallet',

  // Errors: what happened, then what you can do.
  nothingChanged: 'Nothing on this device was changed.',
  errorExistsTitle: 'A wallet is already on this device.',
  errorExistsBody: 'Unlock it, or remove it in Settings first.',
  unlockIt: 'Unlock it',
  errorRefusedPhrase: 'This phrase was refused.',
  errorRefusedKey: 'This key was refused.',
  errorRefusedBody: 'Check it and try again.',
  errorPinTitle: 'The PIN was not accepted.',
  errorPinBody: 'Enter the PIN of this device again.',
  errorWaitTitle: 'Too many wrong PINs.',
  errorWaitBody: 'Wait a moment, then try again.',
  errorLockedTitle: 'The device lock is closed.',
  errorLockedBody: 'Unlock the device, then try again.',
  errorUnknownTitle: 'The wallet could not be saved.',
  errorUnknownBody: 'Try again. If it keeps failing, reload the page.',
  errorStoreTitle: 'This browser cannot keep an encrypted wallet.',
  errorStoreBody: 'Use another browser, or a browser wallet.',
  notAvailableTitle: 'Not available on this device yet.',
  notAvailableBody: 'Use another way to add a wallet for now.',

  // Add or connect.
  addTitle: 'Add or connect wallet',
  addThisDevice: 'This device',
  addCreate: 'Create a new wallet',
  addCreateSub: 'A new 12- or 24-word recovery phrase',
  addRestore: 'Restore a wallet',
  addRestoreSub: 'With a 12- or 24-word recovery phrase',
  addImport: 'Import a private key',
  addImportSub: 'One account, from its private key',
  addEmbedded: 'Sign in with email',
  addEmbeddedSub: 'A wallet kept for you, opened with your account',
  addBrowser: 'Browser wallet',
  addBrowserSub: 'Connect the browser wallet you already hold the keys for.',
  addBrowserNone: 'No browser wallet found in this browser.',
  addFootnote:
    'This device switches to the wallet you add. Sign out to return to the one you use now.',
  addUnavailable: 'This browser cannot keep an encrypted wallet.',
  connectFailed: 'The browser wallet did not connect. Open it, then try again.',
} as const;

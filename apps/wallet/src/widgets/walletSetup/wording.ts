'use client';

import { useMemo } from 'react';
import { en } from '@/lib/locale/messages';
import { formatEntry, type EntryMessages } from '@/lib/locale/security-messages';
import { useLocale } from '@/providers/LocaleProvider';

export function setupWords(messages: EntryMessages) {
  return {
    back: messages.lock_lock_back,
    close: messages.lock_proof_close,
    continueLabel: messages.lock_pin_continue,
    stepLabel: (current: number, total: number) =>
      formatEntry(messages.setup_stepLabel, { current, total }),

    // Leaving a flow with entered values.
    discardTitle: messages.setup_discardTitle,
    discardBody: messages.setup_discardBody,
    discard: messages.setup_discard,
    keepEditing: messages.setup_keepEditing,

    // Phrase shown (create).
    phraseTitle: messages.setup_phraseTitle,
    phraseBody: messages.setup_phraseBody,
    phraseWarning: messages.setup_phraseWarning,
    phraseLength: messages.setup_phraseLength,
    words12: messages.setup_words12,
    words24: messages.setup_words24,
    reveal: messages.setup_reveal,
    revealDesktop: messages.setup_revealDesktop,
    hide: messages.setup_hide,
    copy: messages.setup_copy,
    copied: messages.setup_copied,
    copyWarning: messages.setup_copyWarning,
    wroteDown: messages.setup_wroteDown,
    needReveal: messages.setup_needReveal,
    needWroteDown: messages.setup_needWroteDown,
    hiddenAgain: messages.setup_hiddenAgain,
    wordLabel: (n: number) => formatEntry(messages.setup_wordLabel, { n }),

    // Phrase confirmed (create).
    confirmTitle: messages.setup_confirmTitle,
    confirmBody: messages.setup_confirmBody,
    confirmWord: (n: number) => formatEntry(messages.setup_confirmWord, { n }),
    confirmWrong: messages.setup_confirmWrong,
    confirmNeed: (left: number) =>
      left === 1 ? messages.setup_confirmNeed : formatEntry(messages.setup_confirmNeed2, { left }),
    confirmChoices: (n: number) => formatEntry(messages.setup_confirmChoices, { n }),

    // Restore.
    restoreTitle: messages.setup_restoreTitle,
    restoreBody: messages.setup_restoreBody,
    paste: messages.setup_paste,
    pasteFailed: messages.setup_pasteFailed,
    suggestions: (n: number) => formatEntry(messages.setup_suggestions, { n }),
    wordUnknown: (n: number) => formatEntry(messages.setup_wordUnknown, { n }),
    wordMissing: (n: number) => formatEntry(messages.setup_wordMissing, { n }),
    phraseChecksum: messages.setup_phraseChecksum,
    restoreNeed: messages.setup_restoreNeed,
    restoreAction: messages.setup_restoreAction,

    // Import.
    importTitle: messages.setup_importTitle,
    importBody: messages.setup_importBody,
    keyLabel: messages.setup_keyLabel,
    showKey: messages.setup_showKey,
    hideKey: messages.setup_hideKey,
    keyInvalid: messages.setup_keyInvalid,
    importNeed: messages.setup_importNeed,
    importAction: messages.setup_restoreAction,

    // PIN.
    devicePinTitle: messages.setup_devicePinTitle,
    devicePinBody: messages.setup_devicePinBody,
    devicePinLabel: messages.setup_devicePinLabel,
    devicePinNeed: messages.lock_lock_enterPin,
    saving: messages.setup_saving,

    // Replace.
    replaceTitle: messages.setup_replaceTitle,
    replaceBodyPhrase: messages.setup_replaceBodyPhrase,
    replaceBodyKey: messages.setup_replaceBodyKey,
    replaceBodyCreate: messages.setup_replaceBodyCreate,
    replaceAction: messages.setup_replaceAction,
    cancel: messages.lock_lock_cancel,
    keepWallet: messages.setup_keepWallet,
    lossTitlePhrase: messages.setup_lossTitlePhrase,
    lossTitleKey: messages.setup_lossTitleKey,
    lossTitleCreate: messages.setup_lossTitleCreate,
    lossBody: messages.setup_lossBody,
    lossCheckPhrase: messages.setup_lossCheckPhrase,
    lossCheckKey: messages.setup_lossCheckKey,

    // All done.
    doneTitle: messages.setup_doneTitle,
    doneBody: messages.setup_doneBody,
    donePhrase: messages.setup_donePhrase,
    doneKey: messages.setup_doneKey,
    doneIdle: (minutes: number) => formatEntry(messages.setup_doneIdle, { minutes }),
    openWallet: messages.setup_openWallet,
    accountAdded: (name: string) => formatEntry(messages.setup_accountAdded, { name }),
    accountExists: messages.setup_accountExists,
    switchToAccount: messages.setup_switchToAccount,
    addDerived: (name: string) => formatEntry(messages.setup_addDerived, { name }),
    addFailed: messages.setup_addFailed,

    // Errors: what happened, then what you can do.
    nothingChanged: messages.setup_nothingChanged,
    errorExistsTitle: messages.setup_errorExistsTitle,
    errorExistsBody: messages.setup_errorExistsBody,
    unlockIt: messages.setup_unlockIt,
    errorRefusedPhrase: messages.setup_errorRefusedPhrase,
    errorRefusedKey: messages.setup_errorRefusedKey,
    errorRefusedBody: messages.setup_errorRefusedBody,
    errorPinTitle: messages.setup_errorPinTitle,
    errorPinBody: messages.setup_errorPinBody,
    errorWaitTitle: messages.setup_errorWaitTitle,
    errorWaitBody: messages.setup_errorWaitBody,
    errorLockedTitle: messages.setup_errorLockedTitle,
    errorLockedBody: messages.setup_errorLockedBody,
    errorUnknownTitle: messages.setup_errorUnknownTitle,
    errorUnknownBody: messages.setup_errorUnknownBody,
    errorStoreTitle: messages.setup_errorStoreTitle,
    errorStoreBody: messages.setup_errorStoreBody,
    notAvailableTitle: messages.lock_pin_notAvailable,
    notAvailableBody: messages.setup_notAvailableBody,

    // Add or connect.
    addTitle: messages.setup_addTitle,
    addThisDevice: messages.setup_addThisDevice,
    addCreate: messages.setup_addCreate,
    addCreateSub: messages.setup_addCreateSub,
    addRestore: messages.setup_addRestore,
    addRestoreSub: messages.setup_addRestoreSub,
    addImport: messages.setup_importTitle,
    addImportSub: messages.setup_addImportSub,
    addEmbedded: messages.setup_addEmbedded,
    addEmbeddedSub: messages.setup_addEmbeddedSub,
    addBrowser: messages.setup_addBrowser,
    addBrowserSub: messages.setup_addBrowserSub,
    addBrowserNone: messages.setup_addBrowserNone,
    addFootnote: messages.setup_addFootnote,
    addUnavailable: messages.setup_errorStoreTitle,
    connectFailed: messages.setup_connectFailed,
  };
}

export const WORDING = setupWords(en.entry);

export function useSetupWords() {
  let messages = en.entry;
  try {
    messages = useLocale().t.entry ?? en.entry;
  } catch {
    // Standalone views use the English catalogue.
  }
  return useMemo(() => setupWords(messages), [messages]);
}

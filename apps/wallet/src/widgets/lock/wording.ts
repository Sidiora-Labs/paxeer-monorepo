'use client';

import { useMemo } from 'react';
import { en } from '@/lib/locale/messages';
import { formatEntry, type EntryMessages } from '@/lib/locale/security-messages';
import { useLocale } from '@/providers/LocaleProvider';
import type { ProofReason } from './proof';

export function lockWords(messages: EntryMessages) {
  return {
    lock: {
      region: messages.lock_lock_region,
      brand: messages.lock_lock_brand,
      enterPin: messages.lock_lock_enterPin,
      unlock: messages.lock_lock_unlock,
      passkeyTitle: messages.lock_lock_passkeyTitle,
      usePasskey: messages.lock_lock_usePasskey,
      unlockWithPasskey: messages.lock_lock_passkeyTitle,
      usePin: messages.lock_lock_usePin,
      forgotPin: messages.lock_lock_forgotPin,
      signInAgain: messages.lock_lock_signInAgain,
      unlocking: messages.lock_lock_unlocking,
      passkeyFailed: messages.lock_lock_passkeyFailed,
      passkeyError: messages.lock_lock_passkeyError,
      passkeyUnavailable: messages.lock_lock_passkeyUnavailable,
      passkeyFallback: messages.lock_lock_passkeyFallback,
      forgotTitle: messages.lock_lock_forgotTitle,
      restorePhrase: messages.lock_lock_restorePhrase,
      importKey: messages.lock_lock_importKey,
      signInAgainTitle: messages.lock_lock_signInAgainTitle,
      signInAgainBody: messages.lock_lock_signInAgainBody,
      cancel: messages.lock_lock_cancel,
      back: messages.lock_lock_back,
      useAnotherAccount: messages.lock_lock_useAnotherAccount,
      signInWithEmail: messages.lock_lock_signInWithEmail,
      useAnotherWallet: messages.lock_lock_useAnotherWallet,
      returnToLock: messages.lock_lock_returnToLock,
      removeWallet: messages.lock_lock_removeWallet,
      removeTitle: messages.lock_lock_removeTitle,
      removeBody: messages.lock_lock_removeBody,
      removeConfirm: messages.lock_lock_removeConfirm,
      removePin: messages.lock_lock_removePin,
      removing: messages.lock_lock_removing,
      removeFailed: messages.lock_lock_removeFailed,
      accountFailed: messages.lock_lock_accountFailed,
      lockWallet: messages.lock_lock_lockWallet,
      lockWalletHint: messages.lock_lock_lockWalletHint,
    },
    pin: {
      fieldLabel: (entered: number, length: number | null) =>
        length === null
          ? formatEntry(messages.lock_pin_fieldLabel, { entered })
          : formatEntry(messages.lock_pin_fieldLabel2, { entered, length }),
      keypad: messages.lock_pin_keypad,
      delete: messages.lock_pin_delete,
      done: messages.lock_pin_done,
      continue: messages.lock_pin_continue,
      wrong: messages.lock_pin_wrong,
      waiting: (wait: string) => formatEntry(messages.lock_pin_waiting, { wait }),
      checking: messages.lock_pin_checking,
      failed: messages.lock_pin_failed,
      notAvailable: messages.lock_pin_notAvailable,
    },
    setPin: {
      createTitle: messages.lock_setPin_createTitle,
      confirmTitle: messages.lock_setPin_confirmTitle,
      sub: messages.lock_setPin_sub,
      confirmSub: messages.lock_setPin_confirmSub,
      rule: messages.lock_setPin_rule,
      mismatch: messages.lock_setPin_mismatch,
      saving: messages.lock_setPin_saving,
      failed: messages.lock_setPin_failed,
      back: messages.lock_lock_back,
    },
    passkey: {
      title: messages.lock_passkey_title,
      body: messages.lock_passkey_body,
      backup: messages.lock_passkey_backup,
      device: messages.lock_passkey_device,
      use: messages.lock_lock_usePasskey,
      tryAgain: messages.lock_passkey_tryAgain,
      notNow: messages.lock_passkey_notNow,
      adding: messages.lock_passkey_adding,
      failed: messages.lock_passkey_failed,
      unlockFailed: messages.lock_passkey_unlockFailed,
      continue: messages.lock_pin_continue,
      unsupported: messages.lock_passkey_unsupported,
    },
    proof: {
      title: messages.lock_proof_title,
      confirmPasskey: messages.lock_proof_confirmPasskey,
      usePin: messages.lock_lock_usePin,
      usePasskey: messages.lock_lock_usePasskey,
      enterPin: messages.lock_proof_enterPin,
      cancel: messages.lock_lock_cancel,
      close: messages.lock_proof_close,
      confirm: messages.lock_proof_confirm,
      enterDigits: messages.lock_lock_enterPin,
      reasons: {
        'reveal-phrase': messages['lock_proof_reasons_reveal-phrase'],
        'reveal-key': messages['lock_proof_reasons_reveal-key'],
        'change-pin': messages['lock_proof_reasons_change-pin'],
        'add-passkey': messages['lock_proof_reasons_add-passkey'],
        'remove-passkey': messages['lock_proof_reasons_remove-passkey'],
        'remove-wallet': messages['lock_proof_reasons_remove-wallet'],
        'device-lock': messages['lock_proof_reasons_device-lock'],
      } satisfies Record<ProofReason, string>,
    },
  };
}

export const LOCK_WORDS = lockWords(en.entry);

export function useLockWords() {
  let messages = en.entry;
  try {
    messages = useLocale().t.entry ?? en.entry;
  } catch {
    // Standalone views use the English catalogue.
  }
  return useMemo(() => lockWords(messages), [messages]);
}

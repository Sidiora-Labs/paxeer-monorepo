'use client';

import { useEffect, useState } from 'react';
import { entropyToMnemonic } from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english.js';
import { hexlify } from 'ethers';
import {
  findLegacyWallet,
  LEGACY_DATABASE,
  LEGACY_LOCAL_STORAGE_KEYS,
  type LegacyWallet,
  type LegacyWalletEnvironment,
  type LegacyWalletRecord,
} from '@sidioralabs/paxeer-wallet-vault/legacy';
import type { ListedAccount, WalletContextValue } from './WalletProvider';
import { useLocale } from '@/providers/LocaleProvider';
import { LEGACY_IMPORT_MESSAGES } from '@/lib/locale/security-messages';

export {
  findLegacyWallet,
  openLegacyWallet,
  disposeLegacySecret,
} from '@sidioralabs/paxeer-wallet-vault/legacy';
export type { LegacyWallet, LegacyWalletRecord } from '@sidioralabs/paxeer-wallet-vault/legacy';

export function useLegacyImportCopy() {
  try {
    return LEGACY_IMPORT_MESSAGES[useLocale().locale];
  } catch {
    return LEGACY_IMPORT_MESSAGES.en;
  }
}

export function legacyEnvironment(): LegacyWalletEnvironment {
  const environment: { indexedDB?: IDBFactory; localStorage?: Storage } = {};
  if (typeof window === 'undefined') return environment;
  try {
    environment.indexedDB = window.indexedDB;
  } catch {
    /* Storage may be disabled. */
  }
  try {
    environment.localStorage = window.localStorage;
  } catch {
    /* Storage may be disabled. */
  }
  return environment;
}

export function useLegacyWalletRecords() {
  const [records, setRecords] = useState<readonly LegacyWalletRecord[] | null>(null);
  useEffect(() => {
    let live = true;
    void findLegacyWallet(legacyEnvironment()).then(
      (found) => {
        if (live) setRecords(found.records);
      },
      () => {
        if (live) setRecords([]);
      }
    );
    return () => {
      live = false;
    };
  }, []);
  return records;
}

type ImportPort = Pick<
  WalletContextValue,
  | 'accounts'
  | 'addPhraseAccount'
  | 'addKeyAccount'
  | 'addDerivedAccount'
  | 'setAccountHidden'
  | 'switchAccount'
>;

/** Completed writes are retained across retries; no secret is kept in this map. */
export async function importLegacyAccounts(
  legacy: LegacyWallet,
  port: ImportPort,
  pin: string | undefined,
  completed: Map<string, ListedAccount>,
  isCurrent: () => boolean = () => true
): Promise<void> {
  const derived = legacy.accounts.filter((account) => account.kind === 'derived');
  const next = Math.max(
    legacy.nextAccountIndex ?? 0,
    ...derived.map((account) => account.index + 1)
  );
  if (derived.length > 0 && !legacy.entropy) throw new Error('Recovery phrase is missing');
  let firstImported: ListedAccount | undefined;
  const add = async (id: string, operation: () => Promise<ListedAccount>) => {
    if (!isCurrent()) throw new Error('Import cancelled');
    const saved = completed.get(id);
    if (saved) return saved;
    let account: ListedAccount;
    try {
      account = await operation();
      completed.set(`new:${id}`, account);
    } catch (error) {
      const failure = error as { code?: string; accountId?: string };
      const existing =
        failure.code === 'ACCOUNT_EXISTS'
          ? [...port.accounts, ...completed.values()].find(
              (entry) => entry.id === `local:${failure.accountId}`
            )
          : undefined;
      if (!existing) throw error;
      account = existing;
    }
    completed.set(id, account);
    return account;
  };
  const makeVisible = async (account: ListedAccount) => {
    if (!isCurrent()) throw new Error('Import cancelled');
    // An earlier account may already be present as a hidden derivation slot.
    await port.setAccountHidden(account.id, false);
    if (!firstImported) firstImported = account;
  };
  const name = (value: string | undefined) => value?.trim().slice(0, 24);
  if (legacy.entropy) {
    const first = await add('phrase:0', () =>
      port.addPhraseAccount(
        { phrase: entropyToMnemonic(legacy.entropy!, wordlist) },
        pin,
        name(derived.find((account) => account.index === 0)?.name)
      )
    );
    if (first.kind !== 'phrase' || !first.secretId)
      throw new Error('Recovery phrase is not stored');
    const existing = port.accounts.filter((account) => account.secretId === first.secretId);
    const known = new Map<number, ListedAccount>([[0, first]]);
    for (const account of existing) {
      const index = Number(account.path?.split('/').at(-1));
      if (Number.isInteger(index)) known.set(index, account);
    }
    for (const [id, account] of completed) {
      if (id.startsWith('phrase:')) known.set(Number(id.slice(7)), account);
    }
    for (let index = 0; index < Math.max(1, next); index += 1) {
      const original = derived.find((account) => account.index === index);
      const account =
        known.get(index) ??
        (await add(`phrase:${index}`, () =>
          port.addDerivedAccount(first.secretId!, name(original?.name))
        ));
      if (account.path !== `m/44'/60'/0'/0/${index}`)
        throw new Error('Earlier derivation index is unavailable');
      if (original) await makeVisible(account);
      // Fill removed derivation slots without presenting them as recovered accounts.
      if (!original && legacy.accounts.length > 0 && completed.has(`new:phrase:${index}`)) {
        if (!isCurrent()) throw new Error('Import cancelled');
        await port.setAccountHidden(account.id, true);
      }
    }
  }
  for (const [index, account] of legacy.accounts.entries()) {
    if (account.kind === 'imported') {
      const imported = await add(`key:${index}`, () =>
        port.addKeyAccount(hexlify(account.bytes), pin, name(account.name))
      );
      await makeVisible(imported);
    }
  }
  if (completed.size === 0) throw new Error('No accounts to import');
  if (!isCurrent()) throw new Error('Import cancelled');
  await port.switchAccount((firstImported ?? completed.get('phrase:0'))!.id);
}

/** Deletes only an imported source, and refuses a source changed since it was opened. */
export async function removeLegacyRecord(
  record: LegacyWalletRecord,
  confirmed: boolean
): Promise<void> {
  if (!confirmed) return;
  if (record.kind === 'cryptojs') {
    const storage = window.localStorage;
    const savedWallet = storage.getItem('paxeer_wallet_state');
    const savedPin = storage.getItem('paxeer_pin_hash');
    if (
      (savedWallet !== null && savedWallet !== record.wallet) ||
      (savedPin !== null && savedPin !== record.pin)
    )
      throw new Error('Earlier wallet changed');
    // Drop session material before the wallet, so a failed removal can safely be retried.
    for (const key of LEGACY_LOCAL_STORAGE_KEYS) {
      if (key !== 'paxeer_wallet_state' && key !== 'paxeer_pin_hash') storage.removeItem(key);
    }
    storage.removeItem('paxeer_wallet_state');
    storage.removeItem('paxeer_pin_hash');
    return;
  }
  const db = await new Promise<IDBDatabase | null>((resolve, reject) => {
    const request = window.indexedDB.open(LEGACY_DATABASE);
    let absent = false;
    let blocked = false;
    request.onupgradeneeded = () => {
      absent = true;
      request.transaction?.abort();
    };
    request.onerror = () =>
      absent ? resolve(null) : reject(new Error('Earlier wallet unavailable'));
    request.onblocked = () => {
      blocked = true;
      reject(new Error('Earlier wallet unavailable'));
    };
    request.onsuccess = () => {
      if (blocked) request.result.close();
      else resolve(request.result);
    };
  });
  if (!db) return;
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction('vaults', 'readwrite');
      const store = transaction.objectStore('vaults');
      const request = store.openCursor();
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) return;
        const value = cursor.value as Record<string, unknown>;
        const namespace = typeof value.namespace === 'string' ? value.namespace : LEGACY_DATABASE;
        if (namespace === record.namespace) {
          if (JSON.stringify(value) !== JSON.stringify(record.value)) {
            transaction.abort();
            return;
          }
          cursor.delete();
        } else {
          const vaultId = (record.value as { vaultId?: unknown }).vaultId;
          const throttle = value.record as { vaultId?: unknown } | undefined;
          if (
            typeof vaultId === 'string' &&
            ((value.kind === 'session' && value.vaultId === vaultId) ||
              (value.kind === 'auth-throttle' && throttle?.vaultId === vaultId))
          )
            cursor.delete();
        }
        cursor.continue();
      };
      transaction.oncomplete = () => resolve();
      transaction.onerror = transaction.onabort = () =>
        reject(new Error('Earlier wallet changed or unavailable'));
    });
  } finally {
    db.close();
  }
}

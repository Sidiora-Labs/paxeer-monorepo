import { expect, test } from 'vitest';
import { computeAddress, HDNodeWallet, SigningKey, verifyMessage } from 'ethers';
import {
  AccountError,
  deriveAccount,
  importAccount,
  signMessage,
  signTransaction,
  signTypedData,
  withDerivedKey,
  withImportedKey,
} from './account.js';
import { phraseToEntropy } from './phrase.js';

const DEVELOPMENT_PHRASE = `${'test '.repeat(11)}junk`;
const DEVELOPMENT_ADDRESS = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';

async function published_phrase_vector_leads_to_its_published_address() {
  const entropy = phraseToEntropy(DEVELOPMENT_PHRASE);
  try {
    expect(await deriveAccount(entropy)).toBe(DEVELOPMENT_ADDRESS);
    expect(await deriveAccount(entropy, 1)).toBe(
      HDNodeWallet.fromPhrase(DEVELOPMENT_PHRASE, '', "m/44'/60'/0'/0/1").address
    );
    for (const index of [-1, 0.5, 2 ** 31]) {
      await expect(deriveAccount(entropy, index)).rejects.toMatchObject({
        code: 'invalid_account',
      });
    }
  } finally {
    entropy.fill(0);
  }
}

async function imported_key_leads_to_the_address_that_ethers_computes() {
  const key = new Uint8Array(32);
  key[31] = 1;
  const expected = computeAddress(new SigningKey(key).publicKey);
  expect(await importAccount(key)).toBe(expected);
  expect(key).toEqual(new Uint8Array(32));
  for (const invalid of [
    new Uint8Array(32),
    new Uint8Array(31).fill(1),
    new Uint8Array(32).fill(255),
  ]) {
    await expect(importAccount(invalid)).rejects.toBeInstanceOf(AccountError);
    expect(invalid).toEqual(new Uint8Array(invalid.length));
  }
}

async function key_bytes_are_zero_after_derivation_and_after_signing() {
  const entropy = phraseToEntropy(DEVELOPMENT_PHRASE);
  const retained: Uint8Array[] = [];
  try {
    await withDerivedKey(entropy, (key) => {
      retained.push(key);
      expect(key.some((byte) => byte !== 0)).toBe(true);
    });
    await expect(
      withDerivedKey(entropy, async (key) => {
        retained.push(key);
        await Promise.resolve();
        throw new Error('callback_refused');
      })
    ).rejects.toMatchObject({ message: 'invalid_account' });
    const signature = await withDerivedKey(entropy, (key) => {
      retained.push(key);
      const result = signMessage(key, 'Device signing');
      expect(key).toEqual(new Uint8Array(32));
      return result;
    });
    expect(verifyMessage('Device signing', signature)).toBe(DEVELOPMENT_ADDRESS);
    for (const operation of [
      (key: Uint8Array) =>
        signTypedData(key, {}, { Invalid: [{ name: 'value', type: 'unknown' }] }, {}),
      (key: Uint8Array) => signTransaction(key, { to: 'invalid' }),
    ]) {
      await expect(
        withDerivedKey(entropy, (key) => {
          retained.push(key);
          try {
            return operation(key);
          } finally {
            expect(key).toEqual(new Uint8Array(32));
          }
        })
      ).rejects.toMatchObject({ code: 'invalid_account' });
    }
    const imported = new Uint8Array(32);
    imported[31] = 1;
    retained.push(imported);
    await expect(
      withImportedKey(imported, () => {
        throw new Error('callback_refused');
      })
    ).rejects.toMatchObject({ message: 'invalid_account' });
    for (const key of retained) expect(key).toEqual(new Uint8Array(32));
  } finally {
    entropy.fill(0);
  }
}

test(
  published_phrase_vector_leads_to_its_published_address.name,
  published_phrase_vector_leads_to_its_published_address
);
test(
  imported_key_leads_to_the_address_that_ethers_computes.name,
  imported_key_leads_to_the_address_that_ethers_computes
);
test(
  key_bytes_are_zero_after_derivation_and_after_signing.name,
  key_bytes_are_zero_after_derivation_and_after_signing
);

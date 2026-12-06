import { browserCrypto } from './ports.js';
import { entropyToMnemonic, mnemonicToEntropy } from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english.js';

export class PhraseError extends Error {
  readonly code = 'invalid_phrase';

  constructor() {
    super('invalid_phrase');
  }
}

export function phraseToEntropy(phrase: string): Uint8Array {
  try {
    const normalized = phrase.trim().toLowerCase().split(/\s+/u).join(' ');
    const count = normalized.split(' ').length;
    if (count !== 12 && count !== 24) throw new PhraseError();
    return mnemonicToEntropy(normalized, wordlist);
  } catch {
    throw new PhraseError();
  }
}

export function entropyToPhrase(entropy: Uint8Array): string {
  try {
    if (entropy.length !== 16 && entropy.length !== 32) throw new PhraseError();
    return entropyToMnemonic(entropy, wordlist);
  } catch {
    throw new PhraseError();
  }
}

export function validatePhrase(phrase: string): boolean {
  try {
    const entropy = phraseToEntropy(phrase);
    entropy.fill(0);
    return true;
  } catch {
    return false;
  }
}

export function normalizePhrase(phrase: string): string {
  const entropy = phraseToEntropy(phrase);
  try {
    return entropyToPhrase(entropy);
  } finally {
    entropy.fill(0);
  }
}

export function generatePhrase(words: 12 | 24 = 12, crypto: Crypto = browserCrypto()): string {
  const entropy = new Uint8Array(words === 12 ? 16 : 32);
  try {
    if (words !== 12 && words !== 24) throw new PhraseError();
    crypto.getRandomValues(entropy);
    return entropyToPhrase(entropy);
  } catch {
    throw new PhraseError();
  } finally {
    entropy.fill(0);
  }
}

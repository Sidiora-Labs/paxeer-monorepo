import { expect, test } from 'vitest';
import {
  entropyToPhrase,
  generatePhrase,
  normalizePhrase,
  PhraseError,
  phraseToEntropy,
  validatePhrase,
} from './phrase.js';

function phrase_of_twelve_and_of_twenty_four_words_passes_its_own_check() {
  expect(generatePhrase().split(' ')).toHaveLength(12);
  for (const words of [12, 24] as const) {
    const phrase = generatePhrase(words);
    expect(phrase.split(' ')).toHaveLength(words);
    expect(validatePhrase(phrase)).toBe(true);
    expect(normalizePhrase(` \t${phrase.toUpperCase().split(' ').join('  \n')} \n`)).toBe(
      phrase
    );
  }
}

function phrase_with_a_wrong_word_or_a_wrong_checksum_is_refused_without_naming_the_word() {
  for (const phrase of [
    `${'abandon '.repeat(11)}notaword`,
    'abandon '.repeat(12),
    'abandon '.repeat(11),
    '',
  ]) {
    expect(validatePhrase(phrase)).toBe(false);
    let failure: unknown;
    try {
      phraseToEntropy(phrase);
    } catch (error) {
      failure = error;
    }
    expect(failure).toBeInstanceOf(PhraseError);
    expect((failure as PhraseError).message).toBe('invalid_phrase');
    expect(JSON.stringify(failure)).toBe('{"code":"invalid_phrase"}');
  }
}

function phrase_and_entropy_turn_into_each_other() {
  for (const size of [16, 32]) {
    const entropy = Uint8Array.from({ length: size }, (_, index) => index);
    const phrase = entropyToPhrase(entropy);
    const restored = phraseToEntropy(phrase);
    expect(restored).toEqual(entropy);
    expect(entropyToPhrase(restored)).toBe(phrase);
    restored.fill(0);
    entropy.fill(0);
  }
  expect(entropyToPhrase(new Uint8Array(16))).toBe(`${'abandon '.repeat(11)}about`);
  expect(() => entropyToPhrase(new Uint8Array(20))).toThrow('invalid_phrase');
}

test(
  phrase_of_twelve_and_of_twenty_four_words_passes_its_own_check.name,
  phrase_of_twelve_and_of_twenty_four_words_passes_its_own_check
);
test(
  phrase_with_a_wrong_word_or_a_wrong_checksum_is_refused_without_naming_the_word.name,
  phrase_with_a_wrong_word_or_a_wrong_checksum_is_refused_without_naming_the_word
);
test(phrase_and_entropy_turn_into_each_other.name, phrase_and_entropy_turn_into_each_other);

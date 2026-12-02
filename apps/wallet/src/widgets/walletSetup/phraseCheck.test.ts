import { wordlist } from '@scure/bip39/wordlists/english.js';
import { describe, expect, it } from 'vitest';
import { generatePhrase, validatePhrase } from '@/lib/wallet/v2/phrase';
import {
  choicesFor,
  cryptoRandomInt,
  firstUnknownWord,
  isRightPick,
  keyState,
  phraseProblem,
  pickPositions,
  placePaste,
  splitPaste,
  suggestionsFor,
  wordState,
} from './phraseCheck';

/** A seeded stand-in for the random source, so cases are repeatable. */
function seeded(seed: number) {
  let value = seed;
  return (max: number) => {
    value = (value * 1103515245 + 12345) % 2147483648;
    return value % max;
  };
}

describe('confirmation check', () => {
  const words = generatePhrase(12).split(' ');

  it('picks three distinct ascending positions', () => {
    for (let seed = 1; seed < 50; seed += 1) {
      const positions = pickPositions(3, 12, seeded(seed));
      expect(positions).toHaveLength(3);
      expect(new Set(positions).size).toBe(3);
      expect([...positions].sort((a, b) => a - b)).toEqual(positions);
      expect(positions.every((position) => position >= 0 && position < 12)).toBe(true);
    }
    expect(pickPositions(3, 24)).toHaveLength(3);
  });

  it('offers six choices: the right word once and five words not in the phrase', () => {
    const choices = choicesFor(words, 4, wordlist, seeded(7));
    expect(choices).toHaveLength(6);
    expect(new Set(choices).size).toBe(6);
    expect(choices.filter((word) => word === words[4])).toHaveLength(1);
    const others = choices.filter((word) => word !== words[4]);
    expect(others.every((word) => !words.includes(word) && wordlist.includes(word))).toBe(true);
  });

  it('accepts only the word at the position', () => {
    expect(isRightPick(words, 2, words[2])).toBe(true);
    expect(isRightPick(words, 2, words[3] === words[2] ? 'zoo' : words[3])).toBe(false);
  });

  it('draws from the platform source within range', () => {
    for (let i = 0; i < 100; i += 1) {
      const value = cryptoRandomInt(7);
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(7);
    }
  });
});

describe('per-word state of the restore field', () => {
  it('is partial while typing a prefix, invalid once left', () => {
    expect(wordState('', wordlist, true)).toBe('empty');
    expect(wordState('aban', wordlist, false)).toBe('partial');
    expect(wordState('aban', wordlist, true)).toBe('invalid');
    expect(wordState(' Abandon ', wordlist, true)).toBe('valid');
    expect(wordState('qqq', wordlist, false)).toBe('invalid');
  });

  it('suggests up to three list words', () => {
    expect(suggestionsFor('ab', wordlist)).toHaveLength(3);
    expect(suggestionsFor('abando', wordlist)).toEqual(['abandon']);
    expect(suggestionsFor('abandon', wordlist)).toEqual([]);
    expect(suggestionsFor('', wordlist)).toEqual([]);
  });

  it('splits a paste, drops numbering, and sizes the fields', () => {
    const phrase = generatePhrase(24);
    const numbered = phrase
      .split(' ')
      .map((word, index) => `${index + 1}. ${word.toUpperCase()}`)
      .join('\n');
    const words = splitPaste(numbered);
    expect(words.join(' ')).toBe(phrase);
    expect(placePaste(words).count).toBe(24);
    const twelve = placePaste(splitPaste('one two three'));
    expect(twelve.count).toBe(12);
    expect(twelve.words.slice(0, 4)).toEqual(['one', 'two', 'three', '']);
  });

  it('names the first wrong word instead of a whole-phrase verdict', () => {
    const words = generatePhrase(12).split(' ');
    expect(phraseProblem(words, wordlist, validatePhrase)).toBeNull();
    const typo = [...words];
    typo[4] = 'notaword';
    typo[8] = 'alsonot';
    expect(phraseProblem(typo, wordlist, validatePhrase)).toEqual({ kind: 'unknown', word: 5 });
    expect(firstUnknownWord(typo, wordlist)).toBe(5);
    const gap = [...words];
    gap[2] = ' ';
    expect(phraseProblem(gap, wordlist, validatePhrase)).toEqual({ kind: 'missing', word: 3 });
    expect(firstUnknownWord(['', 'abandon'], wordlist)).toBeNull();
    const swapped = [...words];
    [swapped[0], swapped[11]] = [swapped[11], swapped[0]];
    const checked = phraseProblem(swapped, wordlist, () => false);
    expect(checked).toEqual({ kind: 'checksum' });
  });
});

describe('key shape', () => {
  it('takes 64 hexadecimal characters with or without 0x', () => {
    const key = 'ab'.repeat(32);
    expect(keyState('')).toBe('empty');
    expect(keyState(key)).toBe('valid');
    expect(keyState(`0x${key}`)).toBe('valid');
    expect(keyState(key.slice(1))).toBe('invalid');
    expect(keyState(`${key.slice(1)}g`)).toBe('invalid');
  });
});

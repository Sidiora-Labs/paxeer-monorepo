/**
 * Pure checks of the setup flows: confirmation positions and choices, per-word state of the restore field,
 * the first wrong word, paste splitting and key shape. Nothing here stores or logs a word.
 */

/** A random integer in [0, max) from the platform's cryptographic source. */
export type RandomInt = (max: number) => number;

export const cryptoRandomInt: RandomInt = (max) => {
  if (max <= 0) return 0;
  const limit = Math.floor(0x1_0000_0000 / max) * max;
  const cell = new Uint32Array(1);
  for (;;) {
    globalThis.crypto.getRandomValues(cell);
    if (cell[0] < limit) return cell[0] % max;
  }
};

/** `count` distinct positions in [0, total), ascending. */
export function pickPositions(count: number, total: number, random: RandomInt = cryptoRandomInt): number[] {
  const pool = Array.from({ length: total }, (_, index) => index);
  const picked: number[] = [];
  for (let i = 0; i < Math.min(count, total); i += 1) {
    const at = random(pool.length);
    picked.push(pool[at]);
    pool.splice(at, 1);
  }
  return picked.sort((a, b) => a - b);
}

/** Six choices for the word at `position`: the right word and five others not in the phrase, shuffled. */
export function choicesFor(
  words: readonly string[],
  position: number,
  list: readonly string[],
  random: RandomInt = cryptoRandomInt,
  size = 6
): string[] {
  const right = words[position];
  const taken = new Set(words);
  const choices = [right];
  let guard = 0;
  while (choices.length < size && guard < 10_000) {
    guard += 1;
    const candidate = list[random(list.length)];
    if (!taken.has(candidate) && !choices.includes(candidate)) choices.push(candidate);
  }
  for (let i = choices.length - 1; i > 0; i -= 1) {
    const j = random(i + 1);
    [choices[i], choices[j]] = [choices[j], choices[i]];
  }
  return choices;
}

/** Whether `picked` is the word at `position`. */
export function isRightPick(words: readonly string[], position: number, picked: string): boolean {
  return words[position] === picked;
}

/**
 * The state of one restore word. While typing (`committed` false) a prefix of a list word is `partial`;
 * once the field is left or a space typed it is `valid` or `invalid`.
 */
export type WordState = 'empty' | 'partial' | 'valid' | 'invalid';

export function cleanWord(raw: string): string {
  return raw.trim().toLowerCase();
}

export function wordState(raw: string, list: readonly string[], committed: boolean): WordState {
  const word = cleanWord(raw);
  if (!word) return 'empty';
  if (list.includes(word)) return 'valid';
  if (!committed && list.some((entry) => entry.startsWith(word))) return 'partial';
  return 'invalid';
}

/** Up to `max` list words starting with what is typed (none once it is a whole word on its own). */
export function suggestionsFor(raw: string, list: readonly string[], max = 3): string[] {
  const word = cleanWord(raw);
  if (!word) return [];
  const found = list.filter((entry) => entry.startsWith(word));
  if (found.length === 1 && found[0] === word) return [];
  return found.slice(0, max);
}

/** Splits pasted text into words; numbering such as "1." or "1)" is dropped. */
export function splitPaste(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[\s,;]+/u)
    .map((token) => token.replace(/^\d+[.):]?/u, ''))
    .filter((token) => token.length > 0);
}

/** The field count a pasted phrase needs and the words placed into it (extra words are dropped). */
export function placePaste(words: readonly string[]): { count: 12 | 24; words: string[] } {
  const count: 12 | 24 = words.length > 12 ? 24 : 12;
  return { count, words: Array.from({ length: count }, (_, index) => words[index] ?? '') };
}

/** What stops a phrase: the first missing or unknown word (1-based), or a failed checksum. */
export type PhraseProblem =
  | { readonly kind: 'missing'; readonly word: number }
  | { readonly kind: 'unknown'; readonly word: number }
  | { readonly kind: 'checksum' };

export function phraseProblem(
  words: readonly string[],
  list: readonly string[],
  validate: (phrase: string) => boolean
): PhraseProblem | null {
  for (let i = 0; i < words.length; i += 1) {
    const word = cleanWord(words[i]);
    if (!word) return { kind: 'missing', word: i + 1 };
    if (!list.includes(word)) return { kind: 'unknown', word: i + 1 };
  }
  return validate(words.map(cleanWord).join(' ')) ? null : { kind: 'checksum' };
}

/** The first unknown word that is entered (1-based), ignoring empty fields; null when none. */
export function firstUnknownWord(words: readonly string[], list: readonly string[]): number | null {
  for (let i = 0; i < words.length; i += 1) {
    const word = cleanWord(words[i]);
    if (word && !list.includes(word)) return i + 1;
  }
  return null;
}

const KEY_SHAPE = /^(?:0x)?[0-9a-fA-F]{64}$/u;

export type KeyState = 'empty' | 'valid' | 'invalid';

export function keyState(raw: string): KeyState {
  const key = raw.trim();
  if (!key) return 'empty';
  return KEY_SHAPE.test(key) ? 'valid' : 'invalid';
}

/**
 * Ranking of the command palette. Pure: no imports beyond types, no clock, no randomness.
 *
 * A query is compared against each field of an item after folding (lower case, accents removed,
 * runs of white space collapsed). The best kind of match in a field gives its score:
 * exact 100, prefix 80, word prefix 60, substring 40, subsequence 10. A field's score is weighted
 * by the field: title ×1, keyword ×0.9, hint ×0.6, group name ×0.5. An item's score is the best
 * weighted field score. Items are shown in their groups, groups in a fixed order; inside a group
 * the higher score comes first and equal scores keep registration order. At most 8 rows per group
 * and 40 rows in all.
 */

export const MATCH_SCORE = {
  exact: 100,
  prefix: 80,
  wordPrefix: 60,
  substring: 40,
  subsequence: 10,
} as const;

export const FIELD_WEIGHT = {
  title: 1,
  keyword: 0.9,
  hint: 0.6,
  group: 0.5,
} as const;

export const MAX_PER_GROUP = 8;
export const MAX_TOTAL = 40;

/** The fields ranking reads; `order` is the registration order (lower = earlier). */
export interface RankInput<G extends string> {
  key: string;
  group: G;
  title: string;
  hint?: string;
  keywords?: readonly string[];
  order: number;
}

export interface RankedRow<T> {
  item: T;
  score: number;
}

export interface RankedSection<T, G extends string> {
  group: G;
  rows: RankedRow<T>[];
}

export interface RankOptions<G extends string> {
  /** Groups in display order; a group not named here is not shown. */
  groupOrder: readonly G[];
  /** The label of each group as the user reads it (matched with the group weight). */
  groupLabels?: Partial<Record<G, string>>;
  maxPerGroup?: number;
  maxTotal?: number;
}

/** Lower case, accents removed, white space collapsed and trimmed. */
export function fold(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function isSubsequence(needle: string, hay: string): boolean {
  let i = 0;
  for (let j = 0; j < hay.length && i < needle.length; j += 1) {
    if (hay[j] === needle[i]) i += 1;
  }
  return i === needle.length;
}

/** A word starts at the beginning or after a character that is not a letter or digit. */
function hasWordPrefix(needle: string, hay: string): boolean {
  let from = hay.indexOf(needle, 1);
  while (from > 0) {
    if (!/[\p{L}\p{N}]/u.test(hay[from - 1] ?? '')) return true;
    from = hay.indexOf(needle, from + 1);
  }
  return false;
}

/** The unweighted score of a folded query against one field (0 = no match). */
export function matchScore(query: string, field: string): number {
  const q = fold(query);
  const f = fold(field);
  if (!q || !f) return 0;
  if (f === q) return MATCH_SCORE.exact;
  if (f.startsWith(q)) return MATCH_SCORE.prefix;
  if (hasWordPrefix(q, f)) return MATCH_SCORE.wordPrefix;
  if (f.includes(q)) return MATCH_SCORE.substring;
  if (isSubsequence(q.replace(/ /g, ''), f)) return MATCH_SCORE.subsequence;
  return 0;
}

/** The best weighted field score of one item (0 = no match). */
export function scoreItem<G extends string>(
  query: string,
  item: RankInput<G>,
  groupLabel?: string
): number {
  let best = matchScore(query, item.title) * FIELD_WEIGHT.title;
  for (const keyword of item.keywords ?? []) {
    best = Math.max(best, matchScore(query, keyword) * FIELD_WEIGHT.keyword);
  }
  if (item.hint) best = Math.max(best, matchScore(query, item.hint) * FIELD_WEIGHT.hint);
  if (groupLabel) best = Math.max(best, matchScore(query, groupLabel) * FIELD_WEIGHT.group);
  return best;
}

/**
 * Ranks `items` for `query`. An empty query keeps every item of the shown groups in registration
 * order (the caller decides which groups an empty query shows). Deterministic for equal input.
 */
export function rankItems<T extends RankInput<string>>(
  items: readonly T[],
  query: string,
  options: RankOptions<T['group']>
): RankedSection<T, T['group']>[] {
  const perGroup = options.maxPerGroup ?? MAX_PER_GROUP;
  let left = options.maxTotal ?? MAX_TOTAL;
  const empty = fold(query) === '';
  const sections: RankedSection<T, T['group']>[] = [];
  for (const group of options.groupOrder) {
    if (left <= 0) break;
    const label = options.groupLabels?.[group];
    const rows: RankedRow<T>[] = [];
    for (const item of items) {
      if (item.group !== group) continue;
      const score = empty ? 0 : scoreItem(query, item, label);
      if (!empty && score <= 0) continue;
      rows.push({ item, score });
    }
    rows.sort((a, b) => b.score - a.score || a.item.order - b.item.order);
    const kept = rows.slice(0, Math.min(perGroup, left));
    if (kept.length) {
      sections.push({ group, rows: kept });
      left -= kept.length;
    }
  }
  return sections;
}

import { describe, expect, it } from 'vitest';
import {
  FIELD_WEIGHT,
  MATCH_SCORE,
  MAX_PER_GROUP,
  MAX_TOTAL,
  fold,
  matchScore,
  rankItems,
  scoreItem,
  type RankInput,
} from './rank';

type G = 'pages' | 'actions' | 'tokens';
const ORDER: readonly G[] = ['pages', 'actions', 'tokens'];

let n = 0;
function item(group: G, title: string, extra: Partial<RankInput<G>> = {}): RankInput<G> {
  n += 1;
  return { key: `k${n}`, group, title, order: n, ...extra };
}

describe('fold', () => {
  it('lower-cases, strips accents and collapses white space', () => {
    expect(fold('  Préférences   Réseau ')).toBe('preferences reseau');
  });
});

describe('matchScore', () => {
  it('scores each kind of match with its weight', () => {
    expect(matchScore('swap', 'Swap')).toBe(MATCH_SCORE.exact);
    expect(matchScore('sw', 'Swap tokens')).toBe(MATCH_SCORE.prefix);
    expect(matchScore('tok', 'Swap tokens')).toBe(MATCH_SCORE.wordPrefix);
    expect(matchScore('oken', 'Swap tokens')).toBe(MATCH_SCORE.substring);
    expect(matchScore('swtk', 'Swap tokens')).toBe(MATCH_SCORE.subsequence);
    expect(matchScore('zz', 'Swap tokens')).toBe(0);
  });

  it('treats a word after a punctuation mark as a word start', () => {
    expect(matchScore('lock', 'Auto-lock')).toBe(MATCH_SCORE.wordPrefix);
    expect(matchScore('rpc', 'Network & RPC')).toBe(MATCH_SCORE.wordPrefix);
  });

  it('is case and accent blind and gives 0 for an empty query', () => {
    expect(matchScore('ÉCH', 'echange')).toBe(MATCH_SCORE.prefix);
    expect(matchScore('   ', 'Wallet')).toBe(0);
  });
});

describe('scoreItem', () => {
  it('weights keyword, hint and group matches below a title match', () => {
    const it1 = item('pages', 'Activity', { keywords: ['history'], hint: 'Transfers' });
    expect(scoreItem('activity', it1)).toBe(100);
    expect(scoreItem('history', it1)).toBeCloseTo(100 * FIELD_WEIGHT.keyword);
    expect(scoreItem('transfers', it1)).toBeCloseTo(100 * FIELD_WEIGHT.hint);
    expect(scoreItem('pages', it1, 'Pages')).toBeCloseTo(100 * FIELD_WEIGHT.group);
    expect(scoreItem('nothing', it1, 'Pages')).toBe(0);
  });

  it('takes the best weighted field', () => {
    const it1 = item('pages', 'Wallet', { keywords: ['wal'] });
    // title prefix 80 against keyword exact 100 × 0.9 = 90: the keyword wins.
    expect(scoreItem('wal', it1)).toBeCloseTo(90);
    expect(scoreItem('wallet', it1)).toBe(100);
  });
});

describe('rankItems', () => {
  it('orders groups by the given order and rows by score', () => {
    const a = item('tokens', 'Paxeer', { keywords: ['PAX'] });
    const b = item('pages', 'Swap');
    const c = item('actions', 'Swap tokens');
    const d = item('pages', 'Wallet');
    const out = rankItems([a, b, c, d], 'swap', { groupOrder: ORDER });
    expect(out.map((s) => s.group)).toEqual(['pages', 'actions']);
    expect(out[0]!.rows.map((r) => r.item.title)).toEqual(['Swap']);
    expect(out[1]!.rows[0]!.score).toBe(MATCH_SCORE.prefix);
  });

  it('keeps registration order for equal scores, whatever the input order', () => {
    const x = item('tokens', 'USD coin', { order: 2 });
    const y = item('tokens', 'USD tether', { order: 1 });
    const out = rankItems([x, y], 'usd', { groupOrder: ORDER });
    expect(out[0]!.rows.map((r) => r.item.title)).toEqual(['USD tether', 'USD coin']);
    const again = rankItems([y, x], 'usd', { groupOrder: ORDER });
    expect(again).toEqual(out);
  });

  it('ranks a higher score first inside a group', () => {
    const sub = item('pages', 'Discover', {});
    const exact = item('pages', 'Cover');
    const out = rankItems([sub, exact], 'cover', { groupOrder: ORDER });
    expect(out[0]!.rows.map((r) => r.item.title)).toEqual(['Cover', 'Discover']);
  });

  it('matches a group by its label', () => {
    const a = item('tokens', 'Paxeer');
    const out = rankItems([a], 'tokens', {
      groupOrder: ORDER,
      groupLabels: { tokens: 'Tokens' },
    });
    expect(out[0]!.rows[0]!.score).toBeCloseTo(100 * FIELD_WEIGHT.group);
  });

  it('shows at most 8 rows per group and 40 in all', () => {
    const many: RankInput<G>[] = [];
    for (let i = 0; i < 20; i += 1) many.push(item('pages', `Alpha ${i}`));
    for (let i = 0; i < 20; i += 1) many.push(item('actions', `Alpha ${i}`));
    for (let i = 0; i < 20; i += 1) many.push(item('tokens', `Alpha ${i}`));
    const out = rankItems(many, 'alpha', { groupOrder: ORDER });
    expect(out.every((s) => s.rows.length <= MAX_PER_GROUP)).toBe(true);
    expect(out.reduce((t, s) => t + s.rows.length, 0)).toBe(24);
    const wide = rankItems(many, 'alpha', { groupOrder: ORDER, maxPerGroup: 30 });
    expect(wide.reduce((t, s) => t + s.rows.length, 0)).toBe(MAX_TOTAL);
  });

  it('keeps every item of the shown groups in registration order for an empty query', () => {
    const a = item('pages', 'Wallet');
    const b = item('pages', 'Swap');
    const c = item('actions', 'Send');
    const out = rankItems([b, c, a], '', { groupOrder: ['pages'] });
    expect(out).toHaveLength(1);
    expect(out[0]!.rows.map((r) => r.item.title)).toEqual(['Wallet', 'Swap']);
  });

  it('leaves out groups that are not named in the order', () => {
    const a = item('tokens', 'Swap token');
    expect(rankItems([a], 'swap', { groupOrder: ['pages'] })).toEqual([]);
  });
});

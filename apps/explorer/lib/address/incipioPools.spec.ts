import { describe, expect, it } from 'vitest';

import {
  getIncipioPoolEntry, getIncipioPoolLabels, normalizePoolSymbol, poolName, replaceIncipioPoolLabels,
} from './incipioPools';

describe('incipio pool labels', () => {
  it('cleans symbols before placing them in the incipio name', () => {
    expect(normalizePoolSymbol('  \u202E<b>x</b>\n')).toBe('<b>x</b>');
    expect(normalizePoolSymbol('12345678901234567890')).toBe('123456789012…');
    expect(normalizePoolSymbol('\u200B\u200E')).toBe('');
    expect(poolName('PAXDRAW')).toBe('incipio pool · PAXDRAW');
  });

  it('keeps an unknown address unlabeled', () => {
    expect(getIncipioPoolEntry('0x0000000000000000000000000000000000000001')).toBeUndefined();
  });

  it('takes the answer as the whole list, and keeps the last one when the answer is empty', () => {
    const before = getIncipioPoolLabels();
    const added = { address: '0x00000000000000000000000000000000000000A1', tokenAddress: '0x00000000000000000000000000000000000000b1', symbol: 'NEW' };
    replaceIncipioPoolLabels([ ...before.slice(1), added ]);
    expect(getIncipioPoolEntry(before[0].address)).toBeUndefined();
    expect(getIncipioPoolEntry(added.address)?.name).toBe('incipio pool · NEW');
    replaceIncipioPoolLabels([]);
    expect(getIncipioPoolLabels()).toHaveLength(before.length);
    replaceIncipioPoolLabels(before);
    expect(getIncipioPoolEntry(before[0].address)).toBeDefined();
    expect(getIncipioPoolEntry(added.address)).toBeUndefined();
  });

  it('gives the same entry object while the label stands', () => {
    const { address } = getIncipioPoolLabels()[0];
    expect(getIncipioPoolEntry(address)).toBe(getIncipioPoolEntry(address.toUpperCase().replace('0X', '0x')));
  });
});

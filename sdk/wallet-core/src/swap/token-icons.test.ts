import { expect, test } from 'vitest';
import { SWAP_TOKENS } from './constants.js';

test('built-in token icons do not distribute access credentials', () => {
  for (const { iconUrl } of SWAP_TOKENS) {
    if (!iconUrl) continue;
    const url = new URL(iconUrl, 'https://wallet.example');
    expect(url.username || url.password).toBe('');
    expect([...url.searchParams.keys()]).not.toContain('token');
  }
});

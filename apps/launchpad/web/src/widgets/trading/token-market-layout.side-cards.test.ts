import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const source = readFileSync(fileURLToPath(new URL('./token-market-layout.tsx', import.meta.url)), 'utf8');

describe('coin page side cards', () => {
  it('sideCardsDoNotStretch', () => {
    const aside = /<aside aria-label="Trade and coin details" className="([^"]+)"/.exec(source);
    expect(aside).not.toBeNull();
    const tokens = aside![1].split(/\s+/);
    // Two columns from md up: each card keeps the height of its content instead of the row's tallest neighbour.
    expect(tokens).toContain('md:grid-cols-2');
    expect(tokens).toContain('items-start');
    expect(tokens.some(token => /(?:^|:)items-(?:stretch|baseline|end|center)$/.test(token))).toBe(false);
  });
});

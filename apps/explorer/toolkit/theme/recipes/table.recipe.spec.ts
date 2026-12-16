import { describe, expect, it } from 'vitest';

import { recipe } from './table.recipe';

const scan = recipe.variants?.variant.scan;

describe('table recipe, scan variant', () => {
  it('draws the header row on the table header surface with the sortable accent', () => {
    expect(scan?.columnHeader).toMatchObject({
      '&[aria-sort]': { color: 'accent' },
      bg: 'surface',
      borderBottomWidth: '1px',
      borderColor: 'hairline',
    });
  });

  it('separates every row with the divider border and drops it on the last one', () => {
    expect(scan?.cell).toMatchObject({ borderBottomWidth: '1px', borderColor: 'hairline' });
    expect(scan?.row).toMatchObject({ bg: 'surface', _hover: { bg: 'raised' } });
    expect(scan?.row?._last).toEqual({ '& td': { borderBottomWidth: '0' } });
  });

  it('keeps line as the default variant', () => {
    expect(recipe.variants?.variant.line).toBeDefined();
    expect(recipe.defaultVariants?.variant).toBe('line');
  });
});

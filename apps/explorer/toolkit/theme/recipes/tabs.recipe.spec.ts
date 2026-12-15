import { describe, expect, it } from 'vitest';

import { recipe } from './tabs.recipe';

const pill = recipe.variants?.variant.pill;

describe('tabs recipe, pill variant', () => {
  it('drops the underline of the list and scrolls the pills sideways', () => {
    expect(pill?.list).toMatchObject({ border: 'none', flexWrap: 'nowrap', overflowX: 'auto' });
    expect(pill?.list?._horizontal).toEqual({ _before: { display: 'none' } });
  });

  it('gives every pill the control radius and a raised surface', () => {
    expect(pill?.trigger).toMatchObject({
      borderRadius: 'control',
      bg: 'raised',
      color: 'text.primary',
    });
  });

  it('fills the selected pill with the accent', () => {
    expect(pill?.trigger?._selected).toMatchObject({
      bg: 'accentFill',
      color: 'white',
    });
  });

  it('keeps the segmented variant and the default the rest of the app uses', () => {
    expect(recipe.variants?.variant.segmented).toBeDefined();
    expect(recipe.defaultVariants?.variant).toBe('solid');
  });
});

// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { BUY_PRESETS, PresetChip, presetAmountText } from './trade-panel-parts';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const noop = () => {};
let mounted: { root: Root; container: HTMLDivElement } | null = null;

function render(node: React.ReactElement): HTMLDivElement {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => { root.render(node); });
  mounted = { root, container };
  return container;
}

afterEach(() => {
  if (!mounted) return;
  const { root, container } = mounted;
  act(() => { root.unmount(); });
  container.remove();
  mounted = null;
});

const CLIP = /^(truncate|overflow-|text-ellipsis|line-clamp|break-|whitespace-(?!nowrap))/;
const BORDER = /\b(border(?!-0\b|-none\b)(-[a-z0-9/\[\]-]+)?|divide-[a-z]|ring-(?!offset)[a-z0-9]|outline-(?!none|focus|2|offset)[a-z]+)\b/;

/** A chip is single-line by construction: nowrap, nothing that clips or ellipsises, and one word of text. */
function expectSingleLine(chip: HTMLButtonElement) {
  const classes = chip.className.split(/\s+/);
  expect(classes).toContain('whitespace-nowrap');
  expect(classes).toContain('min-w-0');
  expect(classes.filter(name => CLIP.test(name))).toEqual([]);
  expect(classes.filter(name => BORDER.test(name))).toEqual(['border', 'border-transparent']);
  expect(chip.querySelector('br')).toBeNull();
  expect(chip.textContent).not.toMatch(/\s/);
}

describe('quick-amount chips never wrap or clip at the right-rail width', () => {
  it('the buy side quick amounts fit their chip text without shortening', () => {
    expect(BUY_PRESETS.every(preset => presetAmountText(preset) === preset)).toBe(true);
  });

  it('Terminal quick-trade card: the xs chip is single-line with tighter type', () => {
    const container = render(<PresetChip size="xs" active={false} onClick={noop} label="Set 1000000.5 USDL">{presetAmountText('1000000.5')}</PresetChip>);
    const chip = container.querySelector('button')!;
    expectSingleLine(chip);
    expect(chip.className.split(/\s+/)).toEqual(expect.arrayContaining(['px-1', 'text-xs']));
    expect(chip.textContent).toBe('1M');
    expect(chip.getAttribute('aria-label')).toBe('Set 1000000.5 USDL');
  });

  it('long user presets get a short chip text; the exact amount stays in the accessible name', () => {
    const cases: Array<[string, string]> = [
      ['25', '25'], ['1000.5', '1000.5'], ['12.345678', '12.346'], ['100.000001', '100'],
      ['2500000', '2.5M'], ['999999999999.123456', '1T'], ['0.000001', '<0.01'],
    ];
    for (const [amount, text] of cases) {
      expect(presetAmountText(amount)).toBe(text);
      expect(presetAmountText(amount).length).toBeLessThanOrEqual(6);
    }
  });
});

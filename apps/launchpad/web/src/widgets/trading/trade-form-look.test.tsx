import { JSDOM } from 'jsdom';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import { ActionButton, AmountInput, PresetChip, type TradeActionState } from './trade-panel-parts';

function amountFieldTakesTheDefaultHeight() {
  const tree = JSDOM.fragment(renderToStaticMarkup(<AmountInput amount="25" onChange={() => {}} inputDecimals={6} />));
  expect(tree.querySelector('.h-control-height-lg')).toBeNull();
  const input = tree.querySelector('input')!;
  expect([...input.classList]).toEqual(expect.arrayContaining(['min-h-control-height-md', 'text-md', 'font-bold', 'border-surface-3']));
  expect(input.className).not.toContain('control-edge');
}

function tradeActionTakesTheDefaultHeight() {
  const states: TradeActionState[] = [
    { kind: 'insufficient', assetSymbol: 'USDL' },
    { kind: 'ready', side: 'buy', tokenSymbol: 'COIN' },
  ];
  for (const state of states) {
    const tree = JSDOM.fragment(renderToStaticMarkup(<ActionButton state={state} side="buy" onClick={() => {}} />));
    expect(tree.querySelector('button')!.classList.contains('min-h-control-height-md')).toBe(true);
    expect(tree.querySelector('.h-control-height-lg, .min-h-control-height-lg')).toBeNull();
  }
}

function presetChipDrawsNoControlEdge() {
  for (const active of [false, true]) {
    const tree = JSDOM.fragment(renderToStaticMarkup(<PresetChip active={active} onClick={() => {}}>25</PresetChip>));
    const chip = tree.querySelector('button')!;
    expect(chip.classList.contains('border-transparent')).toBe(true);
    expect(chip.classList.contains(active ? 'bg-surface-3' : 'bg-surface-2')).toBe(true);
    expect(chip.className).not.toContain('control-edge');
  }
}

test(amountFieldTakesTheDefaultHeight.name, amountFieldTakesTheDefaultHeight);
test(tradeActionTakesTheDefaultHeight.name, tradeActionTakesTheDefaultHeight);
test(presetChipDrawsNoControlEdge.name, presetChipDrawsNoControlEdge);

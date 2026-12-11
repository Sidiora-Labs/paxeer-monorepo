// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';

type Read = { data?: unknown; isPending: boolean; error: Error | null };
const read = vi.hoisted(() => ({ current: { isPending: true, error: null } as Read }));

vi.mock('@/core/network/contracts', () => ({
  useReadOpticalRegistryGetOpticalMetadata: () => read.current,
}));

import { OpticalPresetPicker } from './optical-preset-picker';

const registered = [
  '0x1111111111111111111111111111111111111111',
  '0x2222222222222222222222222222222222222222',
  '0x3333333333333333333333333333333333333333',
  '0x4444444444444444444444444444444444444444',
  '0x5555555555555555555555555555555555555555',
];

let root: Root | undefined;
let host: HTMLDivElement;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(() => {
  read.current = { isPending: true, error: null };
});
afterEach(() => {
  act(() => root?.unmount());
  host.remove();
  root = undefined;
});

function show(reasonFor: (address: string) => string | null, value = registered[0]) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(<OpticalPresetPicker value={value} onChange={() => {}} registered={registered} registry={{ state: 'ready' }} reasonFor={reasonFor} />));
}

/** Visible text: screen-reader-only copies are left out. */
function visibleText(node: Element): string {
  const clone = node.cloneNode(true) as Element;
  clone.querySelectorAll('.sr-only').forEach(hidden => hidden.remove());
  return clone.textContent ?? '';
}

test('customRulesRowReadsCountAndState', () => {
  show(() => 'locked', 'standard');
  const summary = host.querySelector<HTMLElement>('summary')!;
  const text = visibleText(summary);
  expect(text).toContain('5 presets');
  expect(text).toContain('Coming soon');
  expect(text).not.toMatch(/\d,\s*coming soon/i);
  const mark = [...summary.querySelectorAll<HTMLElement>('*')].find(node => node.children.length === 0 && node.textContent === 'Coming soon');
  expect(mark).toBeDefined();
  const note = host.querySelector('[role="status"]')!.textContent ?? '';
  expect(note).not.toMatch(/coming soon/i);
  expect(note).toContain("can't be changed after the coin is created");
});

test('customRulesRowReadsCountAndState with some presets open', () => {
  show(address => (address === registered[0] ? null : 'locked'), 'standard');
  const text = visibleText(host.querySelector('summary')!);
  expect(text).toContain('5 presets');
  expect(text).toContain('4 coming soon');
  act(() => root!.unmount());
  host.remove();
  show(() => null, 'standard');
  const open = visibleText(host.querySelector('summary')!);
  expect(open).toContain('5 presets');
  expect(open).not.toMatch(/coming soon/i);
});

test('customRuleCardShowsOneAddress', () => {
  read.current = { isPending: true, error: null };
  show(() => 'locked');
  const loadingCard = host.querySelector<HTMLElement>('[data-optical-card]')!;
  expect(loadingCard).not.toBeNull();
  expect(host.textContent).not.toContain('Loading...');
  expect(loadingCard.querySelector('.sl-skeleton')).not.toBeNull();
  act(() => root!.unmount());
  host.remove();

  read.current = { data: { name: 'AntiSnipeOptical', description: 'Default AntiSnipeOptical preset', riskLevel: 1n, auditor: 'Sidiora' }, isPending: false, error: null };
  show(() => 'locked');
  const cards = [...host.querySelectorAll<HTMLElement>('[data-optical-card]')];
  expect(cards).toHaveLength(5);
  const card = cards[0];
  const text = visibleText(card);
  expect(text).not.toContain('AntiSnipeOptical');
  expect(text).toContain('Anti-snipe');
  expect(text).toContain('Risk level 1');
  expect(text).toContain('Audited by Sidiora');
  // One address: the short form once, never the full one beside it.
  expect(text.match(/0x[0-9a-f]{2,}/gi)).toHaveLength(1);
  expect(text).not.toContain(registered[0]);
  const copies = [...card.querySelectorAll<HTMLButtonElement>('button')].filter(button => /copy/i.test(button.getAttribute('aria-label') ?? ''));
  expect(copies).toHaveLength(1);
  // A copy control never sits inside the selectable card button.
  expect(copies[0].closest('[role="radio"]')).toBeNull();
  expect(card.querySelector('[role="radio"]')).not.toBeNull();
});

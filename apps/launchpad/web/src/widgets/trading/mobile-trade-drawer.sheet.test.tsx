// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, expect, test, vi } from 'vitest';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const viewer = vi.hoisted(() => ({ current: null as string | null }));
const openAuthModal = vi.hoisted(() => vi.fn());

vi.mock('wagmi', () => ({ useAccount: () => ({ isConnected: !!viewer.current }) }));
vi.mock('@/shell/auth-modal-store', () => ({ openAuthModal }));
vi.mock('./trade-panel', () => ({
  default: ({ presentation, onClose }: { presentation?: string; onClose?: () => void }) => (
    <form aria-label="Trade" data-presentation={presentation}>
      <button type="button" aria-label="Close trade drawer" onClick={onClose} />
    </form>
  ),
}));

const { default: MobileTradeDrawer } = await import('./mobile-trade-drawer');

let mounted: Array<{ root: Root; container: HTMLDivElement }> = [];
function render(node: React.ReactElement): HTMLDivElement {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => { root.render(node); });
  mounted.push({ root, container });
  return container;
}
afterEach(() => {
  for (const { root, container } of mounted) { act(() => { root.unmount(); }); container.remove(); }
  mounted = [];
  openAuthModal.mockReset();
});

const classes = (element: Element | null) => (element?.getAttribute('class') ?? '').split(/\s+/);
const POOL = '0x00000000000000000000000000000000000000b0';

test('fixedActionIsAccentFilledSignedOut', () => {
  viewer.current = null;
  const container = render(<MobileTradeDrawer poolAddress={POOL} />);
  const bar = container.querySelector('[data-mobile-trade-cta="sign-in"]')!;
  const action = bar.querySelector<HTMLButtonElement>('button')!;
  expect(action.textContent).toBe('Connect wallet to trade');
  expect(classes(action)).toEqual(expect.arrayContaining(['bg-accent', 'text-on-accent', 'h-10', 'rounded-sm', 'w-full']));
  expect(classes(action).filter(name => /inverse|canvas|pill/.test(name))).toEqual([]);
  act(() => { action.click(); });
  expect(openAuthModal).toHaveBeenCalledWith('trade');
});

test('sheetOpensWithHandleAndPanelCarriesClose', () => {
  viewer.current = '0x00000000000000000000000000000000000000a1';
  const container = render(<MobileTradeDrawer poolAddress={POOL} />);
  const action = container.querySelector<HTMLButtonElement>('[data-mobile-trade-cta="trade"] button')!;
  expect(action.textContent).toBe('Trade');
  expect(classes(action)).toEqual(expect.arrayContaining(['bg-accent', 'text-on-accent', 'h-10']));
  act(() => { action.click(); });
  const sheet = container.querySelector<HTMLElement>('#mobile-trade-drawer')!;
  expect(sheet.getAttribute('role')).toBe('dialog');
  const handle = sheet.querySelector('[data-sheet-handle]')!;
  expect(classes(handle)).toEqual(expect.arrayContaining(['h-1', 'w-12']));
  // The shared sheet handle carries its own 12 px offset from the top edge.
  expect(classes(handle)).toContain('mt-3');
  const form = sheet.querySelector('form[aria-label="Trade"]')!;
  expect(form.getAttribute('data-presentation')).toBe('sheet');
  expect(classes(form.parentElement)).toContain('px-4');
  // The panel's own close control is the only one: no separate close row above it.
  expect(sheet.querySelectorAll('[aria-label="Close trade drawer"]')).toHaveLength(1);
  act(() => { sheet.querySelector<HTMLButtonElement>('[aria-label="Close trade drawer"]')!.click(); });
  expect(sheet.hidden).toBe(true);
});

// @vitest-environment jsdom
import { applySurfaceTestStyle } from '@/core/app-foundation/surface-test-style';
import React, { act } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createRoot, type Root } from 'react-dom/client';
import {
  AppRouterContext,
  type AppRouterInstance,
} from 'next/dist/shared/lib/app-router-context.shared-runtime';
import PasteAddress from './paste-address';

const push = vi.fn();
const router = { back() {}, forward() {}, refresh() {}, push, replace() {}, prefetch() {} } as unknown as AppRouterInstance;

beforeAll(() => {
  applySurfaceTestStyle();
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

const mounted: Root[] = [];
async function render() {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  mounted.push(root);
  await act(async () => {
    root.render(
      <AppRouterContext.Provider value={router}>
        <PasteAddress />
      </AppRouterContext.Provider>
    );
  });
  return container.querySelector<HTMLButtonElement>('button[aria-label="Open a coin from a pasted address"]')!;
}

function clipboard(readText: () => Promise<string>) {
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { readText } });
}

afterEach(() => {
  for (const root of mounted.splice(0)) act(() => root.unmount());
  document.body.innerHTML = '';
  push.mockReset();
});

const classes = (element: Element | null | undefined) =>
  (element?.getAttribute('class') ?? '').split(/\s+/).filter(Boolean);

describe('paste chip inside the search field', () => {
  it('is a 28 px chip with its word from lg and the clipboard icon alone on a phone', async () => {
    const chip = await render();
    const face = chip.querySelector('[data-paste-face]')!;
    expect(classes(face)).toEqual(expect.arrayContaining(['h-7', 'rounded-xs', 'bg-surface-3', 'text-text-muted']));
    expect(chip.querySelector('[data-paste-word]')?.textContent).toBe('Paste');
    expect(classes(chip.querySelector('[data-paste-word]'))).toEqual(expect.arrayContaining(['hidden', 'lg:inline']));
    expect(face.querySelector('svg')).not.toBeNull();
    expect(chip.getAttribute('aria-haspopup')).toBe('dialog');
  });

  it('opens the coin from a clipboard address, as before', async () => {
    clipboard(async () => 'see https://example.invalid/coin/0xCE20DA50F92D21D8BEE497910C782E9AA25B6263 here');
    const chip = await render();
    await act(async () => chip.click());
    expect(push).toHaveBeenCalledWith('/coin/0xce20da50f92d21d8bee497910c782e9aa25b6263');
  });

  it('falls back to the address dialog when the clipboard cannot be read', async () => {
    clipboard(async () => {
      throw new DOMException('denied', 'NotAllowedError');
    });
    const chip = await render();
    await act(async () => chip.click());
    const dialog = document.querySelector('[aria-label="Open a coin by address"]')!;
    expect(dialog).not.toBeNull();
    expect(chip.getAttribute('aria-expanded')).toBe('true');
    const input = dialog.querySelector<HTMLInputElement>('input')!;
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    await act(async () => {
      setValue.call(input, '0x1111111111111111111111111111111111111111');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => dialog.querySelector<HTMLFormElement>('form')!.requestSubmit());
    expect(push).toHaveBeenCalledWith('/coin/0x1111111111111111111111111111111111111111');
  });
});

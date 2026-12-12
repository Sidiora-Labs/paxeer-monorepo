// @vitest-environment jsdom
import { TradeExecutionProvider } from './transaction-controls/deployment-context';
import { productionTradeDeployment } from './transaction-controls/providers';
import React, { act } from 'react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('@/ui/primitives/use-popover', async original => ({
  ...await original<typeof import('@/ui/primitives/use-popover')>(),
  usePopoverPosition: () => ({ top: 0, left: 0, minWidth: 0 }),
}));

const { TradeSettingsPopover } = await import('./trade-settings-popover');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  document.documentElement.style.setProperty('--sl-space-2', '8px');
});

let mounted: { root: Root; container: HTMLDivElement } | null = null;
afterEach(() => {
  if (!mounted) return;
  act(() => mounted!.root.unmount());
  mounted.container.remove();
  mounted = null;
});

function tokenValue(name: string): string {
  const css = readFileSync(join(process.cwd(), 'src/app/tokens.css'), 'utf8');
  return new RegExp(`${name}:\\s*([^;]+);`).exec(css)?.[1].trim() ?? '';
}

function tradeSettingsPopoverKeepsItsEdge() {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  mounted = { root, container };
  act(() => root.render(<TradeSettingsPopover slippageBps={100} onSlippageChange={() => undefined} />));
  const trigger = container.querySelector('button[aria-haspopup="dialog"]') as HTMLButtonElement;
  act(() => trigger.click());

  const dialog = document.body.querySelector('dialog[role="dialog"]');
  expect(dialog).not.toBeNull();
  expect(dialog!.querySelector('input[role="switch"]')).not.toBeNull();
  const tokens = (dialog!.getAttribute('class') ?? '').split(/\s+/);
  // The floating layer draws the 1 px hairline; nothing on the popover takes it away.
  expect(tokens).toContain('sl-floating');
  expect(tokens.filter(token => /^border-(0|none|transparent)$/.test(token))).toEqual([]);
  const tokensCss = readFileSync(join(process.cwd(), 'src/app/tokens.css'), 'utf8');
  expect(tokensCss).toMatch(/\.sl-floating,\s*\.sl-native-dialog\.sl-floating\s*\{[^}]*border:\s*var\(--sl-edge-width\)\s+solid\s+var\(--sl-surface-3\)/);
  expect(tokenValue('--sl-edge-width')).toBe('0.0625rem');
  // A 16 px radius, like the other popovers.
  expect(tokens).toContain('rounded-md');
  expect(tokenValue('--sl-radius-md')).toBe('1rem');
}

describe('trade settings popover', () => {
  it(tradeSettingsPopoverKeepsItsEdge.name, tradeSettingsPopoverKeepsItsEdge);
});

it('omits the permit switch and approved contract for caller payment', () => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  mounted = { root, container };
  act(() => root.render(
    <TradeExecutionProvider deployment={{ ...productionTradeDeployment, callerPayment: true }}>
      <TradeSettingsPopover slippageBps={100} onSlippageChange={() => undefined} spender={productionTradeDeployment.spender} />
    </TradeExecutionProvider>,
  ));
  act(() => container.querySelector('button')!.click());
  const dialog = document.body.querySelector('dialog')!;
  expect(dialog.textContent).toContain('Network fee');
  expect(dialog.textContent).not.toMatch(/permit|approved contract/i);
  expect(dialog.querySelector('[role="switch"]')).toBeNull();
});

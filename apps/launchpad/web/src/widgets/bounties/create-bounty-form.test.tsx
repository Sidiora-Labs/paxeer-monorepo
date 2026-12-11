// @vitest-environment jsdom
import React, { act } from 'react';
import { afterEach, beforeAll, expect, test, vi } from 'vitest';
import { createRoot, type Root } from 'react-dom/client';
import { CreateBountyForm } from './create-bounty-form';

const mutate = vi.fn();

vi.mock('@tanstack/react-query', () => ({ useQuery: () => ({ data: undefined, status: 'pending', isFetching: false }) }));
vi.mock('@/core/market/operations', () => ({ useOperations: () => ({}) }));
vi.mock('@/core/market/use-pool-snapshot', () => ({ usePoolSnapshot: () => ({ data: undefined, isPending: false }) }));
vi.mock('@/shell/auth-modal-store', () => ({ openAuthModal: vi.fn() }));
vi.mock('./use-bounties', () => ({
  useBountiesAvailability: () => ({ loadable: { state: 'ready', data: { generatedAt: '2026-12-11T00:00:00Z' } }, retry: () => {} }),
}));
vi.mock('./bounty-card', () => ({ BountyCard: () => null }));
vi.mock('./funding-step', () => ({ FundingStep: () => null }));
vi.mock('./bounty-token-chip', () => ({ BountyTokenChip: () => null }));
vi.mock('./use-bounty-mutations', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./use-bounty-mutations')>()),
  useCreateBounty: () => ({ signedIn: true, mutation: { isPending: false, isSuccess: false, error: null, mutate } }),
}));

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

const mounted: Array<{ root: Root; container: HTMLDivElement }> = [];
function mount(): HTMLDivElement {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(<CreateBountyForm />));
  mounted.push({ root, container });
  return container;
}
afterEach(() => {
  for (const { root, container } of mounted.splice(0)) {
    act(() => root.unmount());
    container.remove();
  }
});

function field(container: HTMLElement, label: string): HTMLInputElement | HTMLTextAreaElement {
  const found = [...container.querySelectorAll('label')].find(item => item.textContent?.startsWith(label));
  const control = found ? container.ownerDocument.getElementById(found.htmlFor) : null;
  if (!control) throw new Error(`no field ${label}`);
  return control as HTMLInputElement | HTMLTextAreaElement;
}

function type(control: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto = control instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  act(() => {
    Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(control, value);
    control.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

function rewardError(container: HTMLElement, value: string): string | null {
  type(field(container, 'Reward'), value);
  act(() => { container.querySelector('form')?.requestSubmit(); });
  const reward = field(container, 'Reward');
  return container.ownerDocument.getElementById(`${reward.id}-error`)?.textContent ?? null;
}

const FORMAT = 'Enter the amount in digits, like 25 or 2.5';
const NOT_POSITIVE = 'Enter a reward above 0';
const DECIMALS = 'Use up to 6 decimal places';
const TOO_LARGE = 'That reward is larger than a bounty can hold, enter a smaller amount';

function rewardFieldSaysWhatIsWrong() {
  const container = mount();
  type(field(container, 'Title'), 'Write the docs');
  type(field(container, 'Description'), 'A page that explains the fee strategies');

  const cases: Array<[string, string]> = [
    ['abc', FORMAT],
    ['1e3', FORMAT],
    ['.5', FORMAT],
    ['1e80', FORMAT],
    ['0', NOT_POSITIVE],
    ['0.000000', NOT_POSITIVE],
    ['-5', NOT_POSITIVE],
    ['0.0000001', DECIMALS],
    ['2.1234567', DECIMALS],
    [`1${'0'.repeat(72)}`, TOO_LARGE],
  ];
  for (const [value, message] of cases) expect([value, rewardError(container, value)]).toEqual([value, message]);
  expect(mutate).not.toHaveBeenCalled();

  // Every message is its own.
  expect(new Set([FORMAT, NOT_POSITIVE, DECIMALS, TOO_LARGE]).size).toBe(4);

  // Plain amounts pass and reach the request unchanged.
  expect(rewardError(container, '25')).toBeNull();
  expect(mutate).toHaveBeenLastCalledWith(expect.objectContaining({ budgetRaw: '25000000' }));
  expect(rewardError(container, '0.000001')).toBeNull();
  expect(mutate).toHaveBeenLastCalledWith(expect.objectContaining({ budgetRaw: '1' }));

  // The reward is set in the same text face as the form's other fields and the app's other amount inputs.
  const reward = field(container, 'Reward');
  expect(reward.className).not.toMatch(/font-mono|--sl-font-mono/);
  expect(reward.className.replace(/\s+/g, ' ')).toBe(field(container, 'Title').className.replace(/\s+/g, ' '));
}
test(rewardFieldSaysWhatIsWrong.name, rewardFieldSaysWhatIsWrong);

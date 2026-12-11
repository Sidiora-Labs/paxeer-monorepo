// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, expect, test } from 'vitest';
import { CreatorRewardsOptions } from './create-form-fields';
import type { FeeStrategy } from './use-create-prefill';

let root: Root | undefined;
let host: HTMLDivElement;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = undefined;
});

// The coin form renders this row as `create-rewards`, the chain form as `chain-rewards`.
function Harness({ id }: { id: string }) {
  const [value, setValue] = React.useState<FeeStrategy>(0);
  return <CreatorRewardsOptions id={id} value={value} onChange={setValue} />;
}

function buttonNamed(name: string): HTMLButtonElement {
  const found = [...host.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent?.trim() === name);
  if (!found) throw new Error(`No button named ${name}`);
  return found;
}

const radios = () => [...host.querySelectorAll<HTMLElement>('[role="radio"]')];

test.each(['create-rewards', 'chain-rewards'])('collapsedRewardsKeepTheSelectedOption (%s)', id => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(<Harness id={id} />));
  act(() => host.querySelector<HTMLElement>(`#${id}`)!.click());

  act(() => buttonNamed('More options').click());
  const burn = radios().find(radio => radio.textContent?.includes('Burn'))!;
  act(() => burn.click());
  act(() => buttonNamed('Fewer options').click());

  const visible = radios();
  expect(visible.map(radio => radio.textContent?.trim())).toContain('Burn');
  expect(visible.find(radio => radio.textContent?.includes('Burn'))!.getAttribute('aria-checked')).toBe('true');
  expect(visible.filter(radio => radio.getAttribute('aria-checked') === 'true')).toHaveLength(1);
  expect(visible.some(radio => radio.textContent?.includes('LP rewards'))).toBe(false);
  expect(host.querySelector(`#${id}`)!.textContent).toContain('Burn');
  // The checked radio is the one reached with Tab.
  expect(visible.find(radio => radio.getAttribute('tabindex') === '0')?.textContent).toContain('Burn');
});

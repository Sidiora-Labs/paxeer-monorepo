// @vitest-environment jsdom
import React, { act } from 'react';
import { afterEach, beforeAll, expect, test, vi } from 'vitest';
import { createRoot, type Root } from 'react-dom/client';
import { TabStrip, type TabItem } from './controls';

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

const mounted: Array<{ root: Root; container: HTMLDivElement }> = [];
function mount(node: React.ReactElement): HTMLDivElement {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(node));
  mounted.push({ root, container });
  return container;
}
afterEach(() => {
  for (const { root, container } of mounted.splice(0)) {
    act(() => root.unmount());
    container.remove();
  }
});

function press(key: string) {
  const target = document.activeElement as HTMLElement;
  act(() => { target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })); });
}

function tabs(container: HTMLElement) {
  return [...container.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
}

function focusOnlyTabIsNotActivatedByArrowKeys() {
  const onChange = vi.fn();
  const items: TabItem<'a' | 'b' | 'c'>[] = [
    { id: 'a', label: 'A' },
    { id: 'b', label: 'B' },
    { id: 'c', label: 'C', locked: true, activateOnFocus: false },
  ];
  const container = mount(<TabStrip label="Lists" tabs={items} active="a" onChange={onChange} />);
  const [a, b, c] = tabs(container);

  // Default unchanged: a plain tab activates when an arrow key focuses it.
  act(() => a.focus());
  press('ArrowRight');
  expect(document.activeElement).toBe(b);
  expect(onChange).toHaveBeenLastCalledWith('b');
  onChange.mockClear();

  press('ArrowRight');
  expect(document.activeElement).toBe(c);
  press('Home');
  expect(document.activeElement).toBe(a);
  expect(onChange).toHaveBeenLastCalledWith('a');
  onChange.mockClear();
  press('End');
  press('ArrowLeft');
  press('ArrowRight');
  expect(document.activeElement).toBe(c);
  expect(onChange.mock.calls.map(call => call[0])).toEqual(['b']);
  onChange.mockClear();

  press('Enter');
  expect(onChange).toHaveBeenLastCalledWith('c');
  press(' ');
  expect(onChange.mock.calls.map(call => call[0])).toEqual(['c', 'c']);
  onChange.mockClear();
  act(() => c.click());
  expect(onChange).toHaveBeenLastCalledWith('c');

  // Enter on a tab that activates on focus is left to the button itself.
  act(() => b.focus());
  onChange.mockClear();
  press('Enter');
  expect(onChange).not.toHaveBeenCalled();
}
test(focusOnlyTabIsNotActivatedByArrowKeys.name, focusOnlyTabIsNotActivatedByArrowKeys);

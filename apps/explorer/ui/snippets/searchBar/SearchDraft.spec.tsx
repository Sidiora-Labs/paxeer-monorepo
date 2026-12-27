// @vitest-environment jsdom

import React from 'react';

import InitialFrame from 'ui/shared/layout/InitialFrame';
import { render } from 'ui/shared/layout/testWrapper';
import { expect, it, vi } from 'vitest';
import { act, fireEvent } from 'vitest/lib';

import SearchBarDesktop from './SearchBarDesktop';
import type { Draft } from './SearchDraft';
import { SearchDraft } from './SearchDraft';

vi.mock('next/router', async() => (await import('ui/shared/layout/testWrapper')).nextRouterModule());

it('hands focus and the insertion point to the live search before the next input', () => {
  const draft = { current: null } as React.RefObject<Draft | null>;
  const mounted = render(<SearchDraft.Provider value={ draft }><InitialFrame pathname="/"/></SearchDraft.Provider>);
  const first = mounted.container.querySelector('input')!;
  first.focus();
  fireEvent.change(first, { target: { value: 'ac' } });
  first.setSelectionRange(1, 1);

  function NextLetter() {
    React.useLayoutEffect(() => {
      const field = document.activeElement;
      if (field instanceof HTMLInputElement) {
        const pos = field.selectionStart!;
        fireEvent.change(field, { target: { value: field.value.slice(0, pos) + 'b' + field.value.slice(pos) } });
      }
    }, []);
    return null;
  }

  mounted.rerender(<SearchDraft.Provider value={ draft }><SearchBarDesktop isHeroBanner/><NextLetter/></SearchDraft.Provider>);
  const live = mounted.container.querySelector('input')!;
  expect(document.activeElement).toBe(live);
  expect(live.value).toBe('abc');
});

it('accepts a burst of queued input events without a nested update or a missing letter', () => {
  const { container } = render(<SearchBarDesktop isHeroBanner/>);
  const input = container.querySelector('input')!;
  act(() => input.focus());
  const text = 'abcdefghijklmnopqrstuvwxyz'.repeat(4);
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  // Dispatch native edits back to back, as when the main thread finishes a long task.
  act(() => {
    for (const letter of text) {
      setValue.call(input, input.value + letter);
      input.dispatchEvent(new InputEvent('input', { data: letter, bubbles: true }));
    }
  });
  expect(input.value).toBe(text);
});

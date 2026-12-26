// @vitest-environment jsdom

import { fireEvent } from '@testing-library/react';
import React from 'react';

import { render } from 'ui/shared/layout/testWrapper';
import { expect, it, vi } from 'vitest';

import Sol2UmlDiagram from './Sol2UmlDiagram';

let allowNavigation = () => true;

vi.mock('next/router', () => ({
  useRouter: () => ({
    beforePopState: (guard: () => boolean) => {
      allowNavigation = guard;
    },
  }),
}));

vi.mock('lib/api/useApiQuery', () => ({
  'default': (resource: string) => ({
    data: resource === 'general:contract' ? { name: 'Vault' } : { svg: btoa('<svg/>') },
  }),
}));

it('opens the full-screen diagram without a backdrop that can intercept the next click', async() => {
  const original = window.history.state;
  const { getByRole, findByRole, unmount } = render(<Sol2UmlDiagram addressHash="0x1"/>);
  try {
    fireEvent.click(getByRole('button', { name: /UML diagram/ }));
    await findByRole('dialog');
    expect(document.querySelector('[data-scope="dialog"][data-part="backdrop"]')).toBeNull();
  } finally {
    unmount();
    window.history.replaceState(original, '');
  }
});

it('keeps viewer history out of the page router and releases it when closed', () => {
  const { getByRole, unmount } = render(<Sol2UmlDiagram addressHash="0x1"/>);
  const original = window.history.state;
  const trigger = getByRole('button', { name: /UML diagram/ });
  fireEvent.click(trigger);
  const viewer = window.history.state;

  // Check the router's decision before the viewer receives the same event.
  window.history.replaceState(original, '');
  expect(allowNavigation()).toBe(false);
  fireEvent(window, new PopStateEvent('popstate', { state: original }));
  expect(allowNavigation()).toBe(true);

  window.history.replaceState(viewer, '');
  expect(allowNavigation()).toBe(false);
  unmount();
  expect(allowNavigation()).toBe(true);
  window.history.replaceState(original, '');
});

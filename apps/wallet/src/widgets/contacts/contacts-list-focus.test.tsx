// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { addContact, loadContacts, updateContact } from '@/lib/contacts';
import { ContactTestShell } from './test-support';
import { ContactsShellPage } from './ContactsPage';

const frame = { isTop: true };
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement;

function renderContacts() {
  return (
    <ContactTestShell isTop={frame.isTop}>
      <ContactsShellPage />
    </ContactTestShell>
  );
}

beforeEach(() => {
  localStorage.clear();
  window.history.replaceState(null, '', '/wallet/?screen=settings&page=contacts');
  for (const [i, name] of ['Ada', 'Grace', 'Linus'].entries()) {
    addContact(name, `0x${String(i + 1).padStart(40, '0')}`);
  }
  frame.isTop = true;
  container = document.createElement('div');
  document.body.appendChild(container);
});

afterEach(async () => {
  await act(async () => root?.unmount());
  container.remove();
});

it('keeps the row nodes and the focus when the list reloads on return to the top', async () => {
  await act(async () => {
    root = createRoot(container);
    root.render(renderContacts());
  });
  const rows = () => Array.from(container.querySelectorAll<HTMLElement>('[data-contact-row]'));
  expect(rows()).toHaveLength(3);
  const before = rows();
  const target = before[1].matches('button')
    ? before[1]
    : (before[1].querySelector('button') as HTMLElement);
  act(() => target.focus());
  expect(document.activeElement).toBe(target);

  // A form page covers the list, saves (a new contact and an edited one), and leaves.
  frame.isTop = false;
  await act(async () => root!.render(renderContacts()));
  updateContact(loadContacts()[1].id, { name: 'Grace H' });
  addContact('Margaret', `0x${'4'.padStart(40, '0')}`);
  frame.isTop = true;
  await act(async () => root!.render(renderContacts()));

  const after = rows();
  expect(after).toHaveLength(4);
  for (let i = 0; i < 3; i++) expect(after[i]).toBe(before[i]);
  expect(target.isConnected).toBe(true);
  expect(document.activeElement).toBe(target);
  expect(after[1].textContent).toContain('Grace H');
});

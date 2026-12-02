// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Contact } from '@/lib/contacts';
import { en } from '@/lib/locale/messages';

const store: { list: Contact[] } = { list: [] };
const frame = { isTop: true };

vi.mock('@/lib/contacts', () => ({
  loadContacts: () => store.list.map((contact) => ({ ...contact })),
  searchContacts: (query: string) => store.list.filter((contact) => contact.name.toLowerCase().includes(query)),
  addContact: vi.fn(),
  updateContact: vi.fn(),
  deleteContact: vi.fn(),
  getContactByAddress: vi.fn(),
  getContactById: vi.fn(),
}));
vi.mock('@/providers/LocaleProvider', () => ({ useLocale: () => ({ t: en }) }));
vi.mock('@/widgets/shell/useShell', () => ({
  useShell: () => ({ interface: 'desktop', pushSheetPage: vi.fn() }),
  useFrame: () => frame,
  useShellHeader: () => undefined,
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement;

const contact = (id: string, name: string): Contact =>
  ({ id, name, address: `0x${id.padStart(40, '0')}`, createdAt: 1, updatedAt: 1 }) as Contact;

beforeEach(() => {
  store.list = [contact('1', 'Ada'), contact('2', 'Grace'), contact('3', 'Linus')];
  frame.isTop = true;
  container = document.createElement('div');
  document.body.appendChild(container);
});

afterEach(async () => {
  await act(async () => root?.unmount());
  container.remove();
});

it('keeps the row nodes and the focus when the list reloads on return to the top', async () => {
  const { ContactsShellPage } = await import('./ContactsPage');
  await act(async () => {
    root = createRoot(container);
    root.render(<ContactsShellPage />);
  });
  const rows = () => Array.from(container.querySelectorAll<HTMLElement>('[data-contact-row]'));
  expect(rows()).toHaveLength(3);
  const before = rows();
  const target = before[1].matches('button') ? before[1] : (before[1].querySelector('button') as HTMLElement);
  act(() => target.focus());
  expect(document.activeElement).toBe(target);

  // A form page covers the list, saves (a new contact and an edited one), and leaves.
  frame.isTop = false;
  await act(async () => root!.render(<ContactsShellPage />));
  store.list = [contact('1', 'Ada'), contact('2', 'Grace H'), contact('3', 'Linus'), contact('4', 'Margaret')];
  frame.isTop = true;
  await act(async () => root!.render(<ContactsShellPage />));

  const after = rows();
  expect(after).toHaveLength(4);
  for (let i = 0; i < 3; i++) expect(after[i]).toBe(before[i]);
  expect(target.isConnected).toBe(true);
  expect(document.activeElement).toBe(target);
  expect(after[1].textContent).toContain('Grace H');
});

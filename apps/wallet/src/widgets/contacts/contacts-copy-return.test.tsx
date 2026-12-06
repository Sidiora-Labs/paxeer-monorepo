// @vitest-environment jsdom
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { Toaster } from '@/components/ui/toaster';
import { addContact, getContactById, loadContacts } from '@/lib/contacts';
import type { ShellCore } from '@/widgets/shell/context';
import { topRoute } from '@/widgets/shell/navigator';
import { useShellCore } from '@/widgets/shell/useShell';
import { ContactForm } from './ContactFormScreen';
import { ContactsList, ContactsShellPage } from './ContactsPage';
import { ContactTestShell } from './test-support';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ADDRESS = '0x00000000000000000000000000000000000000b1';
const OTHER_ADDRESS = '0x00000000000000000000000000000000000000c1';
let root: Root;
let host: HTMLDivElement;
let shell: ShellCore;
const clipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard');

beforeEach(() => {
  localStorage.clear();
  window.history.replaceState(null, '', '/wallet/?screen=settings&page=contacts');
  document.documentElement.setAttribute('data-motion', 'reduced');
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  document.documentElement.removeAttribute('data-motion');
  if (clipboardDescriptor) Object.defineProperty(navigator, 'clipboard', clipboardDescriptor);
  else Reflect.deleteProperty(navigator, 'clipboard');
});

async function mount(child: ReactElement, iface: 'phone' | 'desktop') {
  await act(async () => {
    root.render(
      <>
        <ContactTestShell
          interface={iface}
          onShell={(value) => {
            shell = value;
          }}
        >
          {child}
        </ContactTestShell>
        <Toaster />
      </>
    );
  });
}

async function click(selector: string) {
  const button = host.querySelector<HTMLButtonElement>(selector);
  expect(button).not.toBeNull();
  await act(async () => button!.click());
}

async function fill(id: string, value: string) {
  const input = host.querySelector<HTMLInputElement | HTMLTextAreaElement>(`#${id}`)!;
  const prototype =
    input instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function returnThroughHistory(action: () => void) {
  await act(async () => {
    const returned = new Promise<void>((resolve) => {
      window.addEventListener('popstate', () => resolve(), { once: true });
    });
    action();
    await returned;
  });
}

function successToasts() {
  return Array.from(host.querySelectorAll('[data-ui="toast"][data-variant="success"]'))
    .map((toast) => toast.textContent);
}

function ContactPages() {
  const core = useShellCore();
  const route = topRoute(core.location);
  const page = 'page' in route ? route.page : undefined;
  if (page === 'contacts') return <ContactsShellPage />;
  const id = page?.startsWith('contacts/edit/') ? page.slice('contacts/edit/'.length) : undefined;
  return (
    <ContactForm
      key={id ?? 'new'}
      mode={id ? 'edit' : 'new'}
      contact={id ? getContactById(id) : undefined}
      accounts={[]}
      onLeave={() => core.pop()}
    />
  );
}

for (const iface of ['phone', 'desktop'] as const) {
  test(`row copies the full address with success feedback without editing on ${iface}`, async () => {
    const contact = addContact('Wallet B', ADDRESS);
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    const onEdit = vi.fn();
    await mount(<ContactsList onAdd={vi.fn()} onEdit={onEdit} />, iface);
    const row = host.querySelector('[data-contact-row]')!;
    const buttons = Array.from(row.querySelectorAll('button'));
    expect(buttons.map((button) => button.getAttribute('aria-label'))).toEqual([
      'Edit contact: Wallet B',
      'Copy address: Wallet B',
      'Send to Wallet B',
    ]);
    await click('button[aria-label="Copy address: Wallet B"]');
    expect(writeText).toHaveBeenCalledExactlyOnceWith(ADDRESS);
    expect(onEdit).not.toHaveBeenCalled();
    expect(host.querySelector('button[aria-label="Copied"]')).not.toBeNull();
    expect(successToasts()).toContain('Address copied');
    expect(topRoute(shell.location)).toMatchObject({ page: 'contacts' });
    await click('button[aria-label="Edit contact: Wallet B"]');
    expect(onEdit).toHaveBeenCalledExactlyOnceWith(contact);
  });

  for (const mode of ['new', 'edit'] as const) {
    for (const finish of ['save', 'back'] as const) {
      test(`duplicate shortcut from ${mode} returns to the list after ${finish} on ${iface}`, async () => {
        const saved = addContact('Wallet B', ADDRESS);
        const original = mode === 'edit' ? addContact('Wallet C', OTHER_ADDRESS) : undefined;
        await mount(<ContactPages />, iface);
        await act(async () =>
          shell.pushSheetPage(original ? `contacts/edit/${original.id}` : 'contacts/new')
        );
        const depth = shell.location.sheets.at(-1)!.length;
        await fill('contact-name', 'Wallet C');
        await fill('contact-address', ADDRESS);
        await click('[data-contact-save]');
        expect(host.textContent).toContain('Wallet B already uses this address');
        await click('[data-contact-edit-duplicate]');
        expect(shell.location.overlay).toBeNull();
        expect(topRoute(shell.location)).toMatchObject({ page: `contacts/edit/${saved.id}` });
        expect(shell.location.sheets.at(-1)).toHaveLength(depth);
        expect(host.querySelector<HTMLInputElement>('#contact-name')?.value).toBe('Wallet B');
        if (finish === 'save') {
          await fill('contact-name', 'Wallet B2');
          await returnThroughHistory(() =>
            host.querySelector<HTMLButtonElement>('[data-contact-save]')!.click()
          );
          expect(successToasts()).toContain('Wallet B2 updated');
        } else {
          await returnThroughHistory(() => shell.pop());
        }
        expect(topRoute(shell.location)).toMatchObject({ page: 'contacts' });
        expect(host.querySelector('#contacts-search')).not.toBeNull();
        expect(host.querySelector('[data-contact-row]')?.textContent).toContain(
          finish === 'save' ? 'Wallet B2' : 'Wallet B'
        );
        expect(host.querySelector('[data-view="contact-form"]')).toBeNull();
        expect(host.textContent).not.toContain('already uses this address');
        expect(shell.location.overlay).toBeNull();
        expect(loadContacts()).toHaveLength(mode === 'edit' ? 2 : 1);
        if (original) expect(getContactById(original.id)).toEqual(original);
      });
    }
  }
}

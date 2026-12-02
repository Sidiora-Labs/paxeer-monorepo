// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { PAGE_RE } from '@/domains/shell';
import { contactsShellPages, ContactsShellPage } from './shell-route';
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach } from 'vitest';
import {
  addContact,
  updateContact,
  loadContacts,
  getContactById,
  DuplicateContactError,
  hasContactChanges,
} from '@/lib/contacts';
import { ContactForm, DELETE_CONTACT_OVERLAY } from './ContactFormScreen';
import { ContactTestShell } from './test-support';
import type { ShellCore } from '@/widgets/shell/context';
import { topRoute } from '@/widgets/shell/navigator';
import { SUPPORTED_LOCALES } from '@/lib/locale';
import { contactsWording, contactText } from './wording';
import { Toaster } from '@/components/ui/toaster';
import { shortForm } from '@/components/ui/kit-styles';
import { collectPaletteItems } from '@/widgets/shell/desktop/palette/registry';
import './palette';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLDivElement;
let shell: ShellCore;
const ADA = '0x0000000000000000000000000000000000000001';
const GRACE = '0x0000000000000000000000000000000000000002';

beforeEach(() => {
  localStorage.clear();
  window.history.replaceState(null, '', '/wallet/?screen=settings&page=contacts');
  document.documentElement.setAttribute('data-motion', 'reduced');
  host = document.createElement('div');
  document.body.appendChild(host);
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  host.remove();
  document.documentElement.removeAttribute('data-motion');
});

async function mountView(child: ReactElement, iface: 'phone' | 'desktop' = 'desktop') {
  await act(async () => {
    root ??= createRoot(host);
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

function form(contactId?: string, accounts: readonly { address: string }[] = []) {
  return (
    <ContactForm
      key={contactId ?? 'new'}
      mode={contactId ? 'edit' : 'new'}
      contact={contactId ? getContactById(contactId) : undefined}
      accounts={accounts}
      onLeave={() => shell.pop()}
    />
  );
}

async function fillField(id: string, value: string) {
  await act(async () => {
    const input = host.querySelector<HTMLInputElement | HTMLTextAreaElement>(`#${id}`)!;
    const prototype =
      input instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function click(selector: string) {
  const element = document.querySelector<HTMLElement>(selector);
  expect(element).not.toBeNull();
  await act(async () => element!.click());
}

async function duplicateAddressNamesTheSavedContactAtTheField() {
  const ada = addContact('Ada', ADA);
  const grace = addContact('Grace', GRACE);
  await mountView(form(grace.id));
  await fillField('contact-address', ADA);
  await click('[data-contact-save]');
  expect(host.querySelector('#contact-address-description')?.textContent).toContain(
    'Ada already uses this address'
  );
  expect(host.querySelector('#contact-address')?.getAttribute('aria-invalid')).toBe('true');
  expect(host.querySelector('#contact-address')?.getAttribute('aria-describedby')).toContain(
    'contact-address-description'
  );
  expect(loadContacts()).toEqual([ada, grace]);
  expect(host.querySelector('[data-contact-edit-duplicate]')?.textContent).toBe('Edit Ada');
  await click('[data-contact-edit-duplicate]');
  if (shell.location.overlay === 'discard') await act(async () => shell.resolveDiscard(true));
  expect(topRoute(shell.location)).toMatchObject({
    name: 'settings',
    page: `contacts/edit/${ada.id}`,
  });
}

async function newContactCannotDuplicateAnExistingAddress() {
  addContact('Ada', ADA);
  await mountView(form());
  await fillField('contact-name', 'Grace');
  await fillField('contact-address', ADA);
  await click('[data-contact-save]');
  expect(host.querySelector('#contact-address-description')?.textContent).toContain(
    'Ada already uses this address'
  );
  expect(loadContacts()).toHaveLength(1);
}

async function wrongChecksumShowsAFieldErrorAndStoresNothing() {
  await mountView(form());
  await fillField('contact-name', 'Ada');
  await fillField('contact-address', '0x8ba1f109551bd432803012645Ac136ddd64DBA72');
  await click('[data-contact-save]');
  expect(host.querySelector('#contact-address-description')?.textContent).toBe(
    contactsWording.en.checksum
  );
  expect(loadContacts()).toEqual([]);
}

async function ownAccountWarnsAndCanStillBeSaved() {
  await mountView(form(undefined, [{ address: ADA }]));
  await fillField('contact-name', 'My account');
  await fillField('contact-address', ADA);
  expect(host.textContent).toContain(contactsWording.en.ownAccount);
  expect(host.querySelector('[data-contact-save]')?.hasAttribute('disabled')).toBe(false);
  await click('[data-contact-save]');
  expect(loadContacts()).toHaveLength(1);
  expect(loadContacts()[0]).toMatchObject({ name: 'My account', address: ADA });
}

async function sendActionsNavigateToTheSavedContact() {
  const ada = addContact('Ada', ADA);
  await mountView(<ContactsShellPage />);
  expect(host.querySelector('button button')).toBeNull();
  expect(host.querySelector('[data-contact-send]')?.getAttribute('aria-label')).toBe('Send to Ada');
  await click('[data-contact-send]');
  expect(topRoute(shell.location)).toMatchObject({ name: 'send', to: ADA });
  await act(async () => shell.replace({ screen: 'settings', page: 'contacts' }));
  await mountView(form(ada.id));
  expect(host.querySelector('[data-contact-send]')?.textContent).toBe('Send to Ada');
  await click('[data-contact-send]');
  expect(topRoute(shell.location)).toMatchObject({ name: 'send', to: ADA });
}

async function restoredDeleteConfirmationFollowsHistory() {
  const ada = addContact('Ada', ADA);
  for (const iface of ['phone', 'desktop'] as const) {
    await mountView(form(ada.id), iface);
    await act(async () => shell.openOverlay(DELETE_CONTACT_OVERLAY));
    await mountView(<div />, iface);
    await mountView(form(ada.id), iface);
    expect(shell.location.overlay).toBe(DELETE_CONTACT_OVERLAY);
    const cancel = Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find(
      (button) => button.textContent === 'Cancel'
    );
    expect(cancel).toBeDefined();
    await act(async () => {
      const back = new Promise<void>((resolve) =>
        window.addEventListener('popstate', () => resolve(), { once: true })
      );
      cancel!.click();
      await back;
    });
    expect(shell.location.overlay).toBeNull();
    expect(getContactById(ada.id)).toEqual(ada);
  }
}

function contactStoragePreservesValidationAndDuplicateIdentity() {
  const ada = addContact('Ada', '0x8ba1f109551bd432803012645Ac136ddd64DBA72'.toLowerCase());
  expect(() => addContact('Grace', ada.address)).toThrow(DuplicateContactError);
  try {
    addContact('Grace', ada.address);
  } catch (error) {
    expect(error).toBeInstanceOf(DuplicateContactError);
    expect((error as DuplicateContactError).contact).toEqual(ada);
  }
  expect(() =>
    addContact('Wrong checksum', '0x8ba1f109551bd432803012645Ac136ddd64DBA72')
  ).toThrow();
  const grace = addContact('Grace', GRACE);
  expect(() => updateContact(grace.id, { address: ada.address })).toThrow(DuplicateContactError);
  expect(() => updateContact(grace.id, { address: '' })).toThrow();
  expect(() =>
    updateContact(grace.id, { address: '0x8ba1f109551bd432803012645Ac136ddd64DBA72' })
  ).toThrow();
  expect(loadContacts()).toEqual([ada, grace]);
  updateContact(ada.id, { name: 'Ada L' });
  expect(getContactById(ada.id)?.name).toBe('Ada L');
}

function contactWordingCoversEverySupportedLocale() {
  expect(Object.keys(contactsWording).sort()).toEqual([...SUPPORTED_LOCALES].sort());
  for (const words of Object.values(contactsWording)) {
    for (const text of Object.values(words)) expect(text.trim().length).toBeGreaterThan(0);
    expect(contactText(words.duplicate, 'Ada')).toContain('Ada');
    expect(contactText(words.edit, 'Ada')).toContain('Ada');
    expect(contactText(words.send, 'Ada')).toContain('Ada');
    for (const message of [words.added, words.updated, words.deleted, words.deleteTitle]) {
      expect(message).toContain('{name}');
      expect(contactText(message, '  Ada  ')).toContain('Ada');
      expect(contactText(message, '  Ada  ')).not.toContain('  Ada  ');
    }
    expect(words.deleteMessage).toContain('{address}');
  }
  expect(contactText('{name} added', '  $&  ')).toBe('$& added');
}

async function emptyContactsUsesItsPrimaryActionOnBothInterfaces() {
  for (const iface of ['phone', 'desktop'] as const) {
    await mountView(<ContactsShellPage />, iface);
    const action = host.querySelector<HTMLButtonElement>('[data-contacts-add]')!;
    expect(action.tagName).toBe('BUTTON');
    expect(action.textContent).toBe('Add contact');
    expect(action.dataset.variant).toBe('primary');
    expect(action.parentElement?.querySelector('[data-role="empty-title"]')?.textContent).toBe(
      'No contacts yet'
    );
    expect(host.querySelectorAll('button')).toHaveLength(1);
    await click('[data-contacts-add]');
    expect(topRoute(shell.location)).toMatchObject({ name: 'settings', page: 'contacts/new' });
    await act(async () => shell.replace({ screen: 'settings', page: 'contacts' }));
  }
}

async function contactValidationBelongsOnlyToItsField() {
  await mountView(form());
  await act(async () => {
    host
      .querySelector('form')!
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
  expect(host.querySelector('#contact-name')?.getAttribute('aria-invalid')).toBe('true');
  expect(host.querySelector('#contact-name-description')?.textContent).toBe('Name is required');
  expect(host.querySelector('#contact-address')?.getAttribute('aria-invalid')).toBe('false');
  await fillField('contact-name', 'Ada');
  await fillField('contact-address', 'invalid');
  await click('[data-contact-save]');
  expect(host.querySelector('#contact-address-description')?.textContent).toContain(
    'not a valid wallet address'
  );
  expect(host.querySelector('#contact-address')?.getAttribute('aria-describedby')).toBe(
    'contact-address-description'
  );
  expect(host.querySelector('#contact-name')?.getAttribute('aria-invalid')).toBe('false');
  expect(host.querySelector('form > [role="alert"]')).toBeNull();
  expect(loadContacts()).toEqual([]);
}

async function unchangedContactCannotBeSavedOnEitherInterface() {
  const ada = addContact('Ada', ADA, 'Friend');
  for (const iface of ['phone', 'desktop'] as const) {
    await mountView(form(ada.id), iface);
    const save = () => host.querySelector<HTMLButtonElement>('[data-contact-save]')!;
    expect(save().disabled).toBe(true);
    expect(save().textContent).toBe('No changes');
    await fillField('contact-name', '  Ada  ');
    expect(save().disabled).toBe(true);
    await act(async () => {
      host
        .querySelector('form')!
        .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(getContactById(ada.id)).toEqual(ada);
    await fillField('contact-note', 'Colleague');
    expect(save().disabled).toBe(false);
    expect(save().textContent).toBe('Save changes');
    await fillField('contact-note', 'Friend');
    expect(save().disabled).toBe(true);
    await fillField('contact-name', 'Ada');
    const address = host.querySelector<HTMLTextAreaElement>('#contact-address')!;
    expect(address.tagName).toBe('TEXTAREA');
    expect(address.rows).toBe(2);
    expect(address.wrap).toBe('soft');
    expect(address.value).toBe(ADA);
    expect(address.classList.contains('font-mono')).toBe(true);
    expect(host.querySelector('form')?.classList.contains('gap-section')).toBe(true);
  }
}

function contactChangeComparisonMatchesStoredValues() {
  const ada = addContact('  Ada  ', ADA, '  Friend  ');
  expect(hasContactChanges(ada, { name: ' Ada ', address: ` ${ADA} `, note: ' Friend ' })).toBe(
    false
  );
  expect(hasContactChanges(ada, { ...ada, name: 'Ada L' })).toBe(true);
  expect(hasContactChanges(ada, { ...ada, address: GRACE })).toBe(true);
  expect(hasContactChanges(ada, { ...ada, note: '' })).toBe(true);
  const grace = addContact('Grace', GRACE);
  expect(hasContactChanges(grace, { ...grace, note: '  ' })).toBe(false);
}

async function deleteConfirmationNamesTheContactOnBothInterfaces() {
  const ada = addContact('Ada', ADA);
  for (const iface of ['phone', 'desktop'] as const) {
    await mountView(form(ada.id), iface);
    await click('[data-contact-delete]');
    const dialog = document.querySelector('[role="dialog"], [role="alertdialog"]')!;
    expect(dialog.textContent).toContain('Delete Ada?');
    expect(dialog.textContent).toContain(
      `${shortForm(ADA)}. The contact leaves your address book. Nothing is sent and no funds move.`
    );
    const cancel = Array.from(dialog.querySelectorAll('button')).find(
      (button) => button.textContent === 'Cancel'
    )!;
    await act(async () => {
      const back = new Promise<void>((resolve) =>
        window.addEventListener('popstate', () => resolve(), { once: true })
      );
      cancel.click();
      await back;
    });
    expect(getContactById(ada.id)).toEqual(ada);
  }
}

async function contactAddedToastUsesTheTrimmedStoredName() {
  await mountView(form());
  await fillField('contact-name', '  Ada  ');
  await fillField('contact-address', ADA);
  await click('[data-contact-save]');
  expect(document.querySelector('[data-ui="toaster"]')?.textContent).toContain('Ada added');
  expect(document.querySelector('[data-ui="toaster"]')?.textContent).not.toContain('  Ada  ');
  const ada = loadContacts()[0];
  expect(ada.name).toBe('Ada');
}

async function contactUpdatedToastUsesTheTrimmedStoredName() {
  const ada = addContact('Ada', ADA);
  await mountView(form(ada.id));
  await fillField('contact-name', '  Ada L  ');
  await click('[data-contact-save]');
  expect(document.querySelector('[data-ui="toaster"]')?.textContent).toContain('Ada L updated');
  expect(getContactById(ada.id)?.name).toBe('Ada L');
}

async function contactDeletedToastUsesTheTrimmedStoredName() {
  const ada = addContact('  Ada L  ', ADA);
  await mountView(form(ada.id));
  await click('[data-contact-delete]');
  const remove = Array.from(document.querySelectorAll('[role="alertdialog"] button')).find(
    (button) => button.textContent === 'Delete'
  ) as HTMLButtonElement;
  expect(remove).toBeDefined();
  await act(async () => {
    remove.click();
    await new Promise((resolve) => setTimeout(resolve, 10));
  });
  expect(document.querySelector('[data-ui="toaster"]')?.textContent).toContain('Ada L deleted');
  expect(loadContacts()).toEqual([]);
}

async function contactStorageFailureDoesNotInvalidateTheAddress() {
  for (let index = 1; index <= 500; index++) {
    addContact(`Contact ${index}`, `0x${index.toString(16).padStart(40, '0')}`);
  }
  await mountView(form());
  await fillField('contact-name', 'Ada');
  await fillField('contact-address', `0x${'f'.repeat(40)}`);
  await click('[data-contact-save]');
  expect(host.querySelector('form > [role="alert"]')?.textContent).toBeTruthy();
  expect(host.querySelector('#contact-address')?.getAttribute('aria-invalid')).toBe('false');
  expect(host.querySelector('#contact-name')?.getAttribute('aria-invalid')).toBe('false');
  expect(host.querySelector('#contact-address-description')).toBeNull();
  expect(loadContacts()).toHaveLength(500);
}

async function contactsListAndPaletteUseTheSharedShortAddress() {
  const ada = addContact('Ada', ADA);
  await mountView(<ContactsShellPage />);
  const address = host.querySelector('[data-contact-row] .font-mono')!;
  expect(address.textContent).toBe('0x0000…0001');
  expect(address.textContent).toBe(shortForm(ada.address));
  expect(
    collectPaletteItems().find((item) => item.key === `contacts:contact-${ada.id}`)?.hint
  ).toBe(shortForm(ada.address));
}

for (const scenario of [
  duplicateAddressNamesTheSavedContactAtTheField,
  newContactCannotDuplicateAnExistingAddress,
  wrongChecksumShowsAFieldErrorAndStoresNothing,
  ownAccountWarnsAndCanStillBeSaved,
  sendActionsNavigateToTheSavedContact,
  restoredDeleteConfirmationFollowsHistory,
  contactStoragePreservesValidationAndDuplicateIdentity,
  contactWordingCoversEverySupportedLocale,
  emptyContactsUsesItsPrimaryActionOnBothInterfaces,
  contactValidationBelongsOnlyToItsField,
  unchangedContactCannotBeSavedOnEitherInterface,
  contactChangeComparisonMatchesStoredValues,
  deleteConfirmationNamesTheContactOnBothInterfaces,
  contactAddedToastUsesTheTrimmedStoredName,
  contactUpdatedToastUsesTheTrimmedStoredName,
  contactDeletedToastUsesTheTrimmedStoredName,
  contactStorageFailureDoesNotInvalidateTheAddress,
  contactsListAndPaletteUseTheSharedShortAddress,
])
  test(scenario.name, scenario);

const read = (file: string) => readFileSync(join(__dirname, file), 'utf8');

test('one map lists every contacts page and the list page stays exported', () => {
  expect(Object.keys(contactsShellPages)).toEqual([
    'contacts',
    'contacts/new',
    'contacts/edit/:id',
  ]);
  expect(contactsShellPages.contacts).toBe(ContactsShellPage);
  const settings = readFileSync(join(__dirname, '..', 'settings', 'shell-route.tsx'), 'utf8');
  expect(settings).toContain("import { contactsShellPages } from '@/widgets/contacts/shell-route'");
  expect(settings).toContain('...contactsShellPages');
});

test('new and edit open as pages of the Settings sheet', async () => {
  await import('@/widgets/settings/shell-route');
  const { shellPageComponent } = await import('@/widgets/shell/registerShellRoute');
  expect(shellPageComponent('settings', 'contacts')).toBe(contactsShellPages.contacts);
  expect(shellPageComponent('settings', 'contacts/new')).toBe(contactsShellPages['contacts/new']);
  expect(shellPageComponent('settings', 'contacts/edit/1733130000000-ab12cd')).toBe(
    contactsShellPages['contacts/edit/:id']
  );
});

test('contact ids fit a page path', () => {
  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  expect(PAGE_RE.test(`contacts/edit/${id}`)).toBe(true);
});

test('the form keeps its checks, its field ids and its delete sheet in history', () => {
  const form = read('ContactFormScreen.tsx');
  for (const id of ['contact-name', 'contact-address', 'contact-note'])
    expect(form).toContain(`id="${id}"`);
  expect(form).toContain('t.contacts.nameRequired');
  expect(form).toContain('t.contacts.addressRequired');
  expect(form).toContain('/^0x[a-fA-F0-9]{40}$/');
  expect(form).toContain("export const DELETE_CONTACT_OVERLAY = 'delete-contact'");
  expect(form).toContain('maxLength={50}');
  expect(form).toContain('maxLength={100}');
  expect(form).not.toContain('ConfirmDrawer');
});

test('rows open the form under a label that names the contact', () => {
  const list = read('ContactsPage.tsx');
  expect(list).toContain('aria-label={`${t.contacts.editContact}: ${contact.name}`}');
  expect(list).toContain('id="contacts-search"');
  expect(list).toContain("shell.pushSheetPage('contacts/new')");
  expect(list).toContain('shell.pushSheetPage(`contacts/edit/${contact.id}`)');
});

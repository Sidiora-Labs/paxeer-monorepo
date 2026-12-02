import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { PAGE_RE } from '@/domains/shell';
import { contactsShellPages, ContactsShellPage } from './shell-route';

const read = (file: string) => readFileSync(join(__dirname, file), 'utf8');

test('one map lists every contacts page and the list page stays exported', () => {
  expect(Object.keys(contactsShellPages)).toEqual(['contacts', 'contacts/new', 'contacts/edit/:id']);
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
  for (const id of ['contact-name', 'contact-address', 'contact-note']) expect(form).toContain(`id="${id}"`);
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

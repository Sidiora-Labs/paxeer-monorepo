/** Command palette items of the contacts (desktop): every saved contact opens its edit form; one item adds a contact. */
import { loadContacts } from '@/lib/contacts';
import { registerPaletteItems, type PaletteItem } from '@/widgets/shell/desktop/palette/registry';

function shortAddress(address: string): string {
  return address.length > 13 ? `${address.slice(0, 6)}…${address.slice(-4)}` : address;
}

registerPaletteItems('contacts', (): readonly PaletteItem[] => {
  let contacts: ReturnType<typeof loadContacts> = [];
  try {
    contacts = loadContacts();
  } catch {
    contacts = [];
  }
  return [
    {
      id: 'add',
      group: 'actions',
      title: 'Add contact',
      keywords: ['contact', 'address book', 'new contact'],
      run: (shell) => shell.openSheet({ name: 'settings' }, { page: 'contacts/new' }),
    },
    ...contacts.map(
      (contact): PaletteItem => ({
        id: `contact-${contact.id}`,
        group: 'contacts',
        title: contact.name,
        hint: shortAddress(contact.address),
        keywords: [contact.address, ...(contact.note ? [contact.note] : [])],
        run: (shell) => shell.openSheet({ name: 'settings' }, { page: `contacts/edit/${contact.id}` }),
      })
    ),
  ];
});

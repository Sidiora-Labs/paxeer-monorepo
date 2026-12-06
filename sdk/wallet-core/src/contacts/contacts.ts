import { validateEvmAddress } from '../payment/validation.js';
import { createRecentRecipients, type RecentRecipient } from './recents.js';

export interface Contact {
  id: string;
  name: string;
  address: string;
  note?: string;
  createdAt: number;
  updatedAt: number;
}

export interface ContactsRecords {
  contacts: Contact[];
  'recent-recipients': RecentRecipient[];
}

export interface ContactsStore {
  get<K extends keyof ContactsRecords>(key: K): ContactsRecords[K] | null | undefined;
  set<K extends keyof ContactsRecords>(key: K, value: ContactsRecords[K]): void;
}

export function hasContactChanges(
  contact: Contact,
  values: Pick<Contact, 'name' | 'address' | 'note'>
): boolean {
  return (
    values.name.trim() !== contact.name ||
    values.address.trim() !== contact.address ||
    (values.note?.trim() || undefined) !== contact.note
  );
}

export class DuplicateContactError extends Error {
  constructor(readonly contact: Contact) {
    super('A contact with this address already exists');
    this.name = 'DuplicateContactError';
  }
}

function generateId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function createContacts(store: ContactsStore) {
  function loadContacts(): Contact[] {
    return (store.get('contacts') ?? []).map((contact) => ({ ...contact }));
  }

  function persist(contacts: Contact[]): void {
    store.set('contacts', contacts);
  }

  function addContact(name: string, address: string, note?: string): Contact {
    const contacts = loadContacts();

    const normalizedAddr = validateEvmAddress(address).toLowerCase();
    const duplicate = contacts.find((c) => c.address.toLowerCase() === normalizedAddr);
    if (duplicate) throw new DuplicateContactError(duplicate);

    const now = Date.now();
    const contact: Contact = {
      id: generateId(),
      name: name.trim(),
      address: address.trim(),
      note: note?.trim() || undefined,
      createdAt: now,
      updatedAt: now,
    };
    contacts.push(contact);
    persist(contacts);
    return { ...contact };
  }

  function updateContact(
    id: string,
    updates: Partial<Pick<Contact, 'name' | 'address' | 'note'>>
  ): Contact {
    const contacts = loadContacts();
    const idx = contacts.findIndex((c) => c.id === id);
    if (idx === -1) throw new Error('Contact not found');

    if (updates.address !== undefined) {
      const normalizedAddr = validateEvmAddress(updates.address).toLowerCase();
      const duplicate = contacts.find(
        (c) => c.id !== id && c.address.toLowerCase() === normalizedAddr
      );
      if (duplicate) throw new DuplicateContactError(duplicate);
    }

    const contact = contacts[idx];
    if (!contact) throw new Error('Contact not found');
    if (updates.name !== undefined) contact.name = updates.name.trim();
    if (updates.address !== undefined) contact.address = updates.address.trim();
    if (updates.note !== undefined) contact.note = updates.note.trim() || undefined;
    contact.updatedAt = Date.now();

    contacts[idx] = contact;
    persist(contacts);
    return { ...contact };
  }

  function deleteContact(id: string): void {
    const contacts = loadContacts();
    const filtered = contacts.filter((c) => c.id !== id);
    if (filtered.length === contacts.length) throw new Error('Contact not found');
    persist(filtered);
  }

  function searchContacts(query: string): Contact[] {
    if (!query.trim()) return loadContacts();
    const q = query.trim().toLowerCase();
    return loadContacts().filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.address.toLowerCase().includes(q) ||
        (c.note && c.note.toLowerCase().includes(q))
    );
  }

  function getContactByAddress(address: string): Contact | undefined {
    const normalizedAddr = address.trim().toLowerCase();
    return loadContacts().find((c) => c.address.toLowerCase() === normalizedAddr);
  }

  function getContactById(id: string): Contact | undefined {
    return loadContacts().find((c) => c.id === id);
  }

  return {
    loadContacts,
    addContact,
    updateContact,
    deleteContact,
    searchContacts,
    getContactByAddress,
    getContactById,
    ...createRecentRecipients(store),
  };
}

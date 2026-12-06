import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createContacts,
  DuplicateContactError,
  hasContactChanges,
  type ContactsRecords,
  type ContactsStore,
} from './index.js';

const ADA = '0xf8850b62AE017c55be7f571BBad840b4f3DA7D49';
const GRACE = '0x0000000000000000000000000000000000000002';

function storage(records = new Map<string, string>(), prefix = 'paxport:v1:'): ContactsStore {
  return {
    get(key) {
      const saved = records.get(prefix + key);
      return saved === undefined ? undefined : JSON.parse(saved);
    },
    set(key, value) {
      records.set(prefix + key, JSON.stringify(value));
    },
  };
}

afterEach(() => vi.useRealTimers());

describe('contacts', () => {
  it('creates, reads, searches, updates and deletes persisted contacts', () => {
    vi.useFakeTimers();
    vi.setSystemTime(1000);
    const records = new Map<string, string>();
    const contacts = createContacts(storage(records));
    expect(contacts.loadContacts()).toEqual([]);
    const ada = contacts.addContact(' Ada ', ` ${ADA} `, ' Engineer ');
    expect(ada).toMatchObject({
      name: 'Ada',
      address: ADA,
      note: 'Engineer',
      createdAt: 1000,
      updatedAt: 1000,
    });
    const reopened = createContacts(storage(records));
    expect(reopened.getContactById(ada.id)).toEqual(ada);
    expect(reopened.getContactByAddress(` ${ADA.toLowerCase()} `)).toEqual(ada);
    for (const query of [' ada ', 'ENGINEER', ADA.toLowerCase(), ' ']) {
      expect(reopened.searchContacts(query)).toEqual([ada]);
    }
    expect(reopened.searchContacts('missing')).toEqual([]);
    expect(hasContactChanges(ada, { name: ' Ada ', address: ADA, note: ' Engineer ' })).toBe(false);
    expect(hasContactChanges(ada, { ...ada, note: '' })).toBe(true);
    vi.setSystemTime(2000);
    const updated = reopened.updateContact(ada.id, { name: ' Grace ', address: GRACE, note: ' ' });
    expect(updated).toEqual({
      ...ada,
      name: 'Grace',
      address: GRACE,
      note: undefined,
      updatedAt: 2000,
    });
    expect(contacts.getContactById(ada.id)).toEqual(updated);
    expect(contacts.getContactByAddress(ADA)).toBeUndefined();
    contacts.deleteContact(ada.id);
    expect(reopened.loadContacts()).toEqual([]);
    expect(() => contacts.updateContact(ada.id, { name: 'Missing' })).toThrow('Contact not found');
    expect(() => contacts.deleteContact(ada.id)).toThrow('Contact not found');
  });

  it('refuses duplicate addresses on create and update without changing storage', () => {
    const contacts = createContacts(storage());
    const ada = contacts.addContact('Ada', ADA);
    const grace = contacts.addContact('Grace', GRACE);
    expect(() => contacts.addContact('Duplicate', ADA.toLowerCase())).toThrow(
      DuplicateContactError
    );
    try {
      contacts.updateContact(grace.id, { name: 'Changed', address: ADA.toLowerCase() });
      expect.unreachable('Duplicate update must fail');
    } catch (error) {
      expect(error).toBeInstanceOf(DuplicateContactError);
      expect((error as DuplicateContactError).contact).toEqual(ada);
    }
    expect(contacts.loadContacts()).toEqual([ada, grace]);
    expect(contacts.updateContact(ada.id, { address: ADA }).id).toBe(ada.id);
  });

  it('rejects invalid addresses and checksums before persisting', () => {
    const contacts = createContacts(storage());
    expect(() => contacts.addContact('Invalid', '0x1234')).toThrow('valid recipient');
    expect(() => contacts.addContact('Invalid', ADA.replace('AE', 'aE'))).toThrow(
      'valid recipient'
    );
    expect(contacts.loadContacts()).toEqual([]);
    const ada = contacts.addContact('Ada', ADA);
    expect(() => contacts.updateContact(ada.id, { address: 'invalid' })).toThrow('valid recipient');
    expect(contacts.getContactById(ada.id)).toEqual(ada);
  });

  it('keeps storage prefixes independent for both contacts and recents', () => {
    const records = new Map<string, string>();
    const paxport = createContacts(storage(records));
    const evoswap = createContacts(storage(records, 'evoswap.wallet.v1:'));
    paxport.addContact('Ada', ADA);
    paxport.saveRecentRecipient(ADA, 'Ada');
    expect(evoswap.loadContacts()).toEqual([]);
    expect(evoswap.loadRecentRecipients()).toEqual([]);
    evoswap.addContact('Grace', GRACE);
    evoswap.saveRecentRecipient(GRACE, 'Grace');
    expect(paxport.loadContacts().map((contact) => contact.name)).toEqual(['Ada']);
    expect(paxport.loadRecentRecipients().map((recipient) => recipient.label)).toEqual(['Ada']);
    expect([...records.keys()].sort()).toEqual([
      'evoswap.wallet.v1:contacts',
      'evoswap.wallet.v1:recent-recipients',
      'paxport:v1:contacts',
      'paxport:v1:recent-recipients',
    ]);
  });

  it('propagates write failures without mutating records returned by the store', () => {
    const saved = createContacts(storage()).addContact('Ada', ADA);
    const records = { contacts: [saved], 'recent-recipients': [] };
    const contacts = createContacts({
      get: (key) => records[key],
      set: () => {
        throw new Error('Storage full');
      },
    });
    expect(() => contacts.addContact('Grace', GRACE)).toThrow('Storage full');
    expect(() => contacts.updateContact(saved.id, { name: 'Changed' })).toThrow('Storage full');
    expect(() => contacts.deleteContact(saved.id)).toThrow('Storage full');
    expect(() => contacts.saveRecentRecipient(GRACE)).toThrow('Storage full');
    expect(records.contacts).toEqual([saved]);
    expect(saved.name).toBe('Ada');
    expect(records['recent-recipients']).toEqual([]);
  });

  it('keeps returned contacts separate from an in-memory store', () => {
    const records: ContactsRecords = { contacts: [], 'recent-recipients': [] };
    const store: ContactsStore = {
      get: (key) => records[key],
      set: (key, value) => {
        records[key] = value;
      },
    };
    const contacts = createContacts(store);
    const added = contacts.addContact('Ada', ADA);
    const id = added.id;
    added.address = GRACE;
    added.name = 'Changed outside storage';
    const reopened = createContacts(store);
    expect(reopened.getContactById(id)).toMatchObject({ name: 'Ada', address: ADA });
    expect(() => reopened.addContact('Duplicate', ADA)).toThrow(DuplicateContactError);

    const updated = contacts.updateContact(id, { name: 'Grace', address: GRACE });
    updated.address = ADA;
    updated.name = 'Changed outside storage';
    expect(reopened.getContactById(id)).toMatchObject({ name: 'Grace', address: GRACE });
    expect(() => reopened.addContact('Duplicate', GRACE)).toThrow(DuplicateContactError);
    expect(reopened.loadContacts()).toHaveLength(1);
  });
});

describe('recent recipients', () => {
  it('persists the five most recent recipients and moves repeated addresses to the front', () => {
    vi.useFakeTimers();
    vi.setSystemTime(1000);
    const records = new Map<string, string>();
    const contacts = createContacts(storage(records));
    const addresses = Array.from(
      { length: 6 },
      (_, index) => `0x${(index + 1).toString(16).padStart(40, 'a')}`
    );
    for (const address of addresses) contacts.saveRecentRecipient(address);
    const reopened = createContacts(storage(records));
    expect(reopened.loadRecentRecipients().map((recipient) => recipient.address)).toEqual(
      addresses.slice(1).reverse()
    );
    vi.setSystemTime(2000);
    const repeated = addresses[2]!.replaceAll('a', 'A');
    reopened.saveRecentRecipient(repeated, 'Updated');
    expect(contacts.loadRecentRecipients()).toHaveLength(5);
    expect(contacts.loadRecentRecipients()[0]).toEqual({
      address: repeated,
      label: 'Updated',
      timestamp: 2000,
    });
    expect(
      contacts
        .loadRecentRecipients()
        .filter((recipient) => recipient.address.toLowerCase() === repeated.toLowerCase())
    ).toHaveLength(1);
    expect(contacts.loadContacts()).toEqual([]);
  });
});

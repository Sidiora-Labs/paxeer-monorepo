import { createContacts, type ContactsRecords } from '@sidioralabs/paxeer-wallet-core/contacts';
import { contactsRepository, recentRecipientsRepository } from '@/platform/storage/repositories';

export {
  DuplicateContactError,
  hasContactChanges,
  type Contact,
} from '@sidioralabs/paxeer-wallet-core/contacts';

const repositories: {
  [K in keyof ContactsRecords]: {
    read(): ContactsRecords[K];
    write(value: ContactsRecords[K]): void;
  };
} = {
  contacts: contactsRepository,
  'recent-recipients': recentRecipientsRepository,
};

export const {
  loadContacts,
  addContact,
  updateContact,
  deleteContact,
  searchContacts,
  getContactByAddress,
  getContactById,
  loadRecentRecipients,
  saveRecentRecipient,
} = createContacts({
  get: (key) => repositories[key].read(),
  set: (key, value) => repositories[key].write(value),
});

import type { ContactsStore } from './contacts.js';

export interface RecentRecipient {
  address: string;
  label?: string;
  timestamp: number;
}

const MAX = 5;

export function createRecentRecipients(store: ContactsStore) {
  function loadRecentRecipients(): RecentRecipient[] {
    return (store.get('recent-recipients') ?? []).map((recipient) => ({ ...recipient }));
  }

  function saveRecentRecipient(address: string, label?: string): void {
    const existing = loadRecentRecipients().filter(
      (recipient) => recipient.address.toLowerCase() !== address.toLowerCase()
    );
    const updated: RecentRecipient[] = [
      { address, label, timestamp: Date.now() },
      ...existing,
    ].slice(0, MAX);
    store.set('recent-recipients', updated);
  }

  return { loadRecentRecipients, saveRecentRecipient };
}

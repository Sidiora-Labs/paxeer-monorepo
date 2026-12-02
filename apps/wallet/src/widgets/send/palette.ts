'use client';

/**
 * Command palette items of the send flow: one "Send to <contact>" item per saved contact, read each time the
 * palette opens. "Send" itself is one of the palette's built-in actions and is not registered again here.
 */
import { loadContacts } from '@/lib/contacts';
import { DEFAULT_LOCALE, isValidLocale } from '@/lib/locale';
import { getMessages } from '@/lib/locale/messages';
import { registerPaletteItems, type PaletteItem } from '@/widgets/shell/desktop/palette/registry';
import { fill, shortAddress } from './sendEntry';

function words() {
  const lang = typeof document === 'undefined' ? DEFAULT_LOCALE : document.documentElement.lang;
  return getMessages(isValidLocale(lang) ? lang : DEFAULT_LOCALE).send;
}

/** The palette items for the given contacts (exported for its cases). */
export function contactSendItems(
  contacts: readonly { id: string; name: string; address: string }[],
  text: { paletteSendTo: string }
): PaletteItem[] {
  return contacts.map((contact) => ({
    id: `send-to-${contact.id}`,
    group: 'contacts',
    title: fill(text.paletteSendTo, { name: contact.name }),
    hint: shortAddress(contact.address),
    keywords: [contact.name, contact.address],
    run(shell) {
      shell.navigate({ screen: 'send', to: contact.address });
    },
  }));
}

export function registerSendPaletteItems(): () => void {
  return registerPaletteItems('send', () => {
    try {
      return contactSendItems(loadContacts(), words());
    } catch {
      return [];
    }
  });
}

if (typeof window !== 'undefined') registerSendPaletteItems();

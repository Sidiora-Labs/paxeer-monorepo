'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Plus } from 'lucide-react';
import { Avatar, Button, EmptyState, SearchField } from '@/components/ui';
import type { Contact } from '@/lib/contacts';
import type { ShellRoute } from '@/domains/shell';
import { useContacts } from '@/hooks/useContacts';
import { useLocale } from '@/providers/LocaleProvider';
import { GroupRow, RowGroup } from '@/widgets/discover/RowGroup';
import { useFrame, useShell, useShellHeader } from '@/widgets/shell/useShell';
import { ContactFormScreen } from './ContactFormScreen';

function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const letters = words.length > 1 ? `${words[0][0]}${words[1][0]}` : (words[0] ?? '').slice(0, 2);
  return letters.toUpperCase() || '?';
}

function shortAddress(address: string): string {
  return address.length > 13 ? `${address.slice(0, 6)}…${address.slice(-4)}` : address;
}

/**
 * The shell API behind a ref: callbacks that open pages keep one identity for the life of the page, so the
 * header effects that list them run once and do not set the header again on every shell render.
 */
function useStableShell() {
  const shell = useShell();
  const ref = useRef(shell);
  ref.current = shell;
  return ref;
}

/** Settings page `contacts`; the form opens as the sheet page `contacts/new` or `contacts/edit/<id>`. */
export function ContactsShellPage() {
  const shellRef = useStableShell();
  const onAdd = useCallback(() => {
    const shell = shellRef.current;
    shell.pushSheetPage('contacts/new');
  }, [shellRef]);
  const onEdit = useCallback(
    (contact: Contact) => {
      const shell = shellRef.current;
      shell.pushSheetPage(`contacts/edit/${contact.id}`);
    },
    [shellRef]
  );
  return <ContactsList onAdd={onAdd} onEdit={onEdit} />;
}

function ContactsList({ onAdd, onEdit }: { onAdd: () => void; onEdit: (contact: Contact) => void }) {
  const { t } = useLocale();
  const shell = useShell();
  const frame = useFrame();
  const { contacts, search, refresh } = useContacts();
  const [searchQuery, setSearchQuery] = useState('');
  const desktop = shell.interface === 'desktop';

  // A form page above saves to storage: read the list again when this page comes back on top (not on mount, where
  // the list was just read). The rows are keyed by the contact id, so a reload keeps every row node and the focus.
  const wasTop = useRef(frame.isTop);
  useEffect(() => {
    if (frame.isTop && !wasTop.current) refresh();
    wasTop.current = frame.isTop;
  }, [frame.isTop, refresh]);

  // Phone: the add action sits in the bar. Desktop: the pane header carries the "Add contact" pill below.
  useShellHeader(
    {
      variant: 'sheet-pushed',
      title: t.contacts.title,
      trailing: desktop ? [] : [{ icon: 'plus', label: t.contacts.addContact, onPress: onAdd }],
    },
    [t.contacts.title, t.contacts.addContact, onAdd, desktop]
  );

  const filtered = searchQuery ? search(searchQuery) : contacts;
  const count =
    contacts.length === 1 ? t.contacts.oneContact : t.contacts.contactCount.replace('{count}', String(contacts.length));

  const addPill = (
    <Button
      variant="secondary"
      size="compact"
      leading={<Plus aria-hidden="true" />}
      onClick={onAdd}
      data-contacts-add=""
      className="shrink-0"
    >
      {t.contacts.addContact}
    </Button>
  );

  if (contacts.length === 0) {
    return (
      <div data-view="contacts" className="pb-10 desktop:pb-section">
        <EmptyState icon="contacts" title={t.contacts.noContacts} subtitle={t.contacts.noContactsHint} />
        <div className="flex justify-center">
          <Button
            variant="secondary"
            leading={<Plus aria-hidden="true" />}
            onClick={onAdd}
            data-contacts-add=""
          >
            {t.contacts.addContact}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div data-view="contacts" className="pb-10 desktop:pb-section">
      <div className="flex items-center gap-3 px-gutter pt-2 desktop:px-0 desktop:pt-0">
        <SearchField
          id="contacts-search"
          label={t.contacts.searchPlaceholder}
          placeholder={t.contacts.searchPlaceholder}
          value={searchQuery}
          onValueChange={setSearchQuery}
          className="min-w-0 flex-1"
        />
        {desktop && addPill}
      </div>
      {filtered.length === 0 ? (
        <EmptyState icon="search" compact title={`${t.contacts.noResults} “${searchQuery}”`} />
      ) : (
        <>
          <RowGroup className="mt-4 px-gutter desktop:px-0" label={t.contacts.title} surface={desktop ? 'card' : 'raised'}>
            {filtered.map((contact) => (
              <GroupRow
                key={contact.id}
                data-contact-row=""
                aria-label={`${t.contacts.editContact}: ${contact.name}`}
                onClick={() => onEdit(contact)}
                media={<Avatar size={desktop ? 32 : 40} initials={initials(contact.name)} />}
                title={contact.name}
                titleClassName="font-semibold"
                sub={
                  <>
                    <span className="font-mono">{shortAddress(contact.address)}</span>
                    {contact.note ? <span> · {contact.note}</span> : null}
                  </>
                }
                chevron
              />
            ))}
          </RowGroup>
          <p className="mt-4 px-gutter text-center text-footnote text-pax-tertiary" aria-live="polite">
            {count}
          </p>
        </>
      )}
    </div>
  );
}

/** Page `contacts/new`. */
export function ContactNewPage() {
  const shellRef = useStableShell();
  const leave = useCallback(() => shellRef.current.pop(), [shellRef]);
  return <ContactFormScreen mode="new" onLeave={leave} />;
}

/** Page `contacts/edit/<id>`. */
export function ContactEditPage({ route }: { route: ShellRoute }) {
  const shellRef = useStableShell();
  const leave = useCallback(() => shellRef.current.pop(), [shellRef]);
  const page = (route as { page?: string }).page ?? '';
  const id = page.startsWith('contacts/edit/') ? page.slice('contacts/edit/'.length) : '';
  return <ContactFormScreen key={id} mode="edit" contactId={id} onLeave={leave} />;
}

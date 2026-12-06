'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Plus } from 'lucide-react';
import { Avatar, Button, EmptyState, SearchField } from '@/components/ui';
import { CopyButton } from '@/components/ui/controls';
import type { Contact } from '@/lib/contacts';
import type { ShellRoute } from '@/domains/shell';
import { useContacts } from '@/hooks/useContacts';
import { useLocale } from '@/providers/LocaleProvider';
import { RowGroup, ROW_HAIRLINE } from '@/widgets/discover/RowGroup';
import { useFrame, useShell, useShellHeader } from '@/widgets/shell/useShell';
import { ContactFormScreen } from './ContactFormScreen';
import { FOCUS_INSET, shortForm } from '@/components/ui/kit-styles';
import { contactsWording, contactText } from './wording';

function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const letters = words.length > 1 ? `${words[0][0]}${words[1][0]}` : (words[0] ?? '').slice(0, 2);
  return letters.toUpperCase() || '?';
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

export function ContactsList({
  onAdd,
  onEdit,
}: {
  onAdd: () => void;
  onEdit: (contact: Contact) => void;
}) {
  const { t, locale } = useLocale();
  const words = contactsWording[locale];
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
    contacts.length === 1
      ? t.contacts.oneContact
      : t.contacts.contactCount.replace('{count}', String(contacts.length));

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
      <div
        data-view="contacts"
        className="pb-10 desktop:pb-section"
        ref={(node) => node?.querySelector('button')?.setAttribute('data-contacts-add', '')}
      >
        <EmptyState
          icon="contacts"
          title={t.contacts.noContacts}
          subtitle={t.contacts.noContactsHint}
          action={{ label: t.contacts.addContact, onClick: onAdd }}
        />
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
          <RowGroup
            className="mt-4 px-gutter desktop:px-0"
            label={t.contacts.title}
            surface={desktop ? 'card' : 'raised'}
          >
            {filtered.map((contact) => (
              <li
                key={contact.id}
                data-contact-row=""
                className="group/row flex flex-wrap items-center gap-2 px-gutter"
              >
                <div className="shrink-0">
                  <Avatar size={desktop ? 32 : 40} initials={initials(contact.name)} />
                </div>
                <div
                  className={`flex min-w-button-min flex-1 flex-wrap items-center gap-2 ${ROW_HAIRLINE}`}
                >
                  <Button
                    variant="quiet"
                    aria-label={`${t.contacts.editContact}: ${contact.name}`}
                    onClick={() => onEdit(contact)}
                    className={`min-h-row min-w-button-min flex-1 shrink justify-start rounded-none px-0 text-left [&>span]:min-w-0 [&>span]:max-w-full ${FOCUS_INSET}`}
                  >
                    <span className="block min-w-0">
                      <span className="block truncate text-body font-semibold" title={contact.name}>
                        {contact.name}
                      </span>
                      <span className="block text-footnote font-normal text-pax-secondary">
                        <span className="font-mono">{shortForm(contact.address)}</span>
                        {contact.note ? (
                          <span className="block truncate" title={contact.note}>
                            {contact.note}
                          </span>
                        ) : null}
                      </span>
                    </span>
                  </Button>
                  <CopyButton
                    value={contact.address}
                    label={`${t.settings.copyAddress}: ${contact.name}`}
                    copiedLabel={t.common.copied}
                    onCopied={() =>
                      shell.toast({ title: t.settings.addressCopied, variant: 'success' })
                    }
                    className="shrink-0"
                  />
                  <Button
                    variant="text"
                    size="compact"
                    data-contact-send=""
                    aria-label={contactText(words.send, contact.name)}
                    onClick={() => shell.navigate({ screen: 'send', to: contact.address })}
                    className={`shrink-0 ${FOCUS_INSET}`}
                  >
                    {t.send.title}
                  </Button>
                </div>
              </li>
            ))}
          </RowGroup>
          <p
            className="mt-4 px-gutter text-center text-footnote text-pax-tertiary"
            aria-live="polite"
          >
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

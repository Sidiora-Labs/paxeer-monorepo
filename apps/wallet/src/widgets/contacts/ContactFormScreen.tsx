'use client';

import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Trash2 } from 'lucide-react';
import { ActionSheet, Button, EmptyState, Notice, PastePill, TextField } from '@/components/ui';
import { AlertDialog } from '@/components/ui/overlay';
import {
  DuplicateContactError,
  getContactById,
  hasContactChanges,
  type Contact,
} from '@/lib/contacts';
import { shortForm } from '@/components/ui/kit-styles';
import { validateEvmAddress } from '@/lib/txValidation';
import { useWalletState } from '@/providers/WalletProvider';
import { contactsWording, contactText } from './wording';
import { useContacts } from '@/hooks/useContacts';
import { useLocale } from '@/providers/LocaleProvider';
import { KitDiscardSheet } from '@/widgets/shell/kit';
import { ShellPinnedActions } from '@/widgets/shell/ShellPinnedActions';
import { GroupRow, RowGroup } from '@/widgets/discover/RowGroup';
import { useShell, useShellHeader } from '@/widgets/shell/useShell';

export const DELETE_CONTACT_OVERLAY = 'delete-contact';

/**
 * New or edit form of a contact. `onLeave` returns to the list (the page pops its frame).
 */
export function ContactFormScreen({
  mode,
  contactId,
  onLeave,
}: {
  mode: 'new' | 'edit';
  contactId?: string;
  onLeave: () => void;
}) {
  const { accounts } = useWalletState();
  const [contact] = useState<Contact | undefined>(() =>
    mode === 'edit' && contactId ? getContactById(contactId) : undefined
  );

  if (mode === 'edit' && !contact) {
    return <MissingContact onLeave={onLeave} />;
  }
  return <ContactForm mode={mode} contact={contact} accounts={accounts} onLeave={onLeave} />;
}

function MissingContact({ onLeave }: { onLeave: () => void }) {
  const { t } = useLocale();
  const title = t.contacts.editContact;
  useShellHeader({ variant: 'sheet-pushed', title }, [title]);
  return (
    <div data-view="contact-form">
      <EmptyState
        icon="contacts"
        title={t.contacts.notFound}
        subtitle={t.contacts.notFoundHint}
        action={{ label: t.common.back, onClick: onLeave }}
      />
    </div>
  );
}

export function ContactForm({
  mode,
  contact,
  accounts,
  onLeave,
}: {
  mode: 'new' | 'edit';
  contact: Contact | undefined;
  accounts: readonly { address: string }[];
  onLeave: () => void;
}) {
  const shell = useShell();
  const { t, locale } = useLocale();
  const words = contactsWording[locale];
  const { add, update, remove, findByAddress } = useContacts();
  const [formName, setFormName] = useState(contact?.name ?? '');
  const [formAddress, setFormAddress] = useState(contact?.address ?? '');
  const [formNote, setFormNote] = useState(contact?.note ?? '');
  const [formError, setFormError] = useState('');
  const [nameError, setNameError] = useState('');
  const [addressError, setAddressError] = useState('');
  const [duplicate, setDuplicate] = useState<Contact | null>(null);
  const [discard, setDiscard] = useState(false);
  const closeDelete = useRef<(() => void) | null>(null);
  const dirty =
    formName !== (contact?.name ?? '') ||
    formAddress !== (contact?.address ?? '') ||
    formNote !== (contact?.note ?? '');
  const dirtyRef = useRef(dirty);
  const unchanged =
    mode === 'edit' &&
    !!contact &&
    !hasContactChanges(contact, {
      name: formName,
      address: formAddress,
      note: formNote,
    });
  dirtyRef.current = dirty;
  const onLeaveRef = useRef(onLeave);
  onLeaveRef.current = onLeave;
  const desktop = shell.interface === 'desktop';

  useEffect(() => {
    shell.setDirty(dirty);
  }, [dirty, shell]);
  useEffect(() => () => shell.setDirty(false), [shell]);

  // The delete sheet lives in history as the overlay `delete-contact`.
  const overlayOpen = shell.location.overlay === DELETE_CONTACT_OVERLAY;
  useEffect(() => {
    if (!overlayOpen) {
      closeDelete.current = null;
    }
  }, [overlayOpen]);
  const openDelete = () => {
    closeDelete.current = shell.openOverlay(DELETE_CONTACT_OVERLAY);
  };
  const hideDelete = () => {
    const done = closeDelete.current;
    closeDelete.current = null;
    if (done) done();
    else shell.pop();
  };

  const leave = () => {
    shell.setDirty(false);
    onLeave();
  };

  const title = mode === 'new' ? t.contacts.newContact : t.contacts.editContact;
  useShellHeader(
    {
      variant: 'sheet-pushed',
      title,
      onBack: () => {
        if (dirtyRef.current) {
          setDiscard(true);
          return true;
        }
        shell.setDirty(false);
        onLeaveRef.current();
        return true;
      },
    },
    // The back press reads the latest leave call through a ref: the header is set once per title.
    [title]
  );

  const handleSave = () => {
    if (unchanged) return;
    setFormError('');
    setNameError('');
    setAddressError('');
    setDuplicate(null);
    if (!formName.trim()) {
      setNameError(t.contacts.nameRequired);
      return;
    }
    if (!formAddress.trim()) {
      setAddressError(t.contacts.addressRequired);
      return;
    }
    if (!/^0x[a-fA-F0-9]{40}$/.test(formAddress.trim())) {
      setAddressError(t.contacts.invalidAddress);
      return;
    }
    try {
      validateEvmAddress(formAddress);
    } catch {
      setAddressError(words.checksum);
      return;
    }
    try {
      const existing = findByAddress(formAddress);
      if (existing && existing.id !== contact?.id) {
        setDuplicate(existing);
        setAddressError(contactText(words.duplicate, existing.name));
        return;
      }
      if (mode === 'new') {
        const saved = add(formName, formAddress, formNote || undefined);
        shell.toast({ title: contactText(words.added, saved.name), variant: 'success' });
      } else if (contact) {
        const saved = update(contact.id, {
          name: formName,
          address: formAddress,
          note: formNote,
        });
        shell.toast({ title: contactText(words.updated, saved.name), variant: 'success' });
      }
      leave();
    } catch (e: unknown) {
      if (e instanceof DuplicateContactError) {
        setDuplicate(e.contact);
        setAddressError(contactText(words.duplicate, e.contact.name));
      } else {
        setFormError(t.common.error);
      }
    }
  };

  const handleDelete = () => {
    if (!contact) return;
    try {
      remove(contact.id);
      hideDelete();
      shell.toast({ title: contactText(words.deleted, contact.name), variant: 'success' });
      window.setTimeout(leave, 0);
    } catch (e: unknown) {
      hideDelete();
      setFormError(t.common.error);
    }
  };

  const paste = async () => {
    try {
      const text = await navigator.clipboard.readText();
      setFormAddress(text.trim());
    } catch {
      /* clipboard refused: the field stays as it is */
    }
  };

  const ownAccount = accounts.some(
    (account) => account.address.toLowerCase() === formAddress.trim().toLowerCase()
  );

  const missing = !formName.trim()
    ? t.contacts.enterName
    : !formAddress.trim()
      ? t.contacts.enterAddress
      : '';
  const saveLabel = unchanged
    ? words.noChanges
    : missing || (mode === 'new' ? t.contacts.saveContact : t.contacts.updateContact);
  const save = (
    <Button
      size="block"
      onClick={handleSave}
      disabled={!!missing || unchanged}
      data-contact-save=""
    >
      {saveLabel}
    </Button>
  );

  return (
    <div data-view="contact-form" className="pb-32 desktop:pb-0">
      <form
        className="flex flex-col gap-section px-gutter pt-4 desktop:px-0 desktop:pt-0"
        onSubmit={(event) => {
          event.preventDefault();
          handleSave();
        }}
      >
        <TextField
          id="contact-name"
          name="name"
          label={t.contacts.name}
          autoComplete="name"
          error={nameError || undefined}
          value={formName}
          onChange={(e) => {
            setFormName(e.target.value);
            setNameError('');
          }}
          placeholder={t.contacts.namePlaceholder}
          maxLength={50}
        />
        <div className="[&_[data-ui=text-field]>div]:min-h-0 [&_.self-center]:self-start">
          <TextField
            id="contact-address"
            variant="multiline"
            rows={2}
            wrap="soft"
            name="address"
            label={t.contacts.walletAddress}
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            error={addressError || undefined}
            value={formAddress}
            onChange={(e) => {
              setFormAddress(e.target.value);
              setAddressError('');
              setDuplicate(null);
            }}
            placeholder="0x…"
            className="min-h-0 break-all font-mono"
            trailing={<PastePill onPaste={() => void paste()} />}
          />
        </div>
        {duplicate && (
          <Button
            variant="text"
            size="compact"
            data-contact-edit-duplicate=""
            onClick={() => {
              shell.setDirty(false);
              shell.replace({ name: 'settings', page: `contacts/edit/${duplicate.id}` });
            }}
          >
            {contactText(words.edit, duplicate.name)}
          </Button>
        )}
        {ownAccount && <Notice tone="warning">{words.ownAccount}</Notice>}
        <TextField
          id="contact-note"
          name="note"
          label={`${t.contacts.note} (${t.contacts.optional})`}
          autoComplete="off"
          value={formNote}
          onChange={(e) => setFormNote(e.target.value)}
          placeholder={t.contacts.notePlaceholder}
          maxLength={100}
        />
        {formError && (
          <div
            role="alert"
            aria-live="polite"
            className="flex items-start gap-3 rounded-notice bg-pax-danger-container px-gutter py-3 text-pax-danger"
          >
            <AlertTriangle aria-hidden="true" className="mt-0.5 size-glyph shrink-0" />
            <p className="text-subhead">{formError}</p>
          </div>
        )}
        <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
      </form>

      {mode === 'edit' && contact && (
        <RowGroup
          className="mt-section px-gutter desktop:px-0"
          label={t.contacts.deleteContact}
          surface="raised"
        >
          <GroupRow
            data-contact-delete=""
            onClick={openDelete}
            media={<Trash2 aria-hidden="true" className="size-glyph text-pax-danger" />}
            title={t.contacts.deleteContact}
            titleClassName="text-pax-danger"
          />
        </RowGroup>
      )}

      {contact && (
        <div className="mt-section px-gutter desktop:px-0">
          <Button
            variant="secondary"
            size="block"
            data-contact-send=""
            onClick={() => shell.navigate({ screen: 'send', to: contact.address })}
          >
            {contactText(words.send, contact.name)}
          </Button>
        </div>
      )}

      {/* Phone: the main button is pinned. Desktop (the form is a dialog): it ends the form. */}
      {desktop ? (
        <div className="mt-section">{save}</div>
      ) : (
        <ShellPinnedActions>{save}</ShellPinnedActions>
      )}

      {contact &&
        (desktop ? (
          <AlertDialog
            open={overlayOpen}
            onClose={hideDelete}
            title={contactText(words.deleteTitle, contact.name)}
            cancelLabel={t.common.cancel}
            actionLabel={t.contacts.delete}
            tone="destructive"
            onAction={handleDelete}
          >
            {words.deleteMessage.replace('{address}', shortForm(contact.address))}
          </AlertDialog>
        ) : (
          <ActionSheet
            open={overlayOpen}
            onClose={hideDelete}
            title={contactText(words.deleteTitle, contact.name)}
            message={words.deleteMessage.replace('{address}', shortForm(contact.address))}
            actions={[
              {
                label: t.contacts.deleteContact,
                icon: <Trash2 aria-hidden="true" />,
                destructive: true,
                onSelect: handleDelete,
              },
            ]}
            cancelLabel={t.common.cancel}
          />
        ))}

      <KitDiscardSheet
        open={discard}
        onDiscard={() => {
          setDiscard(false);
          leave();
        }}
        onKeep={() => setDiscard(false)}
      />
    </div>
  );
}

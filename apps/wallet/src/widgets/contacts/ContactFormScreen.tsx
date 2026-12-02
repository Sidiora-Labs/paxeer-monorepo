'use client';

import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Trash2 } from 'lucide-react';
import { ActionSheet, Button, EmptyState, PastePill, TextField } from '@/components/ui';
import { AlertDialog } from '@/components/ui/overlay';
import { getContactById, type Contact } from '@/lib/contacts';
import { useContacts } from '@/hooks/useContacts';
import { useLocale } from '@/providers/LocaleProvider';
import { KitDiscardSheet } from '@/widgets/shell/kit';
import { ShellPinnedActions } from '@/widgets/shell/ShellPinnedActions';
import { GroupRow, RowGroup } from '@/widgets/discover/RowGroup';
import { useShell, useShellHeader } from '@/widgets/shell/useShell';

export const DELETE_CONTACT_OVERLAY = 'delete-contact';

function cut(value: string, head: number, tail: number): string {
  return value.length <= head + tail + 1 ? value : `${value.slice(0, head)}…${value.slice(-tail)}`;
}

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
  const { t } = useLocale();
  const [contact] = useState<Contact | undefined>(() =>
    mode === 'edit' && contactId ? getContactById(contactId) : undefined
  );

  if (mode === 'edit' && !contact) {
    return <MissingContact onLeave={onLeave} />;
  }
  return <ContactForm mode={mode} contact={contact} onLeave={onLeave} />;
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

function ContactForm({
  mode,
  contact,
  onLeave,
}: {
  mode: 'new' | 'edit';
  contact: Contact | undefined;
  onLeave: () => void;
}) {
  const shell = useShell();
  const { t } = useLocale();
  const { add, update, remove } = useContacts();
  const [formName, setFormName] = useState(contact?.name ?? '');
  const [formAddress, setFormAddress] = useState(contact?.address ?? '');
  const [formNote, setFormNote] = useState(contact?.note ?? '');
  const [formError, setFormError] = useState('');
  const [discard, setDiscard] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const closeDelete = useRef<(() => void) | null>(null);
  const dirty =
    formName !== (contact?.name ?? '') || formAddress !== (contact?.address ?? '') || formNote !== (contact?.note ?? '');
  const dirtyRef = useRef(dirty);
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
      setDeleteOpen(false);
    }
  }, [overlayOpen]);
  const openDelete = () => {
    closeDelete.current = shell.openOverlay(DELETE_CONTACT_OVERLAY);
    setDeleteOpen(true);
  };
  const hideDelete = () => {
    const done = closeDelete.current;
    closeDelete.current = null;
    setDeleteOpen(false);
    if (done) done();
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
    setFormError('');
    if (!formName.trim()) {
      setFormError(t.contacts.nameRequired);
      return;
    }
    if (!formAddress.trim()) {
      setFormError(t.contacts.addressRequired);
      return;
    }
    if (!/^0x[a-fA-F0-9]{40}$/.test(formAddress.trim())) {
      setFormError(t.contacts.invalidAddress);
      return;
    }
    try {
      if (mode === 'new') {
        add(formName, formAddress, formNote || undefined);
        shell.toast({ title: `${formName} ${t.contacts.contactAdded}`, variant: 'success' });
      } else if (contact) {
        update(contact.id, {
          name: formName,
          address: formAddress,
          note: formNote || undefined,
        });
        shell.toast({ title: `${formName} ${t.contacts.contactUpdated}`, variant: 'success' });
      }
      leave();
    } catch (e: unknown) {
      setFormError((e as Error).message || t.common.error);
    }
  };

  const handleDelete = () => {
    if (!contact) return;
    try {
      remove(contact.id);
      hideDelete();
      shell.toast({ title: `${contact.name} ${t.contacts.contactDeleted}`, variant: 'success' });
      window.setTimeout(leave, 0);
    } catch (e: unknown) {
      hideDelete();
      setFormError((e as Error).message || t.common.error);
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

  const missing = !formName.trim() ? t.contacts.enterName : !formAddress.trim() ? t.contacts.enterAddress : '';
  const saveLabel = missing || (mode === 'new' ? t.contacts.saveContact : t.contacts.updateContact);
  const save = (
    <Button size="block" onClick={handleSave} disabled={!!missing} data-contact-save="">
      {saveLabel}
    </Button>
  );

  return (
    <div data-view="contact-form" className="pb-32 desktop:pb-0">
      <form
        className="space-y-4 px-gutter pt-4 desktop:px-0 desktop:pt-0"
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
          aria-invalid={Boolean(formError) && formError === t.contacts.nameRequired}
          value={formName}
          onChange={(e) => setFormName(e.target.value)}
          placeholder={t.contacts.namePlaceholder}
          maxLength={50}
        />
        <TextField
          id="contact-address"
          name="address"
          label={t.contacts.walletAddress}
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          aria-invalid={Boolean(formError) && formError !== t.contacts.nameRequired}
          value={formAddress}
          onChange={(e) => setFormAddress(e.target.value)}
          placeholder="0x…"
          className="font-mono"
          trailing={<PastePill onPaste={() => void paste()} />}
        />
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
        <RowGroup className="mt-section px-gutter desktop:px-0" label={t.contacts.deleteContact} surface="raised">
          <GroupRow
            data-contact-delete=""
            onClick={openDelete}
            media={<Trash2 aria-hidden="true" className="size-glyph text-pax-danger" />}
            title={t.contacts.deleteContact}
            titleClassName="text-pax-danger"
          />
        </RowGroup>
      )}

      {/* Phone: the main button is pinned. Desktop (the form is a dialog): it ends the form. */}
      {desktop ? <div className="mt-section">{save}</div> : <ShellPinnedActions>{save}</ShellPinnedActions>}

      {contact &&
        (desktop ? (
          <AlertDialog
            open={deleteOpen && overlayOpen}
            onClose={hideDelete}
            title={t.contacts.deleteTitle}
            cancelLabel={t.common.cancel}
            actionLabel={t.contacts.delete}
            tone="destructive"
            onAction={handleDelete}
          >
            {contact.name} · {cut(contact.address, 8, 6)}. {t.contacts.deleteConfirm}
          </AlertDialog>
        ) : (
          <ActionSheet
            open={deleteOpen && overlayOpen}
            onClose={hideDelete}
            title={t.contacts.deleteTitle}
            message={t.contacts.deleteConfirm}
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

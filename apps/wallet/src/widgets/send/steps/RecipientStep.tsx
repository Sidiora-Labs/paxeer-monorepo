'use client';

/** Page `to`: the recipient field (paste, scan, clear) over the own accounts, recent recipients and contacts. */
import { useMemo, useRef } from 'react';
import { ScanLine, X } from 'lucide-react';
import { Avatar, Button, IconButton, ListGroup, ListRow, Notice, PastePill, Spinner, TextField } from '@/components/ui';
import { TYPE } from '@/components/ui/kit-styles';
import { cn } from '@/lib/cn';
import { getAvatarPath } from '@/lib/avatar';
import { loadRecentRecipients } from '@/lib/recentRecipients';
import { validateEvmAddress } from '@/lib/txValidation';
import { useContacts } from '@/hooks/useContacts';
import { useLocale } from '@/providers/LocaleProvider';
import { QrScanner } from '@/components/QrScanner';
import { ShellPinnedActions } from '@/widgets/shell/ShellPinnedActions';
import { useShell, useShellHeader } from '@/widgets/shell/useShell';
import { CHAIN_MISMATCH, SCANNER_OVERLAY, useSendFlow } from '../SendFlowProvider';
import { fill, recipientSections, shortAddress, type RecipientEntry } from '../sendEntry';

export function RecipientStep() {
  const flow = useSendFlow();
  const shell = useShell();
  const { t, p } = useLocale();
  const { contacts } = useContacts();
  const recent = useMemo(() => loadRecentRecipients(), []);
  const closeScanner = useRef<(() => void) | null>(null);
  const leaveScanner = () => {
    const close = closeScanner.current;
    closeScanner.current = null;
    if (close) close();
    else window.history.back();
  };
  useShellHeader(
    { variant: 'sheet-pushed', title: flow?.state.selectedToken ? fill(t.send.titleToken, { symbol: flow.state.selectedToken.symbol }) : t.send.title },
    [flow?.state.selectedToken?.symbol, t.send.title, t.send.titleToken]
  );
  if (!flow) return <Spinner size={32} className="mx-auto mt-10" />;
  const { form, accounts, activeAccount, scanError } = flow.state;
  const value = form.to;
  const sections = recipientSections(
    {
      accounts: accounts.map((account) => ({ address: account.address, name: account.name })),
      activeAddress: activeAccount?.address,
      recent,
      contacts,
    },
    value.startsWith('0x') && value.length >= 42 ? '' : value
  );
  const empty = !sections.accounts.length && !sections.recent.length && !sections.contacts.length;
  const error = flow.recipientError || scanError;

  const choose = (entry: RecipientEntry) => {
    flow.setRecipient(entry.address, entry.name);
    flow.push('to/amount');
  };
  const next = () => {
    try {
      validateEvmAddress(value);
    } catch (problem) {
      flow.setRecipientError(problem instanceof Error ? problem.message : t.send.invalidRecipient);
      return;
    }
    flow.setRecipient(value, flow.recipientLabel);
    flow.push('to/amount');
  };
  const paste = async () => {
    try {
      const text = await navigator.clipboard.readText();
      flow.setRecipient(text.trim());
    } catch {
      shell.toast({ title: t.send.pasteFailed, variant: 'destructive' });
    }
  };
  const row = (entry: RecipientEntry) => (
    <ListRow
      className="bg-pax-raised-card"
      key={`${entry.kind}:${entry.address}`}
      size={72}
      leading={
        entry.kind === 'account' ? (
          <Avatar size={40} name={entry.name} art={<img src={getAvatarPath(entry.address)} alt="" />} />
        ) : (
          <Avatar size={40} name={entry.name} initials={entry.initials} />
        )
      }
      title={entry.name}
      sub={<span className="font-mono">{shortAddress(entry.address)}</span>}
      onClick={() => choose(entry)}
    />
  );

  return (
    <div data-send-step="recipient" className="flex flex-col gap-6 px-4 pb-6 pt-2 desktop:px-0 desktop:pt-0">
      {flow.notice && flow.notice !== CHAIN_MISMATCH && <Notice tone="error">{flow.notice}</Notice>}
      {flow.notice === CHAIN_MISMATCH && <Notice tone="warning">{flow.notice}</Notice>}
      <TextField
        id="send-recipient"
        variant="autosize"
        label={t.send.recipientLabel}
        hideLabel
        placeholder={t.send.recipientPlaceholder}
        value={value}
        rows={1}
        autoCapitalize="none"
        autoComplete="off"
        spellCheck={false}
        enterKeyHint="next"
        onChange={(event) => flow.setRecipient(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            next();
          }
        }}
        error={error || undefined}
        hint={!error && flow.recipientLabel ? fill(t.send.sendingTo, { name: flow.recipientLabel }) : undefined}
        trailing={
          value ? (
            <IconButton label={t.send.clear} glyph={16} onClick={() => flow.setRecipient('')}>
              <X aria-hidden="true" />
            </IconButton>
          ) : (
            <span className="flex items-center">
              <PastePill onPaste={() => void paste()}>{t.send.paste}</PastePill>
              <IconButton label={t.send.scan} onClick={() => {
                  closeScanner.current = shell.openOverlay(SCANNER_OVERLAY);
                }}>
                <ScanLine aria-hidden="true" />
              </IconButton>
            </span>
          )
        }
      />
      {sections.accounts.length > 0 && <ListGroup eyebrow={p.myAccounts}>{sections.accounts.map(row)}</ListGroup>}
      {sections.recent.length > 0 && <ListGroup eyebrow={p.recent}>{sections.recent.map(row)}</ListGroup>}
      {sections.contacts.length > 0 && <ListGroup eyebrow={p.contacts}>{sections.contacts.map(row)}</ListGroup>}
      {empty && (
        <p className={cn('px-1 text-center text-pax-secondary', TYPE.callout)}>
          {value ? t.send.emptyRecipients : t.send.noRecipients}
        </p>
      )}
      <ShellPinnedActions>
        <Button variant="primary" size="block" disabled={!value.trim()} onClick={next}>
          {value.trim() ? t.send.next : t.send.enterAddress}
        </Button>
      </ShellPinnedActions>
      <QrScanner
        open={shell.location.overlay === SCANNER_OVERLAY}
        onClose={leaveScanner}
        onScan={(data) => flow.scan(data)}
        presentation={shell.interface}
      />
    </div>
  );
}

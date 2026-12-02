'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { ethers } from 'ethers';
import { AlertTriangle, AtSign, Clock, Globe } from 'lucide-react';
import { Button, ButtonPair, FactsCard, IconDisc, PastePill, Sheet, Skeleton, TextField } from '@/components/ui';
import { AlertDialog, Dialog } from '@/components/ui/overlay';
import { formatPaxPrice, getRentPrice, PNS_TLD, REGISTRATION_DURATION_1Y, type PriceResult } from '@/lib/pns';
import { useShell } from '@/widgets/shell/useShell';
import { WEBSITE_DIGEST, type NamesController } from './namesController';
import { cut, type useNamesOverlay } from './NamesParts';

type Overlay = ReturnType<typeof useNamesOverlay>;

function Callout({ children }: { children: string }) {
  return <p className="mt-4 text-callout text-pax-secondary">{children}</p>;
}

/**
 * The names flows' modal: a sheet on the phone (icon disc, buttons at the end of the content) and a dialog of 420
 * on the desktop (title bar, buttons in the dialog's footer).
 */
function NamesModal({
  open,
  onClose,
  title,
  icon,
  children,
  footer,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  icon?: ReactNode;
  children: ReactNode;
  footer: ReactNode;
}) {
  const shell = useShell();
  if (shell.interface === 'desktop') {
    return (
      <Dialog open={open} onClose={onClose} title={title} width={420} footer={footer}>
        {children}
      </Dialog>
    );
  }
  return (
    <Sheet open={open} onClose={onClose} title={title} icon={icon}>
      {children}
      <div className="mt-6">{footer}</div>
    </Sheet>
  );
}

/* ------------------------------------------------------------------ register: cost review */

export function ConfirmSheet({ names, overlay }: { names: NamesController; overlay: Overlay }) {
  const shell = useShell();
  const result = names.search.result;
  const label = result?.label ?? '';
  const price = result?.available ? result.price : null;
  const disabled =
    names.search.searching ||
    !price ||
    !names.account ||
    !names.registration.enabled ||
    !!names.registration.intent ||
    names.registration.busy;

  const confirm = () => {
    if (!names.canStart()) return;
    overlay.hide();
    window.setTimeout(() => shell.push({ name: 'pns', page: 'register' }), 0);
    void names.startRegistration();
  };

  return (
    <NamesModal
      open={overlay.open}
      onClose={overlay.hide}
      title={`Register ${label}.${PNS_TLD}`}
      icon={
        <IconDisc size={56}>
          <AtSign aria-hidden="true" className="size-7" />
        </IconDisc>
      }
      footer={
        <ButtonPair>
          <Button variant="secondary" onClick={overlay.hide}>
            Cancel
          </Button>
          <Button disabled={disabled} onClick={confirm} data-names-confirm="">
            Confirm
          </Button>
        </ButtonPair>
      }
    >
      <FactsCard
        className="mt-2"
        rows={[
          { label: 'Name', value: `${label}.${PNS_TLD}` },
          { label: 'Duration', value: names.duration.label },
          { label: 'Registration cost', value: price ? `${formatPaxPrice(price.total)} PAX` : '—', emphasis: true },
          { label: 'Network fee', value: 'Paid in PAX at each step' },
        ]}
      />
      <Callout>You sign two transactions: a commitment now and the registration about 60 seconds later.</Callout>
    </NamesModal>
  );
}

/* ------------------------------------------------------------------ renew for one year: cost review */

const YEAR_MS = 365 * 86_400_000;

export function RenewSheet({
  names,
  overlay,
  label,
  expiry,
}: {
  names: NamesController;
  overlay: Overlay;
  label: string;
  expiry: string | undefined;
}) {
  const shell = useShell();
  const [price, setPrice] = useState<PriceResult | null>(null);
  const [priceState, setPriceState] = useState<'loading' | 'ready' | 'failed'>('loading');

  useEffect(() => {
    if (!overlay.open || !label) return;
    let current = true;
    setPrice(null);
    setPriceState('loading');
    getRentPrice(label, REGISTRATION_DURATION_1Y)
      .then((next) => {
        if (!current) return;
        setPrice(next);
        setPriceState('ready');
      })
      .catch(() => {
        if (current) setPriceState('failed');
      });
    return () => {
      current = false;
    };
  }, [overlay.open, label]);

  const expiryTime = expiry ? new Date(expiry).getTime() : NaN;
  const newExpiry = Number.isFinite(expiryTime)
    ? new Date(Math.max(expiryTime, Date.now()) + YEAR_MS).toLocaleDateString()
    : '—';
  const busy = names.actionLoading === 'renew';

  const renew = async () => {
    const done = await names.handleRenew(label);
    overlay.hide();
    if (done) shell.toast({ title: 'Renewed for 1 year', variant: 'success' });
  };

  return (
    <NamesModal
      open={overlay.open}
      onClose={() => {
        if (!busy) overlay.hide();
      }}
      title={`Renew ${label}.${PNS_TLD}`}
      icon={
        <IconDisc size={56}>
          <Clock aria-hidden="true" className="size-7" />
        </IconDisc>
      }
      footer={
        <ButtonPair>
          <Button variant="secondary" disabled={busy} onClick={overlay.hide}>
            Cancel
          </Button>
          <Button loading={busy} disabled={!!names.actionLoading && !busy} onClick={() => void renew()}>
            Renew
          </Button>
        </ButtonPair>
      }
    >
      <FactsCard
        className="mt-2"
        rows={[
          { label: 'Adds', value: '1 year' },
          { label: 'New expiry', value: newExpiry },
          {
            label: 'Cost',
            emphasis: true,
            tone: priceState === 'failed' ? 'danger' : undefined,
            value:
              priceState === 'loading' ? (
                <Skeleton className="inline-block h-4 w-20 rounded-full" tone="card" />
              ) : priceState === 'failed' || !price ? (
                'Could not get the price'
              ) : (
                `${formatPaxPrice(price.total)} PAX`
              ),
          },
        ]}
      />
    </NamesModal>
  );
}

/* ------------------------------------------------------------------ website record */

export function WebsiteSheet({ names, overlay }: { names: NamesController; overlay: Overlay }) {
  const shell = useShell();
  const [digest, setDigest] = useState('');
  const valid = WEBSITE_DIGEST.test(digest);
  const busy = names.actionLoading === 'website';

  useEffect(() => {
    if (!overlay.open) setDigest('');
  }, [overlay.open]);

  const submit = async () => {
    if (!valid) return;
    const done = await names.handleSetWebsite(digest);
    overlay.hide();
    if (done) shell.toast({ title: 'Website set', variant: 'success' });
  };

  return (
    <NamesModal
      open={overlay.open}
      onClose={() => {
        if (!busy) overlay.hide();
      }}
      title="Set website"
      icon={
        <IconDisc size={56}>
          <Globe aria-hidden="true" className="size-7" />
        </IconDisc>
      }
      footer={
        <ButtonPair>
          <Button variant="secondary" disabled={busy} onClick={overlay.hide}>
            Cancel
          </Button>
          <Button
            type="submit"
            form="pns-website-form"
            loading={busy}
            disabled={!valid || (!!names.actionLoading && !busy)}
          >
            Set website
          </Button>
        </ButtonPair>
      }
    >
      <form
        id="pns-website-form"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <TextField
          id="pns-website-digest"
          label="Manifest digest"
          placeholder="0x…"
          value={digest}
          onChange={(event) => setDigest(event.target.value.trim())}
          autoCapitalize="off"
          autoCorrect="off"
          autoComplete="off"
          spellCheck={false}
          aria-invalid={!!digest && !valid}
          error={digest && !valid ? 'Enter 0x followed by exactly 64 hexadecimal characters.' : undefined}
          hint={digest && !valid ? undefined : 'Enter 0x followed by exactly 64 hexadecimal characters.'}
        />
      </form>
    </NamesModal>
  );
}

/* ------------------------------------------------------------------ transfer: recipient, then the final warning */

export function TransferSheet({
  names,
  overlay,
  label,
  onTransferred,
}: {
  names: NamesController;
  overlay: Overlay;
  label: string;
  onTransferred: () => void;
}) {
  const shell = useShell();
  const [step, setStep] = useState<'recipient' | 'confirm'>('recipient');
  const [to, setTo] = useState('');
  const [touched, setTouched] = useState(false);
  const valid = ethers.isAddress(to);
  const busy = names.actionLoading === 'transfer';

  useEffect(() => {
    if (overlay.open) return;
    setStep('recipient');
    setTo('');
    setTouched(false);
  }, [overlay.open]);

  const paste = async () => {
    try {
      const text = await navigator.clipboard.readText();
      setTo(text.trim());
      setTouched(true);
    } catch {
      /* clipboard refused: the field stays as it is */
    }
  };

  const transfer = async () => {
    const done = await names.handleTransfer(to);
    overlay.hide();
    if (done) {
      shell.toast({ title: 'Name transferred', variant: 'success' });
      window.setTimeout(onTransferred, 0);
    }
  };

  if (step === 'confirm' && shell.interface === 'desktop') {
    return (
      <AlertDialog
        open={overlay.open}
        onClose={overlay.hide}
        title={`Transfer ${label}.${PNS_TLD}?`}
        cancelLabel="Cancel"
        actionLabel="Transfer"
        tone="destructive"
        busy={busy}
        onAction={() => {
          if (valid) void transfer();
        }}
      >
        {cut(to, 8, 6)} becomes the owner. You cannot undo this.
      </AlertDialog>
    );
  }

  if (step === 'confirm') {
    return (
      <Sheet
        open={overlay.open}
        onClose={() => {
          if (!busy) overlay.hide();
        }}
        title={`Transfer ${label}.${PNS_TLD}?`}
        icon={
          <IconDisc size={56} role="danger">
            <AlertTriangle aria-hidden="true" className="size-7" />
          </IconDisc>
        }
      >
        <p className="text-center text-callout text-pax-secondary">
          {cut(to, 8, 6)} becomes the owner. You cannot undo this.
        </p>
        <ButtonPair destructive className="mt-6">
          <Button variant="secondary" disabled={busy} onClick={overlay.hide}>
            Cancel
          </Button>
          <Button variant="danger" loading={busy} disabled={!valid} onClick={() => void transfer()}>
            Transfer
          </Button>
        </ButtonPair>
      </Sheet>
    );
  }

  return (
    <NamesModal
      open={overlay.open}
      onClose={overlay.hide}
      title={`Transfer ${label}.${PNS_TLD}`}
      footer={
        <ButtonPair>
          <Button variant="secondary" onClick={overlay.hide}>
            Cancel
          </Button>
          <Button disabled={!valid || !!names.actionLoading} onClick={() => setStep('confirm')}>
            Continue
          </Button>
        </ButtonPair>
      }
    >
      <TextField
        id="pns-transfer-recipient"
        label="Recipient address"
        placeholder="Recipient address (0x...)"
        value={to}
        onChange={(event) => setTo(event.target.value.trim())}
        onBlur={() => setTouched(true)}
        autoCapitalize="off"
        autoCorrect="off"
        autoComplete="off"
        spellCheck={false}
        aria-invalid={touched && !!to && !valid}
        error={touched && to && !valid ? 'Invalid address' : undefined}
        trailing={<PastePill onPaste={() => void paste()} />}
      />
    </NamesModal>
  );
}

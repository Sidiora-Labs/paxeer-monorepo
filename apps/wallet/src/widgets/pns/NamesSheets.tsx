'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ethers } from 'ethers';
import { AlertTriangle, AtSign, Clock, Globe } from 'lucide-react';
import {
  Button,
  ButtonPair,
  FactsCard,
  IconDisc,
  PastePill,
  Sheet,
  Skeleton,
  TextField,
} from '@/components/ui';
import { AlertDialog, Dialog } from '@/components/ui/overlay';
import {
  formatPaxPrice,
  getRentPrice,
  PNS_TLD,
  REGISTRATION_DURATION_1Y,
  type PriceResult,
} from '@/lib/pns';
import { KitDiscardSheet } from '@/widgets/shell/kit';
import { useFrameInfo, useShell } from '@/widgets/shell/useShell';
import { WEBSITE_DIGEST, type NamesController } from './namesController';
import { NAMES_WORDING as W } from './wording';
import { cut, ErrorBox, type useNamesOverlay } from './NamesParts';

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
  const frame = useFrameInfo();
  const shown = open && (frame?.isTop ?? true);
  const { hold } = shell;
  useEffect(() => {
    if (shown) return hold('names-form');
  }, [shown, hold]);
  if (shell.interface === 'desktop') {
    return (
      <Dialog open={shown} onClose={onClose} title={title} width={420} footer={footer}>
        {children}
      </Dialog>
    );
  }
  return (
    <Sheet open={shown} onClose={onClose} title={title} icon={icon}>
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
    (!!names.registration.intent && !names.registration.reviewing) ||
    names.registration.busy;

  const confirm = () => {
    if (!names.canStart()) return;
    overlay.hide();
    const route = shell.location.stack.at(-1);
    if (route?.name !== 'pns' || !('page' in route) || route.page !== 'register')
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
          {
            label: 'Registration cost',
            value: price ? `${formatPaxPrice(price.total)} PAX` : '—',
            emphasis: true,
          },
          { label: 'Network fee', value: 'Paid in PAX at each step' },
        ]}
      />
      <Callout>
        You sign two transactions: a commitment now and the registration about 60 seconds later.
      </Callout>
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
  const [priceRevision, setPriceRevision] = useState(0);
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
  }, [overlay.open, label, priceRevision]);

  const expiryTime = expiry ? new Date(expiry).getTime() : NaN;
  const newExpiry = Number.isFinite(expiryTime)
    ? new Date(Math.max(expiryTime, Date.now()) + YEAR_MS).toLocaleDateString()
    : '—';
  const busy = names.actionLoading === 'renew';

  useEffect(() => {
    if (overlay.open) names.setActionError('');
  }, [overlay.open, names.setActionError]);

  const renew = async () => {
    if (priceState !== 'ready' || !price || names.actionLoading) return;
    const done = await names.handleRenew(label);
    if (done) {
      overlay.hide();
      shell.toast({ title: 'Renewed for 1 year', variant: 'success' });
    }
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
        <>
          {names.actionError && <ErrorBox className="mb-4">{names.actionError}</ErrorBox>}
          <ButtonPair>
            <Button variant="secondary" disabled={busy} onClick={overlay.hide}>
              Cancel
            </Button>
            <Button
              loading={busy}
              disabled={priceState !== 'ready' || !price || !!names.actionLoading}
              onClick={() => void renew()}
            >
              {priceState === 'loading'
                ? W.gettingPrice
                : priceState === 'failed'
                  ? W.priceUnavailable
                  : names.actionError
                    ? W.tryAgain
                    : 'Renew'}
            </Button>
          </ButtonPair>
        </>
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
                <span className="inline-flex flex-wrap items-center justify-end gap-2">
                  {W.priceUnavailable}
                  <Button
                    variant="text"
                    size="compact"
                    onClick={() => setPriceRevision((value) => value + 1)}
                  >
                    {W.tryAgain}
                  </Button>
                </span>
              ) : (
                `${formatPaxPrice(price.total)} PAX`
              ),
          },
        ]}
      />
    </NamesModal>
  );
}

function useFormDismiss(overlay: Overlay, dirty: boolean, busy: boolean, reset: () => void) {
  const [discard, setDiscard] = useState(false);
  const wasOpen = useRef(false);
  const accepted = useRef(false);
  const latest = useRef({ overlay, dirty, busy, reset });
  latest.current = { overlay, dirty, busy, reset };
  const { hold } = useShell();
  useEffect(() => {
    if (overlay.open || discard) return hold('names-input');
  }, [overlay.open, discard, hold]);
  useEffect(() => {
    if (overlay.open) {
      wasOpen.current = true;
      return;
    }
    if (!wasOpen.current) return;
    wasOpen.current = false;
    const current = latest.current;
    if (accepted.current || (!current.dirty && !current.busy)) {
      accepted.current = false;
      current.reset();
    } else {
      current.overlay.show();
      if (!current.busy) setDiscard(true);
    }
  }, [overlay.open]);
  const close = () => {
    accepted.current = true;
    setDiscard(false);
    overlay.hide();
  };
  const requestClose = () => {
    if (busy) return;
    if (dirty) setDiscard(true);
    else close();
  };
  return { discard, close, requestClose, keep: () => setDiscard(false) };
}

function DiscardPrompt({ dismiss }: { dismiss: ReturnType<typeof useFormDismiss> }) {
  const shell = useShell();
  if (shell.interface === 'desktop')
    return (
      <AlertDialog
        open={dismiss.discard}
        title="Discard changes?"
        cancelLabel="Keep editing"
        actionLabel="Discard"
        tone="destructive"
        onClose={dismiss.keep}
        onAction={dismiss.close}
      >
        {null}
      </AlertDialog>
    );
  return <KitDiscardSheet open={dismiss.discard} onKeep={dismiss.keep} onDiscard={dismiss.close} />;
}

/* ------------------------------------------------------------------ website record */

export function WebsiteSheet({ names, overlay }: { names: NamesController; overlay: Overlay }) {
  const shell = useShell();
  const [digest, setDigest] = useState('');
  const valid = WEBSITE_DIGEST.test(digest);
  const busy = names.actionLoading === 'website';

  const dismiss = useFormDismiss(overlay, !!digest, busy, () => setDigest(''));
  useEffect(() => {
    if (overlay.open) names.setActionError('');
  }, [overlay.open, names.setActionError]);

  const submit = async () => {
    if (!valid || names.actionLoading) return;
    const done = await names.handleSetWebsite(digest);
    if (done) {
      dismiss.close();
      shell.toast({ title: 'Website set', variant: 'success' });
    }
  };

  return (
    <>
      <NamesModal
        open={overlay.open && !dismiss.discard}
        onClose={dismiss.requestClose}
        title="Set website"
        icon={
          <IconDisc size={56}>
            <Globe aria-hidden="true" className="size-7" />
          </IconDisc>
        }
        footer={
          <>
            {names.actionError && <ErrorBox className="mb-4">{names.actionError}</ErrorBox>}
            <ButtonPair>
              <Button variant="secondary" disabled={busy} onClick={dismiss.requestClose}>
                Cancel
              </Button>
              <Button
                type="submit"
                form="pns-website-form"
                loading={busy}
                disabled={!valid || (!!names.actionLoading && !busy)}
              >
                {names.actionError ? W.tryAgain : 'Set website'}
              </Button>
            </ButtonPair>
          </>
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
            error={
              digest && !valid
                ? 'Enter 0x followed by exactly 64 hexadecimal characters.'
                : undefined
            }
            hint={
              digest && !valid
                ? undefined
                : 'Enter 0x followed by exactly 64 hexadecimal characters.'
            }
          />
        </form>
      </NamesModal>
      <DiscardPrompt dismiss={dismiss} />
    </>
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
  const ownAddress =
    !!to && to.toLowerCase() === (names.detailDomain?.owner?.hash ?? names.account)?.toLowerCase();
  const valid = ethers.isAddress(to) && !ownAddress;
  const busy = names.actionLoading === 'transfer';

  const dismiss = useFormDismiss(overlay, !!to, busy, () => {
    setStep('recipient');
    setTo('');
    setTouched(false);
  });
  useEffect(() => {
    if (overlay.open) names.setActionError('');
  }, [overlay.open, names.setActionError]);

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
    if (!valid || names.actionLoading) return;
    const done = await names.handleTransfer(to);
    if (done) {
      dismiss.close();
      shell.toast({ title: 'Name transferred', variant: 'success' });
      window.setTimeout(onTransferred, 0);
    }
  };

  if (step === 'confirm' && shell.interface === 'desktop') {
    return (
      <>
        <AlertDialog
          open={overlay.open && !dismiss.discard}
          onClose={dismiss.requestClose}
          title={`Transfer ${label}.${PNS_TLD}?`}
          cancelLabel="Cancel"
          actionLabel={names.actionError ? W.tryAgain : 'Transfer'}
          tone="destructive"
          busy={busy}
          actionDisabled={!valid}
          onAction={() => {
            if (valid) void transfer();
          }}
        >
          <p>{cut(to, 8, 6)} becomes the owner. You cannot undo this.</p>
          {names.actionError && <ErrorBox className="mt-4">{names.actionError}</ErrorBox>}
        </AlertDialog>
        <DiscardPrompt dismiss={dismiss} />
      </>
    );
  }

  if (step === 'confirm') {
    return (
      <>
        <Sheet
          open={overlay.open && !dismiss.discard}
          onClose={dismiss.requestClose}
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
          {names.actionError && <ErrorBox className="mt-4">{names.actionError}</ErrorBox>}
          <ButtonPair destructive className="mt-6">
            <Button variant="secondary" disabled={busy} onClick={dismiss.requestClose}>
              Cancel
            </Button>
            <Button
              variant="danger"
              loading={busy}
              disabled={!valid}
              onClick={() => void transfer()}
            >
              {names.actionError ? W.tryAgain : 'Transfer'}
            </Button>
          </ButtonPair>
        </Sheet>
        <DiscardPrompt dismiss={dismiss} />
      </>
    );
  }

  return (
    <>
      <NamesModal
        open={overlay.open && !dismiss.discard}
        onClose={dismiss.requestClose}
        title={`Transfer ${label}.${PNS_TLD}`}
        footer={
          <ButtonPair>
            <Button variant="secondary" onClick={dismiss.requestClose}>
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
          aria-invalid={ownAddress || (touched && !!to && !valid)}
          error={
            ownAddress ? W.ownAddress : touched && to && !valid ? 'Invalid address' : undefined
          }
          trailing={<PastePill onPaste={() => void paste()} />}
        />
      </NamesModal>
      <DiscardPrompt dismiss={dismiss} />
    </>
  );
}

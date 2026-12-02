'use client';

/**
 * Receive sheet. With one network the root page is the address page; with more, the root lists the networks
 * and each opens its address page (`qr/:chain`). The QR code holds the plain address.
 */
import { useEffect, useState } from 'react';
import { Check } from 'lucide-react';
import type { ShellRoute } from '@/domains/shell';
import {
  Avatar,
  Button,
  ButtonPair,
  ListGroup,
  ListRow,
  Notice,
  QrCard,
  Skeleton,
  TokenLogo,
} from '@/components/ui';
import { TYPE } from '@/components/ui/kit-styles';
import { cn } from '@/lib/cn';
import { getAvatarPath } from '@/lib/avatar';
import type { Network } from '@/lib/networks';
import { useLocale } from '@/providers/LocaleProvider';
import { COPY_FEEDBACK_MS } from '@/theme/motion';
import { useWallet, useWalletState, type WalletState } from '@/providers/WalletProvider';
import type { WalletContextValue } from '@/wallet/WalletProvider';
import { ShellPinnedActions } from '@/widgets/shell/ShellPinnedActions';
import { useShell, useShellHeader } from '@/widgets/shell/useShell';
import { copyAddress, custodyLabel, shareAddress, useReceiveNetworks } from './receiveNetworks';
import { RECEIVE_WORDS } from './wording';

function fill(template: string, values: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) => values[key] ?? match);
}

/** 6…4 short form of an address (K-30). */
export function shortForm(address: string): string {
  return address.length > 12 ? `${address.slice(0, 6)}…${address.slice(-4)}` : address;
}

/** The address page body: QR card, account, network, address, copy and share. */
export function ReceiveAddress({ network }: { network: Network }) {
  const { activeAccount } = useWalletState();
  const { mode, status } = useWallet();
  return (
    <ReceiveAddressView
      network={network}
      activeAccount={activeAccount}
      mode={mode}
      status={status}
    />
  );
}

/** Renders the receive address only when the wallet and account are ready. */
export function ReceiveAddressView({
  network,
  activeAccount,
  mode,
  status,
}: {
  network: Network;
  activeAccount: WalletState['activeAccount'];
  mode: WalletContextValue['mode'];
  status: WalletContextValue['status'];
}) {
  const shell = useShell();
  const { t } = useLocale();
  const address = activeAccount?.address ?? '';
  const accessRequired = status === 'locked' || status === 'signed-out';
  const loading = !accessRequired && (status !== 'ready' || !address);
  const kind = custodyLabel(mode, t.receive);

  const desktop = shell.interface === 'desktop';
  const [copied, setCopied] = useState(false);
  useEffect(() => setCopied(false), [address, status]);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), COPY_FEEDBACK_MS);
    return () => window.clearTimeout(timer);
  }, [copied]);

  /* Copy confirms in place (a check and "Copied" for 1.2 s); only a refusal is told by a notice. */
  const copy = async () => {
    if (status !== 'ready' || !address) return;
    if (await copyAddress(address)) setCopied(true);
    else shell.toast({ title: t.receive.copyFailed, variant: 'destructive' });
  };
  const share = async () => {
    if (status !== 'ready' || !address || typeof navigator.share !== 'function') return;
    const outcome = await shareAddress(address, t.receive.shareTitle);
    if (outcome === 'copied') setCopied(true);
    if (outcome === 'failed') shell.toast({ title: t.receive.copyFailed, variant: 'destructive' });
  };
  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  if (accessRequired) {
    const locked = status === 'locked';
    return (
      <div
        data-receive-page={status}
        className="flex flex-col gap-6 px-4 pb-6 pt-2 desktop:px-0 desktop:pt-0"
      >
        <Notice tone="warning" title={locked ? RECEIVE_WORDS.locked : RECEIVE_WORDS.signedOut} />
        <ShellPinnedActions>
          <Button size="block" onClick={() => window.location.assign('/wallet/')}>
            {locked ? RECEIVE_WORDS.unlock : RECEIVE_WORDS.signIn}
          </Button>
        </ShellPinnedActions>
      </div>
    );
  }

  return (
    <div
      data-receive-page={loading ? 'loading' : 'address'}
      aria-busy={loading}
      className="flex flex-col items-center gap-5 px-4 pb-6 pt-2 desktop:px-0 desktop:pt-0"
    >
      {loading ? (
        <div
          role="status"
          aria-label={RECEIVE_WORDS.loading}
          className="flex w-full flex-col items-center gap-5 motion-safe:animate-pulse"
        >
          <Skeleton className={cn('rounded-16', desktop ? 'size-qr-lg' : 'size-qr')} />
          <div className="flex items-center gap-3" aria-hidden="true">
            <Skeleton className="size-8" />
            <div className="flex flex-col gap-2">
              <Skeleton className="h-5 w-32" />
              <Skeleton className="h-4 w-24" />
            </div>
          </div>
          <div className="flex flex-col items-center gap-1" aria-hidden="true">
            <Skeleton className="h-4 w-40" />
            <Skeleton className="h-5 w-48" />
            <Skeleton className="h-5 w-48" />
          </div>
        </div>
      ) : (
        <>
          <QrCard
            value={address}
            label={fill(t.receive.qrLabel, { address })}
            size={desktop ? 240 : 200}
            centreMark={<TokenLogo symbol="PAX" token={{ native: true }} size={28} />}
          />
          <div className="flex items-center gap-3">
            <Avatar
              size={32}
              name={activeAccount?.name}
              art={address ? <img src={getAvatarPath(address)} alt="" /> : undefined}
            />
            <div className="flex flex-col">
              <span className={cn('text-pax-primary', TYPE.bodyStrong)}>
                {activeAccount?.name ?? ''}
              </span>
              {kind && <span className={cn('text-pax-secondary', TYPE.rowSub)}>{kind}</span>}
            </div>
          </div>
          <div data-receive-address className="flex w-full flex-col items-center gap-1 text-center">
            <span
              className={cn('text-pax-secondary', TYPE.footnote)}
            >{`${t.receive.yourAddress} · ${network.name}`}</span>
            {address ? (
              <span className={cn('font-mono text-pax-primary', TYPE.subhead)} title={address}>
                <span className="block">{address.slice(0, 21)}</span>
                <span className="block">{address.slice(21)}</span>
              </span>
            ) : (
              <span className={cn('text-pax-tertiary', TYPE.subhead)}>—</span>
            )}
          </div>
        </>
      )}
      <ShellPinnedActions>
        {loading ? (
          <Button size="block" disabled>
            {RECEIVE_WORDS.loading}
          </Button>
        ) : (
          <ButtonPair>
            {canShare && (
              <Button
                variant="secondary"
                size="block"
                disabled={!address}
                onClick={() => void share()}
              >
                {t.receive.share}
              </Button>
            )}
            <Button
              variant="primary"
              size="block"
              aria-label={copied ? t.receive.copied : t.send.copyAddress}
              disabled={!address}
              onClick={() => void copy()}
            >
              <span className="inline-flex items-center gap-2">
                <Check aria-hidden="true" className={cn('size-icon-sm', !copied && 'hidden')} />
                {copied ? t.receive.copied : t.send.copyAddress}
              </span>
            </Button>
          </ButtonPair>
        )}
      </ShellPinnedActions>
      {/* One status element, always present and after the controls; only its text changes. */}
      <p data-receive-status aria-live="polite" className="sr-only">
        {copied ? t.receive.copied : ''}
      </p>
    </div>
  );
}

export function ReceiveWidget() {
  const shell = useShell();
  const { t } = useLocale();
  const networks = useReceiveNetworks();
  const { status } = useWallet();
  const { activeAccount } = useWalletState();
  useShellHeader({ variant: 'sheet-root', title: t.receive.title }, [t.receive.title]);
  if (status !== 'ready' || !activeAccount?.address || networks.length === 1)
    return <ReceiveAddress network={networks[0]} />;
  return (
    <div
      data-receive-page="networks"
      className="flex flex-col gap-4 px-4 pb-6 pt-2 desktop:px-0 desktop:pt-0"
    >
      <ListGroup eyebrow={t.receive.chooseNetwork}>
        {networks.map((network) => (
          <ListRow
            className="bg-pax-raised-card"
            key={network.chainId}
            kind="nav"
            size={72}
            leading={<TokenLogo symbol="PAX" token={{ native: true }} size={40} />}
            title={network.name}
            sub={fill(t.receive.chainId, { id: String(network.chainId) })}
            onClick={() => shell.pushSheetPage(`qr/${network.chainId}`)}
          />
        ))}
      </ListGroup>
    </div>
  );
}

/** Page `qr/:chain`. */
export function ReceiveNetworkPage({ route }: { route: ShellRoute }) {
  const { t } = useLocale();
  const networks = useReceiveNetworks();
  const page = 'page' in route ? (route.page ?? '') : '';
  const chain = Number(page.split('/')[1]);
  const network = networks.find((entry) => entry.chainId === chain) ?? networks[0];
  useShellHeader({ variant: 'sheet-pushed', title: t.receive.title }, [t.receive.title]);
  return <ReceiveAddress network={network} />;
}

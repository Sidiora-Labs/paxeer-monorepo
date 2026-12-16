'use client';

/**
 * Receive sheet. With one network the root page is the address page; with more, the root lists the networks
 * and each opens its address page (`qr/:chain`). The QR code holds the plain address.
 */
import { useEffect, useRef, useState } from 'react';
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
import {
  copyAddress,
  custodyLabel,
  receiveNetworkLogo,
  resolveReceiveNetwork,
  shareAddress,
  useReceiveNetworks,
} from './receiveNetworks';
import { RECEIVE_WORDS } from './wording';

function fill(template: string, values: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) => values[key] ?? match);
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
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    setCopied(false);
    return () => {
      if (copyTimer.current !== null) clearTimeout(copyTimer.current);
    };
  }, [address, status]);

  const confirmCopy = () => {
    if (copyTimer.current !== null) clearTimeout(copyTimer.current);
    setCopied(true);
    copyTimer.current = setTimeout(() => setCopied(false), COPY_FEEDBACK_MS);
    shell.toast({ title: t.settings.addressCopied, variant: 'success' });
  };
  const copy = async () => {
    if (status !== 'ready' || !address) return;
    if (await copyAddress(address)) confirmCopy();
    else shell.toast({ title: t.receive.copyFailed, variant: 'destructive' });
  };
  const share = async () => {
    if (status !== 'ready' || !address || typeof navigator.share !== 'function') return;
    const outcome = await shareAddress(address, t.receive.shareTitle);
    if (outcome === 'copied') confirmCopy();
    if (outcome === 'failed') shell.toast({ title: t.receive.copyFailed, variant: 'destructive' });
  };
  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  if (accessRequired) {
    const locked = status === 'locked';
    return (
      <div
        data-receive-page={status}
        className="flex flex-col gap-section px-4 pb-6 pt-2 desktop:px-0 desktop:pt-0"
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
      className="flex flex-col items-center gap-section px-4 pb-6 pt-2 desktop:px-0 desktop:pt-0"
    >
      {loading ? (
        <div
          role="status"
          aria-label={RECEIVE_WORDS.loading}
          className="flex w-full flex-col items-center gap-section motion-safe:animate-pulse"
        >
          <Skeleton
            className={cn(
              desktop ? 'size-qr-lg' : 'size-qr',
              'aspect-square h-auto max-w-full shrink-0 rounded-16'
            )}
          />
          <div className="flex items-center gap-3" aria-hidden="true">
            <Skeleton className="size-8" />
            <div className="flex flex-col gap-2">
              <Skeleton className="h-5 w-32" />
              <Skeleton className="h-4 w-24" />
            </div>
          </div>
          <div className="flex flex-col items-center gap-1" aria-hidden="true">
            <Skeleton className="h-4 w-40" />
            <Skeleton className="h-5 w-32" />
          </div>
        </div>
      ) : (
        <>
          <QrCard
            value={address}
            label={fill(t.receive.qrLabel, { address })}
            size={desktop ? 240 : 200}
            className="aspect-square h-auto max-w-full shrink-0"
            centreMark={<TokenLogo {...receiveNetworkLogo(network)} size={28} />}
          />
          <div className="flex max-w-full items-center gap-3">
            <Avatar
              size={32}
              name={activeAccount?.name}
              art={address ? <img src={getAvatarPath(address)} alt="" /> : undefined}
            />
            <div className="flex min-w-0 flex-col break-words">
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
              <span
                className={cn(
                  'max-w-full select-text break-all font-mono text-pax-primary',
                  TYPE.subhead
                )}
                title={address}
              >
                {address}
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
          <ButtonPair className="[&>button]:h-auto [&>button]:min-h-button [&>button]:px-4 [&>button]:py-3 [&>button>span]:min-w-0 [&>button>span]:max-w-full">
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
              aria-label={RECEIVE_WORDS.copyAddress}
              disabled={!address}
              onClick={() => void copy()}
            >
              <ReceiveCopyLabel copied={copied} copiedLabel={t.receive.copied} />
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
  const { t } = useLocale();
  const networks = useReceiveNetworks();
  const { status } = useWallet();
  const { activeAccount } = useWalletState();
  useShellHeader({ variant: 'sheet-root', title: t.receive.title }, [t.receive.title]);
  if (status !== 'ready' || !activeAccount?.address || networks.length === 1)
    return <ReceiveAddress network={networks[0]} />;
  return <ReceiveNetworkList networks={networks} />;
}

export function ReceiveCopyLabel({
  copied,
  copiedLabel,
}: {
  copied: boolean;
  copiedLabel: string;
}) {
  return (
    <span className="inline-flex min-w-0 items-center gap-2" aria-hidden="true">
      <Check className={cn('size-icon-sm shrink-0', !copied && 'invisible')} />
      <span className="grid min-w-0">
        <span className={cn('col-start-1 row-start-1', copied && 'invisible')}>
          {RECEIVE_WORDS.copyAddress}
        </span>
        <span className={cn('col-start-1 row-start-1', !copied && 'invisible')}>{copiedLabel}</span>
      </span>
    </span>
  );
}

export function ReceiveNetworkList({
  networks,
  unavailable = false,
}: {
  networks: readonly Network[];
  unavailable?: boolean;
}) {
  const shell = useShell();
  const { t } = useLocale();
  return (
    <div
      data-receive-page="networks"
      className="flex flex-col gap-section px-4 pb-6 pt-2 desktop:px-0 desktop:pt-0"
    >
      {unavailable && <Notice tone="info" title={RECEIVE_WORDS.networkUnavailable} />}
      <ListGroup eyebrow={t.receive.chooseNetwork}>
        {networks.map((network) => (
          <ListRow
            className="bg-pax-raised-card"
            key={network.chainId}
            kind="nav"
            size={72}
            leading={<TokenLogo {...receiveNetworkLogo(network)} size={40} />}
            title={network.name}
            sub={fill(t.receive.chainId, { id: String(network.chainId) })}
            onClick={() => shell.pushSheetPage(`qr/${network.chainId}`)}
          />
        ))}
      </ListGroup>
    </div>
  );
}

export function ReceiveNetworkView({
  page,
  networks,
  activeAccount,
  mode,
  status,
}: {
  page: string;
  networks: readonly Network[];
  activeAccount: WalletState['activeAccount'];
  mode: WalletContextValue['mode'];
  status: WalletContextValue['status'];
}) {
  const { t } = useLocale();
  const network = resolveReceiveNetwork(page, networks);
  const title = network
    ? fill(RECEIVE_WORDS.receiveOn, { network: network.name })
    : t.receive.title;
  useShellHeader({ variant: 'sheet-pushed', title }, [title]);
  if (!network) return <ReceiveNetworkList networks={networks} unavailable />;
  return (
    <ReceiveAddressView
      network={network}
      activeAccount={activeAccount}
      mode={mode}
      status={status}
    />
  );
}

/** Page `qr/:chain`. */
export function ReceiveNetworkPage({ route }: { route: ShellRoute }) {
  const networks = useReceiveNetworks();
  const { activeAccount } = useWalletState();
  const { mode, status } = useWallet();
  const page = 'page' in route ? (route.page ?? '') : '';
  return (
    <ReceiveNetworkView
      page={page}
      networks={networks}
      activeAccount={activeAccount}
      mode={mode}
      status={status}
    />
  );
}

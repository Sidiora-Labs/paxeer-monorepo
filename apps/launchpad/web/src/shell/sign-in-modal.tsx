'use client';

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { notifyWalletConnected } from '@/hooks/ui/use-wallet-toasts';
import { connectLogin } from './connect-login';
import { getAddress } from 'viem';
import { connect, reconnect } from 'wagmi/actions';
import { useAccount, useConfig, useConnect, useDisconnect, useSwitchChain, type Connector } from 'wagmi';
import { Button, NoticeBar } from '@/ui/primitives';
import { Sheet } from '@/ui/primitives';
import { shortAddress } from '@/utils/format';
import { afterAuthModalClose, beginWalletAttempt, finishWalletAttempt, publishWalletSelection, takeWalletSelection, useAuthModal } from './auth-modal-store';
import { useWalletRuntime } from '@/core/wallet-sdk/runtime';
import { connectorProvider, PaxeerWallet } from '@/core/wallet-sdk/client';
import { BROWSER_WALLET_NAME, detectInjectedWallet, type InjectedPresence } from '@/core/wallet-sdk/injected-detection';
import { measureWalletOperation } from '@/core/wallet-sdk/measurement';
import { accountEpoch, clearAccountSession, installAccountSession, loginChallenge, loginProof } from '@/widgets/profile/account-transport';
import { useAccountSession } from '@/widgets/profile/use-account-session';
import { walletConnectConfigured } from '@/core/wagmi-config';
import SignInWalletRow, { MoreWalletsRow, WalletMark } from './sign-in-wallet-row';
import { orderWalletChoices, readRecentConnectorId, rememberConnector } from './wallet-choices';
import EmbeddedSignIn from './embedded-sign-in';
import { usePaxeerOptional, PAXEER_CONNECTOR_ID } from '@/core/wallet-sdk/embedded_sdk/embedded';
import { embeddedWalletConfigured } from '@/core/wagmi-config';
import { createSingleMount } from './single-mount';
import { NoWalletCard, SIGN_IN_FRAME_CLASS, SignInHeader, SignInRule } from './sign-in-layout';

export const NO_BROWSER_WALLET_NOTE = 'No browser wallet found. Install one or continue with email';
export const NO_BROWSER_WALLET_NOTE_WALLET_ONLY = 'No browser wallet found. Install one to sign in';

/** The no-wallet note only points at the embedded wallet when this deployment offers it. */
export function noBrowserWalletNote(embeddedOffered: boolean): string {
  return embeddedOffered ? NO_BROWSER_WALLET_NOTE : NO_BROWSER_WALLET_NOTE_WALLET_ONLY;
}
export const CONNECTION_CANCELLED = 'Connection cancelled';
export const CONNECTION_FAILED = "Couldn't connect. Check your wallet and try again";
const WALLET_NOT_READY = 'Your wallet is still loading. Try again in a moment';
const PRIMARY_ROWS = 3;
/** The one main action of a step: 40 px, accent fill and dark text, also while it waits (then at reduced strength). */
const MAIN_ACTION = 'min-h-10 h-10 disabled:bg-accent disabled:text-on-accent disabled:opacity-60 aria-disabled:bg-accent aria-disabled:text-on-accent aria-disabled:opacity-60';
const useSignInOwner = createSingleMount();

function prepareLogin(signer: PaxeerWallet, account: ReturnType<typeof getAddress>, signal: AbortSignal) {
  return Promise.all([
    loginChallenge(account, signal),
    signer.proofKind(account),
    import('@/core/wallet-sdk/auth'),
  ]);
}

export interface WalletSelection {
  signer: PaxeerWallet;
  account: ReturnType<typeof getAddress>;
  connectorId: string;
  ready: ReturnType<typeof prepareLogin> | Promise<{
    challengeId: string;
    signature: string;
    kind: Awaited<ReturnType<PaxeerWallet['proofKind']>>;
  }>;
  epoch: number;
  signal: AbortSignal;
}

type Step = 'connect' | 'network' | 'sign';

/**
 * Sign-in dialog driven by the global auth-modal store. Flow: pick a wallet
 * (wagmi), or sign in with email / a social account through the Paxeer
 * Embedded Wallet when the deployment configures it -> switch to Paxeer when
 * needed -> review and sign the EIP-4361 message in the wallet -> session installed via
 * account-transport. The embedded connector never appears as a wallet row;
 * it is connected automatically once its Supabase session exists.
 */
export default function SignInModal() {
  const owner = useSignInOwner();
  return owner ? <SignInDialog /> : null;
}

function SignInDialog() {
  const { open, reason, connectOnly, reconnect: needsReconnect, selection, signing, close, openModal } = useAuthModal();
  const config = useConfig();
  const { connectors, status: connectStatus } = useConnect();
  const { address, isConnected, chainId, connector: activeConnector, status: accountStatus } = useAccount();
  const { disconnectAsync } = useDisconnect();
  const { switchChainAsync } = useSwitchChain();
  const runtime = useWalletRuntime();
  const { recovery, session, authenticate, authenticating, error: loginError } = useAccountSession();
  const paxeer = usePaxeerOptional();
  const embedded = activeConnector?.id === PAXEER_CONNECTOR_ID;
  const embeddedAddress = embedded && accountStatus === 'connected' && chainId === 125 &&
    address && address.toLowerCase() === paxeer?.publicWallet?.address.toLowerCase() ? address : null;
  const attempted = useRef<string | null>(null);

  // Only a fresh embedded login needs a proof. Never sign over a pending or
  // refused cookie refresh, even if the embedded SDK is still authenticated.
  useEffect(() => {
    if (!embedded) attempted.current = null;
    if (recovery !== 'guest' || window.location.pathname === '/auth/callback' || !embeddedAddress || session || authenticating || attempted.current === embeddedAddress) return;
    attempted.current = embeddedAddress;
    void authenticate();
  }, [authenticate, authenticating, embedded, embeddedAddress, recovery, session]);

  useEffect(() => {
    if (embedded && loginError) openModal(loginError);
  }, [embedded, loginError, openModal]);
  const moreId = useId();

  const [recentId, setRecentId] = useState<string | null>(null);
  // Injected-provider probe results by connector uid. Empty on the server and on
  // the first client render; filled by an effect after mount, so the markup never
  // depends on `window` during render.
  const [injectedPresence, setInjectedPresence] = useState<Record<string, InjectedPresence>>({});
  // Read after mount (the flag is browser-only), so the first render never depends on it.
  const [embeddedOffered, setEmbeddedOffered] = useState(false);
  const [showMore, setShowMore] = useState(false);
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const operation = useRef(false);
  const epoch = useRef(0);

  useEffect(() => {
    epoch.current++;
    if (!open) return;
    setError(null); setShowMore(false);
    setRecentId(readRecentConnectorId());
    setEmbeddedOffered(embeddedWalletConfigured);
  }, [open]);

  const walletConnectors = useMemo(() => connectors.filter(connector => connector.id !== PAXEER_CONNECTOR_ID), [connectors]);

  // Probe without requesting accounts, then recheck on open for late injection.
  useEffect(() => {
    let live = true;
    for (const connector of walletConnectors) {
      if (connector.type !== 'injected') continue;
      void detectInjectedWallet(connector).then(presence => {
        if (!live) return;
        setInjectedPresence(current => {
          const known = current[connector.uid];
          return known && known.present === presence.present && known.name === presence.name ? current : { ...current, [connector.uid]: presence };
        });
      });
    }
    return () => { live = false; };
  }, [open, walletConnectors]);

  useEffect(() => {
    if (open && !needsReconnect && (connectOnly ? isConnected && chainId === 125 : session)) close();
  }, [open, session, close, connectOnly, isConnected, chainId, needsReconnect]);

  const injectedConnectors = useMemo(() => walletConnectors.filter(connector => connector.type === 'injected'), [walletConnectors]);
  const genericDetected = injectedConnectors.some(connector => connector.id === 'injected' && injectedPresence[connector.uid]?.present === true);
  // Every injected connector was probed and none has a provider: no browser wallet.
  const noBrowserWallet = injectedConnectors.length > 0 && injectedConnectors.every(connector => injectedPresence[connector.uid]?.present === false);
  const offered = useMemo(() => walletConnectors.filter(connector => connector.type !== 'injected' || injectedPresence[connector.uid]?.present !== false), [walletConnectors, injectedPresence]);
  const choices = useMemo(() => orderWalletChoices(offered, recentId, genericDetected), [offered, recentId, genericDetected]);
  const displayName = (connector: Connector) => connector.type === 'injected'
    ? injectedPresence[connector.uid]?.name ?? (connector.id === 'injected' ? BROWSER_WALLET_NAME : connector.name)
    : connector.name;
  // An injected row is selectable only once its provider has been seen.
  const probing = (connector: Connector) => connector.type === 'injected' && injectedPresence[connector.uid]?.present !== true;
  const primary = choices.slice(0, PRIMARY_ROWS);
  const extra = choices.slice(PRIMARY_ROWS);
  const busy = signing || !!selection || authenticating || pending !== null || connectStatus === 'pending' || (!needsReconnect && (accountStatus === 'connecting' || accountStatus === 'reconnecting'));
  const step: Step = needsReconnect || !isConnected || !address ? 'connect' : chainId !== 125 ? 'network' : 'sign';

  const guardedClose = useCallback(() => { if (!operation.current || signing) close(); }, [close, signing]);

  const connectWallet = async (connector: Connector) => {
    if (operation.current || busy || probing(connector)) return;
    operation.current = true;
    const version = epoch.current;
    const signal = beginWalletAttempt();
    let handedOff = false;
    setPending(connector.uid); setError(null);
    try {
      if (needsReconnect && config.state.current === connector.uid) {
        // connect() rejects an already selected connector, even if its signer failed.
        const [restored] = await reconnect(config, { connectors: [connector] });
        if (!restored) throw new Error('Wallet unavailable');
        if (!signal.aborted) close();
        return;
      }
      const provider = await connectorProvider(connector);
      if (signal.aborted) return;
      const login = !connectOnly && connector.type === 'injected'
        ? await connectLogin(provider, signal)
        : undefined;
      if (signal.aborted || version !== epoch.current) return;
      // Bind the authorized account without opening wagmi's permission picker again.
      const options = login ? { connector, isReconnecting: true } : { connector };
      const result = await measureWalletOperation('connector.connect', `connector:${connector.id}`, () => connect(config, options));
      const connected = result.accounts[0];
      if (connected) afterAuthModalClose(() => notifyWalletConnected(connected));
      if (signal.aborted || version !== epoch.current) return;
      if (!connectOnly && result.chainId === 125 && connected) {
        const account = getAddress(connected);
        if (login && login.account !== account) throw new Error('Wallet changed.');
        const signer = new PaxeerWallet(provider);
        // Both paths survive the dialog owner changing during connection.
        const proof = login?.signature && { signature: login.signature, challengeId: login.challenge.challengeId };
        const ready = proof
          ? signer.proofKind(account).then(kind => ({ ...proof, kind }))
          : prepareLogin(signer, account, signal);
        void ready.catch(() => {}); // consumed once the runtime is ready
        handedOff = true;
        publishWalletSelection({ connectorId: connector.id, signer, account, ready, epoch: accountEpoch(), signal });
      }
      if (needsReconnect && result.chainId === 125) close();
      rememberConnector(connector.id); setRecentId(connector.id);
      setError(result.chainId === 125 ? null : 'Your wallet is on another network. Switch to Paxeer to continue');
    } catch (failure: unknown) {
      if (signal.aborted || version !== epoch.current) return;
      runtime.clearSigningAccess();
      const notFound = failure instanceof Error && (failure.message === 'ProviderNotFound' || failure.name === 'ProviderNotFoundError');
      const code = typeof failure === 'object' && failure !== null && 'code' in failure ? (failure as { code?: unknown }).code : undefined;
      const rejected = code === 4001 || (failure instanceof Error && (failure.name === 'UserRejectedRequestError' || /rejected|denied|cancel/i.test(failure.message)));
      setError(notFound ? `${displayName(connector)} isn't installed in this browser`
        : rejected ? CONNECTION_CANCELLED
        : CONNECTION_FAILED);
    } finally {
      operation.current = false; setPending(null);
      if (!handedOff) finishWalletAttempt(signal);
    }
  };

  const switchNetwork = async () => {
    if (operation.current || busy) return;
    operation.current = true;
    const version = epoch.current;
    setPending('network'); setError(null);
    try { await switchChainAsync({ chainId: 125 }); }
    catch { if (version === epoch.current) setError("Couldn't switch network. Pick Paxeer in your wallet and try again"); }
    finally { operation.current = false; setPending(null); }
  };

  const changeWallet = async () => {
    if (operation.current) return;
    operation.current = true;
    setPending('disconnect'); setError(null);
    try { runtime.clearSigningAccess(); clearAccountSession(); await disconnectAsync(); }
    catch { setError("Couldn't disconnect. Disconnect from your wallet app and try again"); }
    finally { operation.current = false; setPending(null); }
  };

  const signIn = useCallback(async (selected?: WalletSelection) => {
    const signer = runtime.wallet;
    if (operation.current || !address || chainId !== 125) return;
    if (!signer || !runtime.session) { setError(WALLET_NOT_READY); return; }
    const account = getAddress(address);
    if (selected && (selected.connectorId !== runtime.session.connectorId || selected.account !== account ||
        selected.signer.provider !== signer.provider || selected.epoch !== accountEpoch())) {
      setError('Wallet changed. Sign in again.');
      return;
    }
    operation.current = true;
    const version = epoch.current;
    const current = () => version === epoch.current && !selected?.signal.aborted;
    setPending('sign'); setError(null);
    const expectedEpoch = accountEpoch();
    try {
      const scope = runtime.sessions.capture();
      const prepared = await (selected?.ready ?? prepareLogin(signer, account, scope.signal));
      runtime.sessions.assertCurrent(scope, true);
      if (!current() || expectedEpoch !== accountEpoch() || scope.account !== account) throw new Error('Wallet changed.');
      if ('signature' in prepared) {
        const result = await loginProof(prepared.challengeId, account, prepared.signature, prepared.kind, scope.signal);
        runtime.sessions.assertCurrent(scope, true);
        if (!current() || getAddress(result.data.session.wallet) !== account) throw new Error('Wallet changed.');
        installAccountSession(result.data.session, result.data.accessToken, expectedEpoch, signer);
        return;
      }
      const [challenge, kind, { WalletLogin, LOGIN_STATEMENTS }] = prepared;
      const login = new WalletLogin(runtime.sessions, signer);
      // The user chose this wallet for login. The wallet displays the validated
      // message and collects the signature, including on an explicit retry.
      const proof = await login.sign(challenge, window.location.origin, LOGIN_STATEMENTS,
        async review => review.account === account && current() && expectedEpoch === accountEpoch());
      if (!current() || expectedEpoch !== accountEpoch()) throw new Error('Wallet changed.');
      const result = await login.verify(proof, (signed, signal) => loginProof(signed.challengeId, account, signed.signature, kind, signal));
      if (!current() || result.data.session.wallet.toLowerCase() !== account.toLowerCase()) throw new Error('Wallet changed.');
      installAccountSession(result.data.session, result.data.accessToken, expectedEpoch, signer);
    } catch (failure) {
      const refused = (failure instanceof Error && /rejected|denied|declined/i.test(failure.message)) ||
        (typeof failure === 'object' && failure !== null && 'code' in failure && failure.code === 4001);
      if (current()) setError(refused ? 'Signature refused. Try again' : "Couldn't sign in. Try again");
    } finally {
      operation.current = false; setPending(null);
    }
  }, [runtime, address, chainId]);

  useEffect(() => {
    if (!open || !selection) return;
    if (connectOnly || embedded || !address || chainId !== 125 || getAddress(address) !== selection.account) {
      finishWalletAttempt(selection.signal);
      return;
    }
    if (!runtime.wallet || !runtime.session) return;
    if (takeWalletSelection(selection)) void signIn(selection).finally(() => finishWalletAttempt(selection.signal));
  }, [open, selection, connectOnly, embedded, address, chainId, runtime, signIn]);

  const connectedRow = address ? (
    <SignInWalletRow slot="sign-in-connected" className="py-0" name={activeConnector ? displayName(activeConnector) : 'Connected wallet'} icon={activeConnector?.icon} detail={shortAddress(address, 6, 4)}
      trailing={<Button variant="ghost" size="sm" disabled={busy} onClick={() => { void changeWallet(); }}>Change</Button>} />
  ) : null;

  const title = connectOnly && step !== 'network' ? 'Connect wallet' : embedded ? 'Sign in with Paxeer' : step === 'sign' ? 'Sign in with your wallet' : step === 'network' ? 'Switch network' : 'Sign in';
  const subtitle = connectOnly && step !== 'network' ? 'No sign-in message needed.' : embedded ? 'Paxeer signs a free login message for you.' : step === 'connect' ? (embeddedWalletConfigured ? 'Connect a wallet or continue with email' : 'Connect a wallet to sign in') : step === 'network' ? 'Your wallet is on another network' : 'Sign one free message to log in. It is not a transaction';
  // Nothing to press: no e-mail sign-in, and every wallet probe came back empty (no scan option either).
  const nothingToPress = step === 'connect' && !embeddedOffered && choices.length === 0;
  const walletNotReady = step === 'sign' && !runtime.wallet && Boolean(runtime.unavailableReason);
  const hasNotices = Boolean(reason) || Boolean(error) || walletNotReady;

  return (
    <Sheet open={open} onClose={guardedClose} size="sm" title={title} hideTitle
      subtitle={<span className="sr-only">{subtitle}</span>} closeLabel="Close sign-in" className={SIGN_IN_FRAME_CLASS}>
      <div className="flex flex-col gap-3 pb-[env(safe-area-inset-bottom,0px)]" aria-busy={busy || undefined}>
        <SignInHeader title={title} subtitle={subtitle} />

        {hasNotices ? (
          <div data-slot="sign-in-notices" className="flex flex-col gap-2">
            {reason ? <NoticeBar tone="info" surface={2} wrap>{reason}</NoticeBar> : null}
            {walletNotReady ? <div role="alert"><NoticeBar tone="danger" surface={2} wrap>{WALLET_NOT_READY}</NoticeBar></div> : null}
            {error ? <div role="alert"><NoticeBar tone="danger" surface={2} wrap>{error}</NoticeBar></div> : null}
          </div>
        ) : null}

        {step === 'connect' ? (
          <>
            <EmbeddedSignIn disabled={busy} />
            {embeddedOffered && choices.length > 0 ? <SignInRule>or connect a wallet</SignInRule> : null}
            {!connectOnly && choices.length > 0 ? <p className="text-center text-xs text-text-muted">Choose a wallet to sign one free login message. No transaction.</p> : null}
            <div className="flex flex-col gap-2" role="list" aria-label="Wallets">
              {primary.map(({ connector, badge }) => (
                <div role="listitem" key={connector.uid}>
                  <SignInWalletRow name={displayName(connector)} icon={connector.icon} badge={badge} busy={pending === connector.uid} disabled={probing(connector) || (busy && pending !== connector.uid)}
                    detail={connector.type === 'walletConnect' ? 'Scan with a mobile wallet' : undefined} onSelect={() => { void connectWallet(connector); }} />
                </div>
              ))}
              {extra.length ? (
                <>
                  <MoreWalletsRow open={showMore} count={extra.length} onToggle={() => setShowMore(value => !value)} controls={moreId} />
                  <div id={moreId} hidden={!showMore} className="flex flex-col gap-2">
                    {extra.map(({ connector, badge }) => (
                      <div role="listitem" key={connector.uid}>
                        <SignInWalletRow name={displayName(connector)} icon={connector.icon} badge={badge} busy={pending === connector.uid} disabled={probing(connector) || (busy && pending !== connector.uid)}
                          detail={connector.type === 'walletConnect' ? 'Scan with a mobile wallet' : undefined} onSelect={() => { void connectWallet(connector); }} />
                      </div>
                    ))}
                  </div>
                </>
              ) : null}
            </div>
            {nothingToPress ? (
              <NoWalletCard />
            ) : (
              <>
                {noBrowserWallet ? <p role="note" data-slot="sign-in-wallet-note" className="text-sm text-text-muted">{noBrowserWalletNote(embeddedOffered)}</p> : null}
                {choices.length === 0 && !noBrowserWallet ? <p role="status" className="text-sm text-text-muted">{embeddedWalletConfigured ? 'No browser wallet found. Continue with email above' : "No wallet found in this browser. Install one or open this page in your wallet's browser"}</p> : null}
              </>
            )}
            {!embeddedOffered && !walletConnectConfigured ? <p data-slot="sign-in-mobile-note" className="text-center text-xs text-text-faint">Mobile wallets are not supported yet. Use a browser wallet</p> : null}
          </>
        ) : null}

        {step === 'network' ? (
          <>
            {connectedRow}
            <Button data-slot="sign-in-main-action" variant="primary" size="md" fullWidth className={MAIN_ACTION} loading={pending === 'network'} disabled={busy} onClick={() => { void switchNetwork(); }}>Switch to Paxeer</Button>
          </>
        ) : null}

        {step === 'sign' && !connectOnly ? (
          <>
            {connectedRow}
            <Button data-slot="sign-in-main-action" variant="primary" size="md" fullWidth className={MAIN_ACTION} loading={pending === 'sign' || signing} disabled={busy || (!embedded && !runtime.wallet)} onClick={() => { void (embedded ? authenticate() : signIn()); }}
              icon={activeConnector ? <WalletMark icon={activeConnector.icon} name={displayName(activeConnector)} size="sm" /> : undefined}>
              Sign in with {activeConnector ? displayName(activeConnector) : 'wallet'}
            </Button>
          </>
        ) : null}

        {busy ? <p role="status" className="text-center text-xs text-text-muted">{embedded ? 'Signing in...' : 'Waiting for your wallet'}</p> : null}
      </div>
    </Sheet>
  );
}

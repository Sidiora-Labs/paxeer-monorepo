'use client';
import { useContext, useEffect, useState, useSyncExternalStore } from 'react';
import { AccountRecovery } from '@/core/wallet-sdk/account-restore';
import { useAccount } from 'wagmi';
import { useQueryClient } from '@tanstack/react-query';
import { getAddress } from 'viem';
import { PaxeerWallet, connectorProvider, isWalletProvider } from '@/core/wallet-sdk/client';
import { accountEpoch, accountSession, registerAccountInvalidator, clearAccountSession, installAccountSession, loginChallenge, loginProof, signOutAccount, subscribeAccount } from './account-transport';
const serverSnapshot = () => null;
let activeAccountViews = 0;
export function useAccountSession() {
  const wallet = useAccount();
  const recovery = useContext(AccountRecovery);
  useEffect(() => { activeAccountViews++; return () => { activeAccountViews--; if (activeAccountViews === 0 && accountSession()) clearAccountSession(false); }; }, []);
  const queryClient = useQueryClient();
  registerAccountInvalidator(queryClient, () => {
    void queryClient.cancelQueries({ predicate: query => query.queryKey[0] === 'private-account' });
    queryClient.removeQueries({ predicate: query => query.queryKey[0] === 'private-account' });
  });
  const snapshot = useSyncExternalStore(subscribeAccount, accountSession, serverSnapshot);
  const [authenticating, setAuthenticating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const awaitingWallet = recovery === 'checking-wallet' || recovery === 'reconnect' || recovery === 'pending';
  const connected = !!wallet.address && wallet.isConnected && wallet.chainId === 125 &&
    snapshot?.session.wallet.toLowerCase() === wallet.address.toLowerCase();
  const matches = recovery !== 'invalid' && !!snapshot &&
    (Date.parse(snapshot.session.accessExpiresAt) > Date.now() || Date.parse(snapshot.session.refreshExpiresAt) > Date.now()) &&
    (awaitingWallet && wallet.status !== 'connected' ? true : connected);
  useEffect(() => { if (snapshot && !matches && accountSession() === snapshot) clearAccountSession(); }, [snapshot, matches]);
  useEffect(() => {
    if (!snapshot || !wallet.connector || wallet.isReconnecting) return;
    let disposed = false;
    let remove: (() => void) | undefined;
    void connectorProvider(wallet.connector).then(provider => {
      if (disposed || !isWalletProvider(provider)) return;
      const changed = () => { if (accountSession() === snapshot) clearAccountSession(); };
      const accountsChanged = (accounts: string[]) => {
        if (accounts[0]?.toLowerCase() !== snapshot.session.wallet.toLowerCase()) changed();
      };
      const chainChanged = (chain: string) => { if (Number(chain) !== 125) changed(); };
      provider.on('accountsChanged', accountsChanged);
      provider.on('chainChanged', chainChanged);
      provider.on('disconnect', changed);
      remove = () => {
        provider.removeListener('accountsChanged', accountsChanged);
        provider.removeListener('chainChanged', chainChanged);
        provider.removeListener('disconnect', changed);
      };
    }).catch(() => {
      // Provider discovery may be temporarily unavailable after suspension.
      // The wagmi subscription still handles confirmed wallet changes.
    });
    return () => { disposed = true; remove?.(); };
  }, [snapshot, wallet.connector, wallet.isReconnecting]);
  async function authenticate() {
    if (authenticating) return;
    setError(null); setAuthenticating(true);
    clearAccountSession(); const expectedEpoch = accountEpoch(); const abort = new AbortController();
    const deadline = setTimeout(() => abort.abort(), 15000);
    const unsubscribe = subscribeAccount(() => { if (accountEpoch() !== expectedEpoch) abort.abort(); });
    try {
      if (!wallet.isConnected || !wallet.address || wallet.chainId !== 125 || !wallet.connector) throw new Error('Connect your wallet on Paxeer first');
      const account = getAddress(wallet.address);
      const provider = await connectorProvider(wallet.connector);
      const signer = new PaxeerWallet(provider);
      const changed = () => clearAccountSession();
      provider.on('accountsChanged', changed); provider.on('chainChanged', changed); provider.on('disconnect', changed);
      try {
        const [challenge, { LOGIN_STATEMENTS, validateLoginChallenge }] = await Promise.all([
          loginChallenge(account, abort.signal),
          import('@/core/wallet-sdk/auth'),
        ]);
        validateLoginChallenge(challenge, window.location.origin, account, LOGIN_STATEMENTS);
        const kind = await signer.proofKind(account);
        const signature = await signer.signMessage(account, challenge.message);
        validateLoginChallenge(challenge, window.location.origin, account, LOGIN_STATEMENTS);
        if (abort.signal.aborted) throw new Error('Wallet changed during authentication');
        const response = await loginProof(challenge.challengeId, account, signature, kind, abort.signal);
        if (response.data.session.wallet.toLowerCase() !== account.toLowerCase()) throw new Error('Authentication wallet mismatch');
        installAccountSession(response.data.session, response.data.accessToken, expectedEpoch, signer);
      } finally { provider.removeListener('accountsChanged', changed); provider.removeListener('chainChanged', changed); provider.removeListener('disconnect', changed); }
    } catch (failure) {
      const text = failure instanceof Error ? failure.message : '';
      if (text !== 'Connect your wallet on Paxeer first') console.error('[account] sign-in failed', failure);
      setError(text === 'Connect your wallet on Paxeer first' ? text : /reject|denied|cancel/i.test(text) ? 'Sign-in cancelled' : "Couldn't sign in, try again");
    }
    finally { clearTimeout(deadline); unsubscribe(); setAuthenticating(false); }
  }
  return { recovery, waitingForSigner: awaitingWallet && !!snapshot, session: matches ? snapshot : null, authenticating, error, authenticate, signOut: signOutAccount };
}

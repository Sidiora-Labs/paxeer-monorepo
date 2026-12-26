import React from 'react';
import { getAddress, isAddress } from 'viem';
import type { Address, EIP1193Provider } from 'viem';

export interface BrowserWallet {
  id: string;
  name: string;
  icon?: string;
  provider: EIP1193Provider;
}

export interface Session {
  provider: EIP1193Provider;
  address: Address;
  chainId: number;
  isCurrent: () => boolean;
}

interface WalletContext {
  session?: Session;
  open: () => void;
  disconnect: () => void;
  isOpen: boolean;
}

// Keep accounts out of the shared dapp and analytics integrations.
export const InjectedContext = React.createContext<WalletContext | undefined>(undefined);

export function useInjectedWallet() {
  return React.useContext(InjectedContext);
}

const storageKey = 'explorer.injectedWallet';

function remember(id: string) {
  try {
    localStorage.setItem(storageKey, id);
  } catch {}
}

function remembered() {
  try {
    return localStorage.getItem(storageKey);
  } catch {
    return null;
  }
}

function useBrowserWallets() {
  const [ wallets, setWallets ] = React.useState<Array<BrowserWallet>>([]);

  React.useEffect(() => {
    const announce = (event: Event) => {
      const detail = (event as CustomEvent).detail;
      const { info, provider } = detail ?? {};
      if (typeof provider?.request !== 'function' || typeof info?.name !== 'string' || !info.name.trim() ||
          typeof info.uuid !== 'string' || !info.uuid || typeof info.rdns !== 'string' || !info.rdns) return;

      const wallet = {
        id: 'announced:' + info.rdns,
        name: info.name,
        icon: typeof info.icon === 'string' && /^data:image\/[a-z0-9.+-]+[;,]/i.test(info.icon) ? info.icon : undefined,
        provider,
      };
      setWallets(current => {
        const announced = current.filter(item => item.id !== 'legacy');
        if (announced.some(item => item.id === wallet.id || item.provider === provider)) return current;
        return [ ...announced, wallet ];
      });
    };
    const legacy = () => {
      const provider = window.ethereum;
      if (typeof provider?.request !== 'function') return;
      setWallets(current => current.length ? current : [ { id: 'legacy', name: 'Browser wallet', provider } ]);
    };
    window.addEventListener('eip6963:announceProvider', announce);
    window.addEventListener('ethereum#initialized', legacy);
    window.dispatchEvent(new Event('eip6963:requestProvider'));
    legacy();
    return () => {
      window.removeEventListener('eip6963:announceProvider', announce);
      window.removeEventListener('ethereum#initialized', legacy);
    };
  }, []);

  return wallets;
}

export function walletError(error: unknown, fallback: string) {
  const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined;
  if (code === 4001) return 'You declined the request in your wallet.';
  if (code === -32002) return 'A request is already waiting in your wallet.';
  return fallback;
}

export function useBrowserSession() {
  const wallets = useBrowserWallets();
  const [ session, setSession ] = React.useState<Session>();
  const [ isOpen, setOpen ] = React.useState(false);
  const [ pending, setPending ] = React.useState(false);
  const [ error, setError ] = React.useState('');
  const revision = React.useRef(0);

  const close = React.useCallback(() => {
    if (!session) revision.current++;
    setOpen(false);
    setPending(false);
    setError('');
  }, [ session ]);

  const open = React.useCallback(() => {
    window.dispatchEvent(new Event('eip6963:requestProvider'));
    setOpen(true);
  }, []);

  const disconnect = React.useCallback(() => {
    revision.current++;
    remember('');
    setSession(undefined);
    close();
  }, [ close ]);

  const connect = React.useCallback(async(wallet: BrowserWallet, silent = false) => {
    const attempt = ++revision.current;
    const { provider } = wallet;
    if (!silent) {
      setPending(true);
      setError('');
    }
    try {
      const [ accounts, network ] = await Promise.all([
        provider.request({ method: silent ? 'eth_accounts' : 'eth_requestAccounts' }),
        provider.request({ method: 'eth_chainId' }),
      ]);
      if (!accounts[0] || !isAddress(accounts[0])) throw new Error();
      const address = getAddress(accounts[0]);
      const chainId = Number(network);
      if (revision.current !== attempt) return;
      setSession({ provider, address, chainId, isCurrent: () => revision.current === attempt });
      remember(wallet.id);
      setOpen(false);
    } catch (error) {
      if (!silent && revision.current === attempt) setError(walletError(error, 'Could not connect. Try again.'));
    } finally {
      if (revision.current === attempt) setPending(false);
    }
  }, []);

  React.useEffect(() => {
    if (revision.current || !wallets.length) return;
    const id = remembered();
    const selected = wallets.find(wallet => wallet.id === id);
    if (selected) void connect(selected, true);
  }, [ wallets, connect ]);

  const provider = session?.provider;
  React.useEffect(() => {
    if (!provider) return;
    const accountsChanged = (accounts: Array<Address>) => {
      if (!accounts[0] || !isAddress(accounts[0])) {
        disconnect();
        return;
      }
      const address = getAddress(accounts[0]);
      const current = ++revision.current;
      setSession(prev => prev && { ...prev, address, isCurrent: () => revision.current === current });
    };
    const chainChanged = (id: string) => setSession(prev => prev && { ...prev, chainId: Number(id) });
    provider.on?.('accountsChanged', accountsChanged);
    provider.on?.('chainChanged', chainChanged);
    provider.on?.('disconnect', disconnect);
    return () => {
      provider.removeListener?.('accountsChanged', accountsChanged);
      provider.removeListener?.('chainChanged', chainChanged);
      provider.removeListener?.('disconnect', disconnect);
    };
  }, [ provider, disconnect ]);

  const context = React.useMemo(() => ({ session, isOpen, open, disconnect }), [ session, isOpen, open, disconnect ]);
  return { context, wallets, pending, error, close, connect };
}

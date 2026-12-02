'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { ethers } from 'ethers';
import {
  PaxeerProvider,
  WalletInterface,
  InvalidParamsError,
  ChainDisconnectedError,
  UnsupportedMethodError,
  type PaxeerProviderConfig,
  type RequestArguments,
  type Eip6963ProviderDetail,
  type Hex,
  type TypedDataPayload,
  type WalletTransaction,
} from '@paxeer/wallet';
import type { CustodyMode } from '@/domains/shell';
import type { CustodySession } from '@/domains/custody';
import type { Address, ChainId, HexData } from '@/domains/shared';
import { resolveFeeOverrides } from '@/lib/fees';
import { createLocalWalletEngine, type LocalWalletEnvironment } from '@/lib/wallet/local';
import { bindSessionBrowser } from '@/lib/wallet/v2/session-browser';
import type { IdleMinutes } from '@/lib/wallet/v2/session';
import type { createVault, VaultProof, VaultState } from '@/lib/wallet/v2/vault';
import type { WalletAccount } from '@/lib/wallet/types';
import { announceRpcChanged, getActiveRpcUrl, PAXEER_CONFIG } from '@/lib/constants';
import { isVirtualChainId, virtualNetwork } from '@/lib/networks';
import {
  custodyChoiceRepository,
  localIdleRepository,
  preferencesRepository,
} from '@/platform/storage/repositories';
import { authRedirectUrl, resolveWalletConfig, type WalletConfig } from './config';
import { IdentitySession, type IdentityProvider, type IdentityUser } from './identity';
import {
  authorisedAccount,
  discoverInjectedWallets,
  EMBEDDED_WALLET_INFO,
  injectedWallet,
  localWallet,
  transferTransaction,
  type TransferRequest,
} from './session';
import { WalletSigner } from './signer';

export class WalletNetworkProvider extends PaxeerProvider {
  constructor(config: PaxeerProviderConfig) {
    super(config);
    const preferences = preferencesRepository.read();
    const active = preferences.networks.find(
      (network) => network.chainId === preferences.activeChainId
    );
    if (active) {
      this.switchActiveChain(active.chainId, getActiveRpcUrl());
    } else if (preferences.customRpc) {
      this.switchActiveChain(config.chainId ?? PAXEER_CONFIG.chainId, getActiveRpcUrl());
    }
  }

  override async request(args: RequestArguments): Promise<unknown> {
    if (args.method !== 'wallet_addEthereumChain' && args.method !== 'wallet_switchEthereumChain') {
      return super.request(args);
    }
    const params = args.params;
    const target = Array.isArray(params) && params.length === 1 ? params[0] : null;
    if (
      !target ||
      typeof target !== 'object' ||
      Array.isArray(target) ||
      typeof target.chainId !== 'string' ||
      !/^0x[0-9a-f]+$/i.test(target.chainId)
    ) {
      throw new InvalidParamsError('chainId', 'a single hexadecimal chainId is required');
    }
    const chainId = Number(BigInt(target.chainId));
    if (!Number.isSafeInteger(chainId) || chainId <= 0) {
      throw new InvalidParamsError('chainId', 'chainId is out of range');
    }
    if (args.method === 'wallet_addEthereumChain') {
      if (!isVirtualChainId(chainId)) throw new UnsupportedMethodError(args.method);
      if (typeof target.chainName !== 'string')
        throw new InvalidParamsError('chainName', 'a network name is required');
      const network = virtualNetwork(chainId, target.chainName);
      preferencesRepository.update((current) => ({
        ...current,
        networks: [...current.networks.filter((saved) => saved.chainId !== chainId), network],
      }));
      const saved = preferencesRepository
        .read()
        .networks.find((entry) => entry.chainId === chainId);
      if (
        !saved ||
        saved.name !== network.name ||
        saved.rpcUrl !== network.rpcUrl ||
        saved.explorerUrl !== network.explorerUrl
      ) {
        throw new WalletUnavailableError('the network could not be saved');
      }
    } else {
      if (isVirtualChainId(chainId)) {
        if (!preferencesRepository.read().networks.some((network) => network.chainId === chainId)) {
          throw new ChainDisconnectedError(chainId, PAXEER_CONFIG.chainId);
        }
      } else if (chainId !== PAXEER_CONFIG.chainId) {
        throw new ChainDisconnectedError(chainId, PAXEER_CONFIG.chainId);
      }
      const activeChainId = isVirtualChainId(chainId) ? chainId : null;
      preferencesRepository.update((current) => ({ ...current, activeChainId }));
      if (preferencesRepository.read().activeChainId !== activeChainId) {
        throw new WalletUnavailableError('the active network could not be saved');
      }
      this.switchActiveChain(chainId, getActiveRpcUrl());
    }
    announceRpcChanged();
    return null;
  }
}

export type WalletStatus = 'loading' | 'signed-out' | 'connecting' | 'ready' | 'locked';

export interface WalletContextValue {
  readonly status: WalletStatus;
  readonly mode: CustodyMode | null;
  readonly address: Hex | null;
  readonly chainId: number | null;
  readonly writeEpoch: number;
  readonly isWriteCurrent: (epoch: number, address: string, chain: number) => boolean;
  readonly identity: IdentityUser | null;
  readonly wallet: WalletInterface | null;
  readonly injected: readonly Eip6963ProviderDetail[];
  readonly localAvailable: boolean;
  readonly hasLocalWallet: boolean;
  readonly localState: VaultState;
  readonly localSession: Extract<CustodySession, { kind: 'local' }> | null;
  readonly localIdleMinutes: IdleMinutes;
  readonly generateLocalPhrase: (words?: 12 | 24) => Promise<string>;
  readonly createLocalWallet: (phrase: string, pin: string) => Promise<void>;
  readonly restoreLocalWallet: (
    phrase: string,
    pin: string,
    replace?: boolean,
    confirmedLoss?: boolean
  ) => Promise<void>;
  readonly importLocalKey: (key: string, pin: string) => Promise<void>;
  readonly connectLocal: () => Promise<void>;
  readonly unlockLocalPin: (pin: string) => Promise<void>;
  readonly unlockLocalPasskey: () => Promise<void>;
  readonly lockLocal: () => void;
  readonly refreshLocalState: () => Promise<void>;
  readonly setLocalIdleMinutes: (minutes: IdleMinutes) => void;
  readonly changeLocalPin: (proof: VaultProof, nextPin: string) => Promise<void>;
  readonly addLocalPasskey: (proof: VaultProof) => Promise<void>;
  readonly removeLocalPasskey: (proof: VaultProof) => Promise<void>;
  readonly showLocalPhrase: <T>(
    proof: VaultProof,
    view: (phrase: string) => T | Promise<T>
  ) => Promise<T>;
  readonly showLocalKey: <T>(
    proof: VaultProof,
    view: (key: string) => T | Promise<T>
  ) => Promise<T>;
  readonly removeLocalWallet: (proof: VaultProof) => Promise<void>;
  readonly embeddedAvailable: boolean;
  readonly configError: string | null;
  readonly error: string | null;
  readonly busy: boolean;
  readonly sendEmailCode: (email: string) => Promise<void>;
  readonly verifyEmailCode: (email: string, code: string) => Promise<Hex>;
  readonly signInWithProvider: (provider: IdentityProvider) => Promise<void>;
  readonly connectEmbedded: () => Promise<Hex>;
  readonly connectInjected: (uuid: string) => Promise<Hex>;
  readonly refresh: () => Promise<void>;
  readonly signOut: () => Promise<void>;
  readonly sendTransaction: (tx: WalletTransaction) => Promise<Hex>;
  readonly send: (transfer: TransferRequest) => Promise<Hex>;
  readonly signMessage: (message: string) => Promise<Hex>;
  readonly signTypedData: (typedData: TypedDataPayload) => Promise<Hex>;
  readonly signer: (readProvider: ethers.Provider) => WalletSigner;
}

export class WalletNotReadyError extends Error {
  constructor(action: string) {
    super(`${action} requires a connected wallet`);
    this.name = 'WalletNotReadyError';
  }
}

export class WalletUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WalletUnavailableError';
  }
}

const WalletContext = createContext<WalletContextValue | null>(null);

export interface WalletProviderProps {
  readonly children: ReactNode;
  readonly config?: WalletConfig | null;
  readonly identity?: IdentitySession | null;
  readonly eventTarget?: EventTarget;
  readonly fetch?: typeof fetch;
  readonly confirm?: PaxeerProviderConfig['confirm'];
  readonly local?: LocalWalletEnvironment;
  readonly localReadProvider?: ethers.JsonRpcApiProvider;
}

interface Connection {
  readonly chainId: number | null;
  readonly status: WalletStatus;
  readonly mode: CustodyMode | null;
  readonly address: Hex | null;
  readonly identity: IdentityUser | null;
  readonly wallet: WalletInterface | null;
}

const LOADING: Connection = {
  chainId: null,
  status: 'loading',
  mode: null,
  address: null,
  identity: null,
  wallet: null,
};

function signedOut(mode: CustodyMode | null): Connection {
  return { chainId: null, status: 'signed-out', mode, address: null, identity: null, wallet: null };
}

function message(error: unknown): string {
  return error instanceof Error && error.message ? error.message : 'the wallet request failed';
}

function defaultTarget(): EventTarget | undefined {
  return typeof window === 'undefined' ? undefined : window;
}

function activeWalletChain(mode: CustodyMode | null, configuredChain: number): number {
  if (mode !== 'embedded') return configuredChain;
  const preferences = preferencesRepository.read();
  const active = preferences.networks.find(
    (network) => network.chainId === preferences.activeChainId
  );
  return active?.chainId ?? configuredChain;
}

export function WalletProvider({
  children,
  config: configProp,
  identity: identityProp,
  eventTarget,
  fetch: fetchImpl,
  confirm,
  local,
  localReadProvider,
}: WalletProviderProps) {
  const resolved = useMemo(() => {
    if (configProp !== undefined) {
      return configProp
        ? { config: configProp, error: null }
        : { config: null, error: 'the embedded wallet is not configured' };
    }
    const result = resolveWalletConfig();
    return result.ok
      ? { config: result.config, error: null }
      : { config: null, error: result.error.message };
  }, [configProp]);
  const config = resolved.config;
  const expectedChain = config?.chainId ?? PAXEER_CONFIG.chainId;
  if (!Number.isSafeInteger(expectedChain) || expectedChain <= 0)
    throw new WalletUnavailableError('the configured wallet chain is invalid');

  const identity = useMemo(() => {
    if (identityProp !== undefined) return identityProp;
    if (!config || typeof window === 'undefined') return null;
    return IdentitySession.create(config, { fetch: fetchImpl });
  }, [identityProp, config, fetchImpl]);

  const [connection, publishConnection] = useState<Connection>(LOADING);
  const [writeEpoch, setWriteEpoch] = useState(0);
  const epochRef = useRef(0);
  const adoptionRef = useRef(0);
  const expectedRef = useRef(expectedChain);
  expectedRef.current = expectedChain;
  const [injected, setInjected] = useState<readonly Eip6963ProviderDetail[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const connectionRef = useRef(connection);
  const setConnection = useCallback((next: Connection | ((previous: Connection) => Connection)) => {
    const value = typeof next === 'function' ? next(connectionRef.current) : next;
    epochRef.current += 1;
    connectionRef.current = value;
    setWriteEpoch(epochRef.current);
    publishConnection(value);
  }, []);
  const injectedRef = useRef<Eip6963ProviderDetail[]>([]);

  const confirmRef = useRef(confirm);
  confirmRef.current = confirm;
  const readProviderRef = useRef(localReadProvider);
  readProviderRef.current = localReadProvider;
  const nodeRef = useRef<{ url: string; provider: ethers.JsonRpcProvider } | null>(null);
  const readNode = useCallback(() => {
    if (readProviderRef.current) return readProviderRef.current;
    const url = getActiveRpcUrl();
    if (nodeRef.current?.url !== url) {
      nodeRef.current?.provider.destroy();
      nodeRef.current = { url, provider: new ethers.JsonRpcProvider(url) };
    }
    return nodeRef.current.provider;
  }, []);
  const [localEngine] = useState(() =>
    createLocalWalletEngine(local ?? {}, {
      chainId: expectedChain,
      read: (request) =>
        readNode().send(
          request.method,
          request.params === undefined
            ? []
            : Array.isArray(request.params)
              ? [...request.params]
              : { ...request.params }
        ),
      fee: () => resolveFeeOverrides(readNode()),
      confirm: (request) => {
        if (!confirmRef.current)
          throw new WalletUnavailableError('wallet confirmation is unavailable');
        return confirmRef.current(request);
      },
    })
  );
  const [localState, setLocalState] = useState<VaultState>({
    hasWallet: false,
    address: undefined,
    kind: undefined,
    hasPasskey: false,
    locked: true,
    waitSeconds: 0,
  });
  const [localIdleMinutes, publishIdleMinutes] = useState<IdleMinutes>(5);

  const refreshLocalState = useCallback(async (): Promise<void> => {
    const vault = await localEngine.vault();
    const state = await vault.state();
    setLocalState(state);
    publishIdleMinutes(localEngine.session.idleMinutes);
    if (connectionRef.current.mode !== 'local') return;
    if (!state.hasWallet || !state.address) {
      setConnection(signedOut('local'));
      return;
    }
    const address = ethers.getAddress(state.address) as Hex;
    if (state.locked) {
      setConnection({
        chainId: expectedRef.current,
        status: 'locked',
        mode: 'local',
        address,
        identity: null,
        wallet: null,
      });
      return;
    }
    if (connectionRef.current.status === 'ready' && connectionRef.current.address === address)
      return;
    const provider = await vault.provider();
    if (localEngine.session.state !== 'unlocked' || connectionRef.current.mode !== 'local') return;
    const epoch = epochRef.current + 1;
    const wallet: WalletInterface = localWallet(provider, {
      chainId: expectedRef.current,
      account: address,
      current: () =>
        localEngine.session.state === 'unlocked' &&
        connectionRef.current.mode === 'local' &&
        connectionRef.current.wallet === wallet &&
        epochRef.current === epoch,
    });
    setConnection({
      chainId: expectedRef.current,
      status: 'ready',
      mode: 'local',
      address,
      identity: null,
      wallet,
    });
  }, [localEngine, setConnection]);

  const lockLocal = useCallback((): void => {
    ++adoptionRef.current;
    localEngine.session.lock();
    setLocalState((previous) => ({ ...previous, locked: true }));
    if (connectionRef.current.mode === 'local') {
      setConnection((previous) => ({
        ...previous,
        status: previous.address ? 'locked' : 'signed-out',
        wallet: null,
      }));
    }
  }, [localEngine, setConnection]);

  const leaveLocal = useCallback(() => {
    if (connectionRef.current.mode === 'local') {
      lockLocal();
      custodyChoiceRepository.remove();
    }
  }, [lockLocal]);

  const connectLocal = useCallback(async (): Promise<void> => {
    ++adoptionRef.current;
    lockLocal();
    custodyChoiceRepository.write('local');
    setConnection(signedOut('local'));
    await refreshLocalState();
  }, [lockLocal, refreshLocalState, setConnection]);

  const runLocal = useCallback(
    async (
      operation: (vault: ReturnType<typeof createVault>) => Promise<void>,
      select = false
    ): Promise<void> => {
      if (select) {
        lockLocal();
        custodyChoiceRepository.write('local');
        setConnection(signedOut('local'));
      }
      const adoption = ++adoptionRef.current;
      setBusy(true);
      setError(null);
      try {
        await operation(await localEngine.vault());
        if (adoption !== adoptionRef.current) {
          lockLocal();
          throw new WalletNotReadyError('local wallet');
        }
      } catch (cause) {
        setError(message(cause));
        throw cause;
      } finally {
        try {
          await refreshLocalState();
        } finally {
          setBusy(false);
        }
      }
    },
    [localEngine, lockLocal, refreshLocalState, setConnection]
  );

  const setLocalIdleMinutes = useCallback(
    (minutes: IdleMinutes): void => {
      const saved = localIdleRepository.write(minutes).value;
      localEngine.session.setIdleMinutes(saved);
      publishIdleMinutes(saved);
    },
    [localEngine]
  );

  const localActions = useMemo(
    () => ({
      generateLocalPhrase: async (words?: 12 | 24) => (await localEngine.vault()).create(words),
      createLocalWallet: (phrase: string, pin: string) =>
        runLocal((vault) => vault.create(phrase, pin), true),
      restoreLocalWallet: (phrase: string, pin: string, replace = false, confirmedLoss = false) =>
        runLocal((vault) => vault.restore(phrase, pin, replace, confirmedLoss), true),
      importLocalKey: (key: string, pin: string) =>
        runLocal((vault) => vault.importKey(key, pin), true),
      unlockLocalPin: (pin: string) => runLocal((vault) => vault.unlockPin(pin), true),
      unlockLocalPasskey: () => runLocal((vault) => vault.unlockPasskey(), true),
      changeLocalPin: (proof: VaultProof, nextPin: string) =>
        runLocal((vault) => vault.changePin(proof, nextPin)),
      addLocalPasskey: (proof: VaultProof) => runLocal((vault) => vault.addPasskey(proof)),
      removeLocalPasskey: (proof: VaultProof) => runLocal((vault) => vault.removePasskey(proof)),
      showLocalPhrase: async <T,>(proof: VaultProof, view: (phrase: string) => T | Promise<T>) =>
        (await localEngine.vault()).showPhrase(proof, view),
      showLocalKey: async <T,>(proof: VaultProof, view: (key: string) => T | Promise<T>) =>
        (await localEngine.vault()).showKey(proof, view),
      removeLocalWallet: (proof: VaultProof) =>
        runLocal(async (vault) => {
          await vault.remove(proof);
          localIdleRepository.remove();
          if (connectionRef.current.mode === 'local') {
            custodyChoiceRepository.remove();
            setConnection(signedOut(null));
          }
        }),
    }),
    [localEngine, runLocal, setConnection]
  );

  useEffect(() => {
    const stop = localEngine.session.onLock(() => {
      setLocalState((previous) => ({ ...previous, locked: true }));
      if (connectionRef.current.mode === 'local') {
        setConnection((previous) => ({
          ...previous,
          status: previous.address ? 'locked' : 'signed-out',
          wallet: null,
        }));
      }
    });
    const browserWindow =
      local?.window ??
      (typeof window !== 'undefined' && typeof window.BroadcastChannel === 'function'
        ? window
        : undefined);
    const browserDocument =
      local?.document ?? (typeof document === 'undefined' ? undefined : document);
    const unbind =
      browserWindow && browserDocument
        ? bindSessionBrowser(localEngine.session, browserWindow, browserDocument, localEngine.now)
        : undefined;
    return () => {
      stop();
      unbind?.();
      localEngine.session.lock();
      nodeRef.current?.provider.destroy();
      nodeRef.current = null;
    };
  }, [localEngine, setConnection, local?.window, local?.document]);

  const connectEmbedded = useCallback(async (): Promise<Hex> => {
    if (!config || !identity)
      throw new WalletUnavailableError(resolved.error ?? 'the embedded wallet is not configured');
    ++adoptionRef.current;
    leaveLocal();
    setBusy(true);
    setError(null);
    setConnection((prev) => ({ ...prev, status: 'connecting', mode: 'embedded' }));
    try {
      const wallet = new WalletInterface(
        new WalletNetworkProvider({
          gatewayUrl: config.gatewayUrl,
          rpcUrl: config.rpcUrl,
          token: identity.gatewayToken,
          chainId: config.chainId,
          fetch: fetchImpl,
          confirm,
        }),
        EMBEDDED_WALLET_INFO
      );
      const [address] = await wallet.accounts();
      if (!address) throw new WalletUnavailableError('the gateway returned no wallet');
      const user = await identity.user();
      custodyChoiceRepository.write('embedded');
      const chain = await wallet.chainId();
      if (chain !== activeWalletChain('embedded', expectedChain))
        throw new WalletUnavailableError(
          'the embedded wallet chain differs from the configured chain'
        );
      setConnection({
        chainId: chain,
        status: 'ready',
        mode: 'embedded',
        address,
        identity: user,
        wallet,
      });
      return address;
    } catch (cause) {
      setError(message(cause));
      setConnection(signedOut('embedded'));
      throw cause;
    } finally {
      setBusy(false);
    }
  }, [config, identity, fetchImpl, confirm, resolved.error, expectedChain, leaveLocal]);

  const adoptInjected = useCallback(
    async (detail: Eip6963ProviderDetail, prompt: boolean): Promise<Hex | null> => {
      const adoption = ++adoptionRef.current;
      const probe = injectedWallet(detail);
      try {
        let address: Hex | null;
        if (prompt) {
          const [first] = await probe.accounts();
          address = first ?? null;
        } else {
          address = await authorisedAccount(detail);
        }
        if (!address) return null;
        if ((await probe.chainId()) !== expectedChain) {
          if (!prompt) return null;
          await detail.provider.request({
            method: 'wallet_switchEthereumChain',
            params: [{ chainId: `0x${expectedChain.toString(16)}` }],
          });
        }
        const account = await authorisedAccount(detail);
        const chain = await probe.chainId();
        if (
          chain !== expectedChain ||
          !account ||
          account.toLowerCase() !== address.toLowerCase()
        ) {
          throw new WalletUnavailableError(
            'the injected wallet account or configured chain was not admitted'
          );
        }
        if (adoption !== adoptionRef.current || expectedRef.current !== expectedChain)
          throw new WalletNotReadyError('connect injected wallet');
        const epoch = epochRef.current + 1;
        const wallet: WalletInterface = injectedWallet(detail, {
          chainId: expectedChain,
          account,
          current: () =>
            epochRef.current === epoch &&
            expectedRef.current === expectedChain &&
            connectionRef.current.status === 'ready' &&
            connectionRef.current.wallet === wallet,
        });
        custodyChoiceRepository.write('injected');
        setConnection({
          chainId: chain,
          status: 'ready',
          mode: 'injected',
          address: account,
          identity: null,
          wallet,
        });
        return account;
      } finally {
        probe.dispose();
      }
    },
    [expectedChain, setConnection]
  );

  const connectInjected = useCallback(
    async (uuid: string): Promise<Hex> => {
      const detail = injectedRef.current.find((candidate) => candidate.info.uuid === uuid);
      if (!detail) throw new WalletUnavailableError('the injected wallet is no longer announced');
      leaveLocal();
      setBusy(true);
      setError(null);
      setConnection((prev) => ({ ...prev, status: 'connecting', mode: 'injected' }));
      try {
        const address = await adoptInjected(detail, true);
        if (!address) throw new WalletUnavailableError('the injected wallet exposed no account');
        return address;
      } catch (cause) {
        setError(message(cause));
        setConnection(signedOut('injected'));
        throw cause;
      } finally {
        setBusy(false);
      }
    },
    [adoptInjected, leaveLocal]
  );

  useEffect(() => {
    const target = eventTarget ?? defaultTarget();
    let alive = true;
    const discovery = target
      ? discoverInjectedWallets((detail) => {
          if (!alive) return;
          const index = injectedRef.current.findIndex(
            (candidate) => candidate.info.uuid === detail.info.uuid
          );
          injectedRef.current =
            index === -1
              ? [...injectedRef.current, detail]
              : injectedRef.current.map((candidate, position) =>
                  position === index ? detail : candidate
                );
          setInjected(injectedRef.current);
        }, target)
      : null;
    const choice = custodyChoiceRepository.read();
    void (async () => {
      try {
        if (localEngine.available) {
          const idle = localIdleRepository.read();
          localEngine.session.setIdleMinutes(idle);
          publishIdleMinutes(idle);
          const state = await (await localEngine.vault()).state();
          if (!alive) return;
          setLocalState(state);
          if (choice === 'local' && state.hasWallet) {
            setConnection(signedOut('local'));
            await refreshLocalState();
            return;
          }
        }
        if (choice === 'embedded' && identity && (await identity.session())) {
          await connectEmbedded();
          return;
        }
        if (choice === 'injected') {
          for (const detail of injectedRef.current) {
            if (!alive) return;
            if (await adoptInjected(detail, false)) return;
          }
        }
        if (alive) setConnection(signedOut(choice));
      } catch (cause) {
        if (!alive) return;
        setError(message(cause));
        setConnection(signedOut(choice));
      }
    })();
    return () => {
      alive = false;
      adoptionRef.current += 1;
      discovery?.stop();
      injectedRef.current = [];
      setInjected([]);
    };
  }, [eventTarget, identity, connectEmbedded, adoptInjected, localEngine, refreshLocalState]);

  useEffect(() => {
    if (!identity) return undefined;
    return identity.onChange((event) => {
      const provider = connectionRef.current.wallet?.provider;
      if (provider instanceof PaxeerProvider) provider.invalidateCapsSession();
      if (event !== 'SIGNED_OUT') return;
      const current = connectionRef.current;
      if (current.mode !== 'embedded') return;
      if (current.wallet?.provider instanceof PaxeerProvider) current.wallet.provider.disconnect();
      setConnection(signedOut('embedded'));
    });
  }, [identity]);

  useEffect(() => {
    const wallet = connection.wallet;
    if (!wallet) return undefined;
    const invalidate = () => {
      if (connectionRef.current.wallet !== wallet) return;
      setConnection(signedOut(connectionRef.current.mode));
    };
    const onAccounts = (payload: unknown) => {
      if (wallet.mode === 'injected') {
        invalidate();
        return;
      }
      const accounts = Array.isArray(payload) ? payload : [];
      const [first] = accounts;
      if (typeof first === 'string' && ethers.isAddress(first)) {
        setConnection((prev) =>
          prev.wallet === wallet ? { ...prev, address: first as Hex } : prev
        );
      } else {
        invalidate();
      }
    };
    const onChain = (payload: unknown) => {
      if (connectionRef.current.wallet !== wallet) return;
      if (
        !(wallet.provider instanceof WalletNetworkProvider) ||
        typeof payload !== 'string' ||
        !/^0x[0-9a-f]+$/i.test(payload)
      ) {
        invalidate();
        return;
      }
      const chainId = Number(BigInt(payload));
      if (chainId !== activeWalletChain('embedded', expectedRef.current)) {
        invalidate();
        return;
      }
      setConnection((prev) => ({ ...prev, chainId }));
    };
    wallet.on('accountsChanged', onAccounts);
    wallet.on('chainChanged', onChain);
    wallet.on('disconnect', invalidate);
    return () => {
      wallet.off('accountsChanged', onAccounts);
      wallet.off('chainChanged', onChain);
      wallet.off('disconnect', invalidate);
      wallet.dispose();
    };
  }, [connection.wallet, setConnection]);

  const redirect = useCallback((): string => {
    if (!config)
      throw new WalletUnavailableError(resolved.error ?? 'the embedded wallet is not configured');
    if (typeof window === 'undefined')
      throw new WalletUnavailableError('sign-in runs in the browser only');
    return authRedirectUrl(config, window.location.origin);
  }, [config, resolved.error]);

  const sendEmailCode = useCallback(
    async (email: string): Promise<void> => {
      if (!identity)
        throw new WalletUnavailableError(resolved.error ?? 'the embedded wallet is not configured');
      setBusy(true);
      setError(null);
      try {
        await identity.sendEmailCode(email, redirect());
      } catch (cause) {
        setError(message(cause));
        throw cause;
      } finally {
        setBusy(false);
      }
    },
    [identity, redirect, resolved.error]
  );

  const verifyEmailCode = useCallback(
    async (email: string, code: string): Promise<Hex> => {
      if (!identity)
        throw new WalletUnavailableError(resolved.error ?? 'the embedded wallet is not configured');
      setBusy(true);
      setError(null);
      try {
        await identity.verifyEmailCode(email, code);
      } catch (cause) {
        setError(message(cause));
        setBusy(false);
        throw cause;
      }
      return connectEmbedded();
    },
    [identity, connectEmbedded, resolved.error]
  );

  const signInWithProvider = useCallback(
    async (provider: IdentityProvider): Promise<void> => {
      if (!identity)
        throw new WalletUnavailableError(resolved.error ?? 'the embedded wallet is not configured');
      setBusy(true);
      setError(null);
      try {
        ++adoptionRef.current;
        leaveLocal();
        custodyChoiceRepository.write('embedded');
        await identity.signInWithProvider(provider, redirect());
      } catch (cause) {
        setError(message(cause));
        throw cause;
      } finally {
        setBusy(false);
      }
    },
    [identity, redirect, resolved.error, leaveLocal]
  );

  const requireWallet = useCallback((action: string): WalletInterface => {
    const current = connectionRef.current;
    if (
      current.status !== 'ready' ||
      !current.wallet ||
      current.chainId !== activeWalletChain(current.mode, expectedRef.current)
    )
      throw new WalletNotReadyError(action);
    return current.wallet;
  }, []);

  const refresh = useCallback(async (): Promise<void> => {
    const wallet = requireWallet('refresh');
    const epoch = epochRef.current;
    const [address] = await wallet.accounts();
    const chain = await wallet.chainId();
    if (epoch !== epochRef.current || connectionRef.current.wallet !== wallet)
      throw new WalletNotReadyError('refresh');
    if (
      !address ||
      chain !== activeWalletChain(connectionRef.current.mode, expectedRef.current) ||
      address.toLowerCase() !== connectionRef.current.address?.toLowerCase()
    ) {
      setConnection(signedOut(connectionRef.current.mode));
      throw new WalletUnavailableError('the wallet account or configured chain changed; reconnect');
    }
  }, [requireWallet, setConnection]);

  const signOut = useCallback(async (): Promise<void> => {
    const current = connectionRef.current;
    adoptionRef.current += 1;
    if (current.mode === 'local') {
      lockLocal();
      setError(null);
      return;
    }
    setConnection(signedOut(null));
    setBusy(true);
    try {
      if (current.mode === 'embedded' && identity) await identity.signOut();
      if (current.wallet?.provider instanceof PaxeerProvider) current.wallet.provider.disconnect();
      custodyChoiceRepository.remove();
      setError(null);
      setConnection(signedOut(null));
    } finally {
      setBusy(false);
    }
  }, [identity, lockLocal]);

  const sendTransaction = useCallback(
    async (tx: WalletTransaction) => {
      const wallet = requireWallet('sendTransaction');
      const chainId = activeWalletChain(connectionRef.current.mode, expectedRef.current);
      if (tx.chainId !== undefined && tx.chainId !== chainId)
        throw new ChainDisconnectedError(tx.chainId, chainId);
      return wallet.sendTransaction({
        ...tx,
        chainId,
      });
    },
    [requireWallet]
  );
  const send = useCallback(
    async (transfer: TransferRequest) => {
      const wallet = requireWallet('send');
      const chainId = activeWalletChain(connectionRef.current.mode, expectedRef.current);
      return wallet.sendTransaction(transferTransaction(transfer, chainId));
    },
    [requireWallet]
  );
  const signMessage = useCallback(
    async (text: string) => requireWallet('signMessage').signMessage(text),
    [requireWallet]
  );
  const signTypedData = useCallback(
    async (typedData: TypedDataPayload) => requireWallet('signTypedData').signTypedData(typedData),
    [requireWallet]
  );
  const signer = useCallback(
    (readProvider: ethers.Provider) => new WalletSigner(requireWallet('signer'), readProvider),
    [requireWallet]
  );

  const isWriteCurrent = useCallback((epoch: number, address: string, chain: number): boolean => {
    const current = connectionRef.current;
    return (
      current.status === 'ready' &&
      epochRef.current === epoch &&
      current.address === address &&
      current.chainId === chain &&
      activeWalletChain(current.mode, expectedRef.current) === chain
    );
  }, []);

  const localSession = useMemo<Extract<CustodySession, { kind: 'local' }> | null>(() => {
    if (!localState.hasWallet || !localState.address) return null;
    const account = {
      address: ethers.getAddress(localState.address) as Address,
      chainId: expectedChain as ChainId,
    };
    return {
      kind: 'local',
      snapshot: { accounts: [account], activeAccount: account, locked: localState.locked },
      capabilities: {
        getReceiveAddress: async () => account.address,
        submitTransfer: async (request) => {
          if (connectionRef.current.mode !== 'local')
            throw new WalletNotReadyError('local transfer');
          const asset = request.amount.asset;
          if (asset.chainId !== account.chainId)
            throw new ChainDisconnectedError(asset.chainId, account.chainId);
          if (asset.address !== 'native' && request.data !== undefined)
            throw new WalletUnavailableError('token transfers do not accept custom data');
          const tx = transferTransaction(
            {
              to: request.to,
              value: ethers.formatUnits(request.amount.baseUnits, asset.decimals),
              tokenAddress: asset.address === 'native' ? undefined : asset.address,
              decimals: asset.decimals,
            },
            expectedChain
          );
          const hash = await sendTransaction({
            ...tx,
            data: request.data === undefined ? tx.data : (ethers.hexlify(request.data) as Hex),
          });
          return { chainId: account.chainId, transactionHash: hash as HexData };
        },
        lock: lockLocal,
      },
    };
  }, [localState, expectedChain, sendTransaction, lockLocal]);

  const value = useMemo<WalletContextValue>(
    () => ({
      status: connection.status,
      mode: connection.mode,
      address: connection.address,
      chainId:
        connection.status === 'ready' || connection.status === 'locked' ? connection.chainId : null,
      writeEpoch,
      isWriteCurrent,
      identity: connection.identity,
      wallet: connection.wallet,
      injected,
      localAvailable: localEngine.available,
      hasLocalWallet: localState.hasWallet,
      localState,
      localSession,
      localIdleMinutes,
      ...localActions,
      connectLocal,
      lockLocal,
      refreshLocalState,
      setLocalIdleMinutes,
      embeddedAvailable: Boolean(config && identity),
      configError: resolved.error,
      error,
      busy,
      sendEmailCode,
      verifyEmailCode,
      signInWithProvider,
      connectEmbedded,
      connectInjected,
      refresh,
      signOut,
      sendTransaction,
      send,
      signMessage,
      signTypedData,
      signer,
    }),
    [
      connection,
      localEngine,
      localState,
      localSession,
      localIdleMinutes,
      localActions,
      connectLocal,
      lockLocal,
      refreshLocalState,
      setLocalIdleMinutes,
      expectedChain,
      writeEpoch,
      isWriteCurrent,
      injected,
      config,
      identity,
      resolved.error,
      error,
      busy,
      sendEmailCode,
      verifyEmailCode,
      signInWithProvider,
      connectEmbedded,
      connectInjected,
      refresh,
      signOut,
      sendTransaction,
      send,
      signMessage,
      signTypedData,
      signer,
    ]
  );

  return <WalletContext.Provider value={value}>{children}</WalletContext.Provider>;
}

export function useWallet(): WalletContextValue {
  const context = useContext(WalletContext);
  if (!context) throw new Error('useWallet must be used inside WalletProvider');
  return context;
}

export interface WalletState {
  ready: boolean;
  hasWallet: boolean;
  accounts: WalletAccount[];
  activeAccount: WalletAccount | null;
}

export interface WalletActions {
  readonly send: (tx: TransferRequest) => Promise<string>;
  readonly getReceiveAddress: () => Promise<string>;
  readonly reset: () => Promise<void>;
  readonly refresh: () => Promise<void>;
  readonly getSigner: () => Promise<ethers.Signer>;
}

export function walletAccount(
  mode: CustodyMode,
  address: Hex,
  label: string | null
): WalletAccount {
  return {
    id: `${mode}:${address.toLowerCase()}`,
    kind: mode === 'embedded' ? 'managed' : mode,
    address,
    name: label ?? `${address.slice(0, 6)}…${address.slice(-4)}`,
    derivationPath: '',
    accountIndex: 0,
  };
}

export function useWalletState(): WalletState {
  const { status, mode, address, identity, wallet } = useWallet();
  return useMemo(() => {
    if ((status !== 'ready' && status !== 'locked') || !mode || !address) {
      return {
        ready: status !== 'loading' && status !== 'connecting',
        hasWallet: false,
        accounts: [],
        activeAccount: null,
      };
    }
    const account = walletAccount(mode, address, identity?.email ?? wallet?.info?.name ?? null);
    return { ready: true, hasWallet: true, accounts: [account], activeAccount: account };
  }, [status, mode, address, identity, wallet]);
}

export function useWalletActions(): WalletActions {
  const { address, send, signOut, refresh, signer } = useWallet();
  return useMemo<WalletActions>(
    () => ({
      send,
      getReceiveAddress: async () => {
        if (!address) throw new WalletNotReadyError('getReceiveAddress');
        return address;
      },
      reset: signOut,
      refresh,
      getSigner: async () => signer(new ethers.JsonRpcProvider(getActiveRpcUrl())),
    }),
    [address, send, signOut, refresh, signer]
  );
}

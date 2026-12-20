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
import { QueryClientContext } from '@tanstack/react-query';
import { getWalletQueryScope } from '@/lib/queries/scope';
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
} from '@sidioralabs/paxeer-wallet';
import type { CustodyMode } from '@/domains/shell';
import type { CustodySession } from '@/domains/custody';
import type { Address, ChainId, HexData } from '@/domains/shared';
import { resolveFeeOverrides } from '@/lib/fees';
import { createLocalWalletEngine, type LocalWalletEnvironment } from '@/lib/wallet/local';
import { bindSessionBrowser } from '@/lib/wallet/v2/session-browser';
import type { IdleMinutes } from '@/lib/wallet/v2/session';
import {
  VaultError,
  createVault,
  type VaultProof,
  type VaultState,
} from '@/lib/wallet/v2/vault';
import type { SecretKind, VaultAccountView } from '@/lib/wallet/v2/accounts';
import type { LocalAccountProvider } from '@/lib/wallet/v2/provider';
import { generatePhrase } from '@/lib/wallet/v2/phrase';
import {
  devicePasskeySupport as readDevicePasskeySupport,
  enrolPasskey,
  unlockPasskey,
} from '@/lib/wallet/v2/passkey';
import { getMessages } from '@/lib/locale/messages';
import { SECURITY_MESSAGES } from '@/lib/locale/security-messages';
import { resetStorageForLifecycle, selectStorageAccount } from '@/platform/storage/registry';
import type { WalletAccount } from '@/lib/wallet/types';
import { announceRpcChanged, getActiveRpcUrl, PAXEER_CONFIG } from '@/lib/constants';
import { isVirtualChainId, virtualNetwork } from '@/lib/networks';
import {
  custodyChoiceRepository,
  localIdleRepository,
  preferencesRepository,
} from '@/platform/storage/repositories';
import { clearPinFormat, markPinFormatSix, readPinFormat } from '@/platform/storage/pin-format';
import {
  authRedirectUrl,
  localRpcProvider,
  resolveWalletConfig,
  type WalletConfig,
} from './config';
import {
  IdentityError,
  IdentitySession,
  type IdentityProvider,
  type IdentityUser,
} from './identity';
import {
  createIdentityStorage,
  type IdentityStorage,
  type EmbeddedLockState,
} from './identity-store';
import {
  authorisedAccount,
  discoverInjectedWallets,
  EMBEDDED_WALLET_INFO,
  injectedWallet,
  identityStorageKey,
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

export type PinFormat = ReturnType<typeof readPinFormat>;

export type WalletStatus = 'loading' | 'signed-out' | 'connecting' | 'ready' | 'locked';

/** External-secret extension of the device vault, supplied by the vault package. */
export interface ExternalSecretVault {
  addExternalSecret(proof: VaultProof, secret: Uint8Array): Promise<void>;
  removeExternalSecret(proof: VaultProof): Promise<void>;
  unlockExternalSecret(secret: Uint8Array): Promise<void>;
}

export function requireExternalSecretVault(vault: unknown): ExternalSecretVault {
  const candidate = vault as Partial<ExternalSecretVault> | null;
  if (
    !candidate ||
    typeof candidate.addExternalSecret !== 'function' ||
    typeof candidate.removeExternalSecret !== 'function' ||
    typeof candidate.unlockExternalSecret !== 'function'
  )
    throw new WalletUnavailableError('biometric unlock is unavailable');
  return candidate as ExternalSecretVault;
}

export interface ListedAccount {
  readonly id: string;
  readonly mode: 'embedded' | 'local' | 'injected';
  readonly address: string;
  readonly name: string;
  readonly secretId: string | null;
  readonly kind: SecretKind | 'embedded' | 'injected';
  readonly path: string | null;
  readonly hidden: boolean;
  readonly lastOfSecret: boolean;
}

function listedLocal(account: VaultAccountView): ListedAccount {
  return { ...account, id: `local:${account.id}`, mode: 'local' };
}

export interface WalletContextValue {
  readonly accounts: readonly ListedAccount[];
  readonly activeAccount: ListedAccount | null;
  switchAccount(id: string): Promise<void>;
  addDerivedAccount(secretId: string, name?: string): Promise<ListedAccount>;
  addPhraseAccount(
    input: { generate: true } | { phrase: string },
    pin?: string,
    name?: string
  ): Promise<ListedAccount>;
  addKeyAccount(privateKey: string, pin?: string, name?: string): Promise<ListedAccount>;
  renameAccount(id: string, name: string): Promise<void>;
  reorderAccounts(ids: readonly string[]): Promise<void>;
  setAccountHidden(id: string, hidden: boolean): Promise<void>;
  removeAccount(
    id: string,
    proof: VaultProof
  ): Promise<{ removedSecret: boolean; vaultEmpty: boolean }>;
  showSecret(secretId: string, proof: VaultProof): Promise<{ kind: SecretKind; value: string }>;
  replaceSecret(
    secretId: string,
    input: { phrase: string } | { privateKey: string },
    pin: string,
    confirmedLoss: boolean
  ): Promise<ListedAccount>;
  resetWithSecret(
    input: { phrase: string } | { privateKey: string },
    pin: string,
    confirmedLoss: boolean
  ): Promise<ListedAccount>;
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
  readonly pinFormat: () => PinFormat;
  readonly storedPinLength: () => Promise<number | null>;
  readonly pinAttemptsRemaining: () => Promise<number>;
  readonly checkProof: (proof: VaultProof) => Promise<void>;
  readonly devicePasskeySupport: () => Promise<boolean>;
  readonly generateLocalPhrase: (words?: 12 | 24) => Promise<string>;
  readonly createLocalWallet: (phrase: string, pin: string) => Promise<void>;
  readonly restoreLocalWallet: (
    phrase: string,
    pin: string,
    replace?: boolean,
    confirmedLoss?: boolean
  ) => Promise<void>;
  readonly importLocalKey: (
    key: string,
    pin: string,
    replace?: boolean,
    confirmedLoss?: boolean
  ) => Promise<void>;
  readonly connectLocal: () => Promise<void>;
  readonly unlockLocalPin: (pin: string) => Promise<void>;
  readonly unlockLocalPasskey: () => Promise<void>;
  readonly lockLocal: () => void;
  readonly refreshLocalState: () => Promise<void>;
  readonly setLocalIdleMinutes: (minutes: IdleMinutes) => void;
  readonly changeLocalPin: (proof: VaultProof, nextPin: string) => Promise<void>;
  readonly addLocalPasskey: (proof: VaultProof) => Promise<void>;
  readonly removeLocalPasskey: (proof: VaultProof) => Promise<void>;
  readonly localExternalSecretEnabled: boolean;
  readonly addLocalExternalSecret: (proof: VaultProof, secret: Uint8Array) => Promise<void>;
  readonly removeLocalExternalSecret: (proof: VaultProof) => Promise<void>;
  readonly unlockLocalExternalSecret: (secret: Uint8Array, expectedEpoch?: number) => Promise<void>;
  readonly showLocalPhrase: <T>(
    proof: VaultProof,
    view: (phrase: string) => T | Promise<T>
  ) => Promise<T>;
  readonly showLocalKey: <T>(
    proof: VaultProof,
    view: (key: string) => T | Promise<T>
  ) => Promise<T>;
  readonly removeLocalWallet: (proof: VaultProof) => Promise<void>;
  readonly embeddedLock: EmbeddedLockState | null;
  readonly embeddedSession: Extract<CustodySession, { kind: 'managed' | 'locked' }> | null;
  readonly setEmbeddedLock: (pin: string) => Promise<void>;
  readonly removeEmbeddedLock: (proof: VaultProof) => Promise<void>;
  readonly unlockEmbeddedPin: (pin: string) => Promise<void>;
  readonly unlockEmbeddedPasskey: () => Promise<void>;
  readonly lockEmbedded: () => void;
  readonly forgetEmbeddedSession: () => Promise<void>;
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
  readonly createIdentity?: typeof IdentitySession.create;
  readonly identityStorage?: IdentityStorage;
  readonly eventTarget?: EventTarget;
  readonly fetch?: typeof fetch;
  readonly confirm?: PaxeerProviderConfig['confirm'];
  readonly localConfirm?: Parameters<typeof createLocalWalletEngine>[1]['confirm'];
  readonly localOnLock?: () => void;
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
  const locale = preferencesRepository.read().language;
  const catalog = getMessages(locale);
  if (error instanceof VaultError) {
    const security = SECURITY_MESSAGES[locale];
    if (error.code === 'PIN_REFUSED') return security.pinRefused;
    if (error.code === 'PIN_WAITING') return security.waiting;
    if (error.code === 'SESSION_LOCKED') return security.sessionLocked;
    return security.failed;
  }
  if (error instanceof IdentityError)
    return error.code === 'email_code_rejected'
      ? catalog.onboarding.codeRejected
      : catalog.onboarding.signInFailed;
  return catalog.onboarding.walletNotConnected;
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
  createIdentity = IdentitySession.create,
  identityStorage: identityStorageProp,
  eventTarget,
  fetch: fetchImpl,
  confirm,
  localConfirm,
  localOnLock,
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

  const queryClient = useContext(QueryClientContext);
  const [identity, publishIdentity] = useState<IdentitySession | null>(null);
  const identityRef = useRef<IdentitySession | null>(null);
  const [embeddedLock, publishEmbeddedLock] = useState<EmbeddedLockState | null>(null);
  const embeddedLockRef = useRef<EmbeddedLockState | null>(null);
  const setEmbeddedLockState = useCallback((state: EmbeddedLockState | null) => {
    embeddedLockRef.current = state;
    publishEmbeddedLock(state);
  }, []);

  const [embeddedAccount, setEmbeddedAccount] = useState<ListedAccount | null>(null);
  const switchAccountRef = useRef<((id: string) => Promise<void>) | null>(null);
  const [connection, publishConnection] = useState<Connection>(LOADING);
  const [writeEpoch, setWriteEpoch] = useState(0);
  const epochRef = useRef(0);
  const adoptionRef = useRef(0);
  const bootstrappingRef = useRef(true);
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
  const localConfirmRef = useRef(localConfirm);
  localConfirmRef.current = localConfirm;
  const localOnLockRef = useRef(localOnLock);
  localOnLockRef.current = localOnLock;
  const readProviderRef = useRef(localReadProvider);
  readProviderRef.current = localReadProvider;
  const nodeRef = useRef<{ url: string; provider: ethers.JsonRpcProvider } | null>(null);
  const readNode = useCallback(() => {
    if (readProviderRef.current) return readProviderRef.current;
    const url = getActiveRpcUrl();
    if (!url.trim()) throw new WalletUnavailableError('The network is not reachable.');
    if (nodeRef.current?.url !== url) {
      nodeRef.current?.provider.destroy();
      nodeRef.current = { url, provider: localRpcProvider(url, expectedRef.current) };
    }
    return nodeRef.current.provider;
  }, []);
  const [localEngine] = useState(() => {
    const options: Parameters<typeof createLocalWalletEngine>[1] = {
      chainId: expectedChain,
      custodyChoice: () => custodyChoiceRepository.read(),
      read: async (request) => {
        try {
          return await readNode().send(
            request.method,
            request.params === undefined
              ? []
              : Array.isArray(request.params)
                ? [...request.params]
                : { ...request.params }
          );
        } catch (cause) {
          if (
            cause &&
            typeof cause === 'object' &&
            'code' in cause &&
            (cause.code === 'TIMEOUT' ||
              cause.code === 'NETWORK_ERROR' ||
              cause.code === 'SERVER_ERROR')
          ) {
            throw new WalletUnavailableError('The network is not reachable.');
          }
          throw cause;
        }
      },
      fee: () => resolveFeeOverrides(readNode()),
      confirm: (request) => {
        const approve = localConfirmRef.current ?? confirmRef.current;
        if (!approve) throw new WalletUnavailableError('wallet confirmation is unavailable');
        return approve(request);
      },
    };
    const engine = createLocalWalletEngine(local ?? {}, options);
    return {
      ...engine,
      async inspectState(): Promise<VaultState> {
        // Public account metadata is available while the kept session is being authenticated.
        const vault = createVault({
          ...options,
          store: await engine.store(),
          session: engine.session,
          passkey: { enrolPasskey, unlockPasskey },
          browser: local?.browser ?? {},
          enrollment: local?.enrollment ?? {
            rpName: 'Paxeer Wallet',
            hostname: typeof window === 'undefined' ? '' : window.location.hostname,
            displayLabel: 'Wallet on this device',
          },
          clock: engine.now,
        });
        return vault.state();
      },
    };
  });
  const pageStorage =
    identityStorageProp ?? (typeof window === 'undefined' ? undefined : window.localStorage);
  const storagePending = useRef<Promise<ReturnType<typeof createIdentityStorage>> | null>(null);
  const identityStore = useCallback(async () => {
    if (!localEngine.available || !pageStorage) return null;
    storagePending.current ??= (async () =>
      createIdentityStorage(pageStorage, {
        store: await localEngine.store(),
        vault: await localEngine.vault(),
      }))();
    return storagePending.current;
  }, [localEngine, pageStorage]);

  const getIdentity = useCallback(async (): Promise<IdentitySession> => {
    if (!config || identityProp === null)
      throw new WalletUnavailableError(resolved.error ?? 'the embedded wallet is not configured');
    const storage = await identityStore();
    if ((await storage?.state()) && localEngine.session.state === 'locked')
      throw new WalletNotReadyError('unlock embedded session');
    if (identityRef.current) return identityRef.current;
    const client =
      identityProp ?? createIdentity(config, { fetch: fetchImpl, storage: storage ?? pageStorage });
    identityRef.current = client;
    publishIdentity(client);
    return client;
  }, [
    config,
    identityProp,
    createIdentity,
    fetchImpl,
    identityStore,
    localEngine,
    pageStorage,
    resolved.error,
  ]);

  const lockEmbedded = useCallback((): void => {
    ++adoptionRef.current;
    const current = connectionRef.current;
    const client = identityRef.current;
    identityRef.current = null;
    client?.stop();
    publishIdentity(null);
    if (current.mode === 'embedded') {
      setConnection({
        ...current,
        status: current.address ? 'locked' : 'signed-out',
        identity: null,
        wallet: null,
      });
      if (current.wallet?.provider instanceof PaxeerProvider) current.wallet.provider.disconnect();
    }
    if (localEngine.session.state !== 'locked') localEngine.session.lock();
  }, [localEngine, setConnection]);

  const [localState, setLocalState] = useState<VaultState>({
    hasWallet: false,
    accounts: [],
    activeId: null,
    address: null,
    kind: null,
    hasPasskey: false,
    locked: true,
    waitSeconds: 0,
  });
  const [localIdleMinutes, publishIdleMinutes] = useState<IdleMinutes>(15);

  useEffect(() => {
    selectStorageAccount(connection.address);
  }, [connection.address]);

  const refreshLocalState = useCallback(async (): Promise<void> => {
    const vault = await localEngine.vault();
    const state = await vault.state();
    setLocalState((previous) =>
      JSON.stringify(previous) === JSON.stringify(state) ? previous : state
    );
    publishIdleMinutes(localEngine.session.idleMinutes);
    if (connectionRef.current.mode !== 'local') return;
    const selected =
      state.accounts.find((account) => account.id === state.activeId) ??
      state.accounts.find((account) => !account.hidden) ??
      state.accounts[0];
    if (!state.hasWallet || !selected) {
      setConnection(signedOut('local'));
      return;
    }
    const address = ethers.getAddress(selected.address) as Hex;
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
    if (state.activeId === null && !state.migrationError) {
      await vault.setActive(selected.id);
      setLocalState(await vault.state());
    }
    if (connectionRef.current.status === 'ready' && connectionRef.current.address === address)
      return;
    const provider = await vault.provider(selected.id);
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
    localOnLockRef.current?.();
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
    if (connectionRef.current.mode === 'local') ++adoptionRef.current;
  }, []);

  const connectLocal = useCallback(async (): Promise<void> => {
    const state = await (await localEngine.vault()).state();
    if (!state.locked && state.accounts.length) {
      await switchAccountRef.current!(
        `local:${state.activeId ?? state.accounts.find((account) => !account.hidden)?.id ?? state.accounts[0].id}`
      );
      return;
    }
    ++adoptionRef.current;
    custodyChoiceRepository.write('local');
    setConnection(signedOut('local'));
    await refreshLocalState();
  }, [localEngine, refreshLocalState, setConnection]);

  const runLocal = useCallback(
    async (
      operation: (vault: ReturnType<typeof createVault>) => Promise<void>,
      select: boolean | 'after-success' = false
    ): Promise<void> => {
      if (select === true) {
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
        if (select === 'after-success') {
          const state = await (await localEngine.vault()).state();
          if (state.activeId) await switchAccountRef.current!(`local:${state.activeId}`);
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
      void localEngine.setIdleMinutes(saved).catch(() => localEngine.session.lock());
      publishIdleMinutes(saved);
    },
    [localEngine]
  );

  const localActions = useMemo(
    () => ({
      storedPinLength: async () => (await localEngine.vault()).storedPinLength(),
      pinAttemptsRemaining: async () => (await localEngine.vault()).pinAttemptsRemaining(),
      checkProof: async (proof: VaultProof) => {
        try {
          await (await localEngine.vault()).checkProof(proof);
        } finally {
          await refreshLocalState();
        }
      },
      devicePasskeySupport: () =>
        readDevicePasskeySupport(
          local?.browser ?? {
            credentials: typeof navigator === 'undefined' ? undefined : navigator.credentials,
            PublicKeyCredential:
              typeof PublicKeyCredential === 'undefined' ? undefined : PublicKeyCredential,
          }
        ),
      generateLocalPhrase: async (words?: 12 | 24) => generatePhrase(words),
      createLocalWallet: (phrase: string, pin: string) =>
        runLocal(async (vault) => {
          await vault.create(phrase, pin);
          if (pin.length === 6) markPinFormatSix();
          else clearPinFormat();
        }, 'after-success'),
      restoreLocalWallet: (phrase: string, pin: string, replace = false, confirmedLoss = false) =>
        runLocal(async (vault) => {
          const first = !(await vault.state()).hasWallet;
          await vault.restore(phrase, pin, replace, confirmedLoss);
          if (first) {
            if (pin.length === 6) markPinFormatSix();
            else clearPinFormat();
          }
        }, 'after-success'),
      importLocalKey: (key: string, pin: string, replace = false, confirmedLoss = false) =>
        runLocal(async (vault) => {
          const first = !(await vault.state()).hasWallet;
          await vault.importKey(key, pin, replace, confirmedLoss);
          if (first) {
            if (pin.length === 6) markPinFormatSix();
            else clearPinFormat();
          }
        }, 'after-success'),
      unlockLocalPin: async (pin: string) => {
        await runLocal((vault) => vault.unlockPin(pin), true);
        const state = await (await localEngine.vault()).state();
        if (state.activeId === null && state.hasWallet) await switchAccountRef.current!('embedded');
      },
      unlockLocalPasskey: async () => {
        await runLocal((vault) => vault.unlockPasskey(), true);
        const state = await (await localEngine.vault()).state();
        if (state.activeId === null && state.hasWallet) await switchAccountRef.current!('embedded');
      },
      changeLocalPin: (proof: VaultProof, nextPin: string) =>
        runLocal(async (vault) => {
          await vault.changePin(proof, nextPin);
          if (nextPin.length === 6) markPinFormatSix();
          else clearPinFormat();
        }),
      addLocalPasskey: (proof: VaultProof) => runLocal((vault) => vault.addPasskey(proof)),
      removeLocalPasskey: (proof: VaultProof) => runLocal((vault) => vault.removePasskey(proof)),
      addLocalExternalSecret: (proof: VaultProof, secret: Uint8Array) =>
        runLocal((vault) => requireExternalSecretVault(vault).addExternalSecret(proof, secret)),
      removeLocalExternalSecret: (proof: VaultProof) =>
        runLocal((vault) => requireExternalSecretVault(vault).removeExternalSecret(proof)),
      unlockLocalExternalSecret: (secret: Uint8Array, expectedEpoch?: number) =>
        runLocal(async (vault) => {
          if (
            connectionRef.current.mode !== 'local' ||
            (expectedEpoch !== undefined &&
              (epochRef.current !== expectedEpoch || connectionRef.current.status !== 'ready'))
          )
            throw new WalletNotReadyError('unlock device wallet');
          await requireExternalSecretVault(vault).unlockExternalSecret(secret);
        }),
      showLocalPhrase: async <T,>(proof: VaultProof, view: (phrase: string) => T | Promise<T>) =>
        (await localEngine.vault()).showPhrase(proof, view),
      showLocalKey: async <T,>(proof: VaultProof, view: (key: string) => T | Promise<T>) =>
        (await localEngine.vault()).showKey(proof, view),
      removeLocalWallet: (proof: VaultProof) =>
        runLocal(async (vault) => {
          const removedAccounts = (await vault.state()).accounts;
          await vault.remove(proof);
          for (const account of removedAccounts)
            resetStorageForLifecycle('account-removal', account.address);
          if (!embeddedLockRef.current) clearPinFormat();
          localIdleRepository.remove();
          if (embeddedAccount && identityRef.current) {
            await switchAccountRef.current!('embedded');
            return;
          }
          if (connectionRef.current.mode === 'local') {
            custodyChoiceRepository.remove();
            setConnection(signedOut(null));
          }
        }),
    }),
    [localEngine, runLocal, setConnection, embeddedAccount, local?.browser, refreshLocalState]
  );

  useEffect(() => {
    const stop = localEngine.session.onLock(() => {
      localOnLockRef.current?.();
      if (embeddedLockRef.current) lockEmbedded();
      setLocalState((previous) => ({ ...previous, locked: true }));
      if (connectionRef.current.mode === 'local') {
        setConnection((previous) => ({
          ...previous,
          status: previous.address ? 'locked' : 'signed-out',
          wallet: null,
        }));
      }
    });
    const stopRestore = localEngine.session.onUnlock(() => {
      // Bootstrap adopts the restored session after identity and account state are loaded.
      if (bootstrappingRef.current) return;
      void refreshLocalState().catch(() => localEngine.session.lock());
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
        ? bindSessionBrowser(localEngine, browserWindow, browserDocument, localEngine.now)
        : undefined;
    return () => {
      stop();
      stopRestore();
      unbind?.();
      if (embeddedLockRef.current || identityProp === undefined) identityRef.current?.stop();
      identityRef.current = null;
      localEngine.release();
      nodeRef.current?.provider.destroy();
      nodeRef.current = null;
    };
  }, [
    localEngine,
    lockEmbedded,
    setConnection,
    local?.window,
    local?.document,
    identityProp,
    refreshLocalState,
  ]);

  const listEmbeddedAccount = useCallback(async (): Promise<void> => {
    if (!config || identityProp === null) return;
    const client = await getIdentity();
    const user = await client.user();
    if (!user || identityRef.current !== client) return;
    const probe = new WalletInterface(
      new WalletNetworkProvider({
        gatewayUrl: config.gatewayUrl,
        rpcUrl: config.rpcUrl,
        token: client.gatewayToken,
        chainId: config.chainId,
        fetch: fetchImpl,
      }),
      EMBEDDED_WALLET_INFO
    );
    try {
      const [address] = await probe.accounts();
      if (address && identityRef.current === client)
        setEmbeddedAccount({
          id: 'embedded',
          mode: 'embedded',
          address,
          name: user.email ?? EMBEDDED_WALLET_INFO.name,
          secretId: null,
          kind: 'embedded',
          path: null,
          hidden: false,
          lastOfSecret: true,
        });
    } finally {
      probe.dispose();
    }
  }, [config, identityProp, getIdentity, fetchImpl]);

  const connectEmbeddedCore = useCallback(async (): Promise<Hex> => {
    if (!config)
      throw new WalletUnavailableError(resolved.error ?? 'the embedded wallet is not configured');
    const identity = await getIdentity();
    const previous = connectionRef.current;
    leaveLocal();
    const adoption = ++adoptionRef.current;
    setBusy(true);
    setError(null);
    setConnection((prev) => ({ ...prev, status: 'connecting', mode: 'embedded' }));
    try {
      const wallet = new WalletInterface(
        new WalletNetworkProvider({
          gatewayUrl: config.gatewayUrl,
          rpcUrl: config.rpcUrl,
          token: async () => {
            if (
              identityRef.current !== identity ||
              (embeddedLockRef.current && localEngine.session.state === 'locked')
            )
              return null;
            const token = await identity.gatewayToken();
            return identityRef.current === identity &&
              (!embeddedLockRef.current || localEngine.session.state === 'unlocked')
              ? token
              : null;
          },
          chainId: config.chainId,
          fetch: fetchImpl,
          confirm: (request) => confirmRef.current?.(request) ?? true,
        }),
        EMBEDDED_WALLET_INFO
      );
      const [address] = await wallet.accounts();
      if (!address) throw new WalletUnavailableError('the gateway returned no wallet');
      const user = await identity.user();
      if (adoption !== adoptionRef.current || identityRef.current !== identity)
        throw new WalletNotReadyError('connect embedded wallet');
      const chain = await wallet.chainId();
      if (chain !== activeWalletChain('embedded', expectedChain))
        throw new WalletUnavailableError(
          'the embedded wallet chain differs from the configured chain'
        );
      if (adoption !== adoptionRef.current || identityRef.current !== identity)
        throw new WalletNotReadyError('connect embedded wallet');
      custodyChoiceRepository.write('embedded');
      setEmbeddedAccount({
        id: 'embedded',
        mode: 'embedded',
        address,
        name: user?.email ?? EMBEDDED_WALLET_INFO.name,
        secretId: null,
        kind: 'embedded',
        path: null,
        hidden: false,
        lastOfSecret: true,
      });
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
      if (adoption === adoptionRef.current) {
        setConnection(previous);
        if (previous.mode === 'local') {
          setConnection({ ...previous, status: 'locked', wallet: null });
          await refreshLocalState();
        }
      }
      throw cause;
    } finally {
      setBusy(false);
    }
  }, [
    config,
    getIdentity,
    fetchImpl,
    resolved.error,
    expectedChain,
    leaveLocal,
    localEngine,
    setConnection,
    refreshLocalState,
  ]);

  const switchAccount = useCallback(
    async (id: string): Promise<void> => {
      const vault = localEngine.available ? await localEngine.vault() : null;
      const state = vault ? await vault.state() : null;
      const localId = id.startsWith('local:') ? id.slice(6) : null;
      const account = localId ? state?.accounts.find((entry) => entry.id === localId) : null;
      if (localId && !account) throw new VaultError('ACCOUNT_MISSING');
      if (localId && state?.locked) throw new VaultError('SESSION_LOCKED');
      if (!localId && id !== 'embedded') throw new VaultError('ACCOUNT_MISSING');
      const previous = connectionRef.current.wallet;
      const adoption = ++adoptionRef.current;
      epochRef.current += 1;
      setWriteEpoch(epochRef.current);
      localOnLockRef.current?.();
      resetStorageForLifecycle('custody-switch');
      setBusy(true);
      setError(null);
      try {
        let address: string;
        if (account && vault) {
          const provider = await vault.provider(account.id);
          if (adoption !== adoptionRef.current || localEngine.session.state !== 'unlocked')
            throw new WalletNotReadyError('switch account');
          address = account.address;
          const epoch = epochRef.current + 1;
          const wallet: WalletInterface = localWallet(provider, {
            chainId: expectedRef.current,
            account: address as Hex,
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
            address: address as Hex,
            identity: null,
            wallet,
          });
          if (!state?.migrationError) await vault.setActive(account.id);
          custodyChoiceRepository.write('local');
        } else {
          address = await connectEmbeddedCore();
          if (vault && state?.hasWallet && !state.locked) await vault.setActive(null);
        }
        if (
          previous &&
          previous !== connectionRef.current.wallet &&
          'accountsChanged' in previous.provider
        ) {
          (previous.provider as LocalAccountProvider).accountsChanged(address);
        }
        if (vault) setLocalState(await vault.state());
        const scope = getWalletQueryScope();
        await queryClient?.invalidateQueries({
          predicate: (query) =>
            query.queryKey[0] === 'wallet' &&
            query.queryKey[1] === scope &&
            query.queryKey[3] === address.toLowerCase(),
        });
      } catch (cause) {
        setError(message(cause));
        throw cause;
      } finally {
        setBusy(false);
      }
    },
    [localEngine, connectEmbeddedCore, setConnection, queryClient]
  );
  switchAccountRef.current = switchAccount;

  const connectEmbedded = useCallback(async (): Promise<Hex> => {
    await switchAccount('embedded');
    const address = connectionRef.current.address;
    if (!address) throw new WalletNotReadyError('connect embedded wallet');
    return address;
  }, [switchAccount]);

  const accountActions = useMemo(() => {
    const localId = (id: string) => {
      if (!id.startsWith('local:')) throw new VaultError('ACCOUNT_MISSING');
      return id.slice(6);
    };
    async function add(
      operation: (vault: ReturnType<typeof createVault>) => Promise<VaultAccountView>
    ): Promise<ListedAccount> {
      let account!: VaultAccountView;
      await runLocal(async (vault) => {
        account = await operation(vault);
      }, 'after-success');
      return listedLocal(account);
    }
    return {
      addDerivedAccount: async (secretId: string, name?: string): Promise<ListedAccount> => {
        let account!: VaultAccountView;
        await runLocal(async (vault) => {
          const { activeId } = await vault.state();
          account = await vault.deriveNext(secretId, name);
          // Derivation adds a row without changing the account used by the wallet.
          await vault.setActive(activeId);
        });
        return listedLocal(account);
      },
      addPhraseAccount: (
        input: { generate: true } | { phrase: string },
        pin?: string,
        name?: string
      ) =>
        add(async (vault) => {
          if (name !== undefined && (!name.trim() || name.trim().length > 24))
            throw new VaultError('NAME_INVALID');
          if ((await vault.state()).hasWallet) return vault.addPhrase(input, name);
          if (pin === undefined) throw new VaultError('PROOF_REQUIRED');
          const phrase = 'phrase' in input ? input.phrase : generatePhrase(12);
          await vault.restore(phrase, pin);
          const state = await vault.state();
          const account = state.accounts.find((entry) => entry.id === state.activeId)!;
          if (name !== undefined) await vault.rename(account.id, name);
          if (pin.length === 6) markPinFormatSix();
          else clearPinFormat();
          return { ...account, name: name?.trim() ?? account.name };
        }),
      addKeyAccount: (key: string, pin?: string, name?: string) =>
        add(async (vault) => {
          if (name !== undefined && (!name.trim() || name.trim().length > 24))
            throw new VaultError('NAME_INVALID');
          if ((await vault.state()).hasWallet) return vault.addKey(key, name);
          if (pin === undefined) throw new VaultError('PROOF_REQUIRED');
          await vault.importKey(key, pin);
          const state = await vault.state();
          const account = state.accounts.find((entry) => entry.id === state.activeId)!;
          if (name !== undefined) await vault.rename(account.id, name);
          if (pin.length === 6) markPinFormatSix();
          else clearPinFormat();
          return { ...account, name: name?.trim() ?? account.name };
        }),
      renameAccount: (id: string, name: string) =>
        runLocal((vault) => vault.rename(localId(id), name)),
      reorderAccounts: (ids: readonly string[]) =>
        runLocal((vault) => vault.reorder(ids.map(localId))),
      setAccountHidden: (id: string, hidden: boolean) =>
        runLocal((vault) => vault.setHidden(localId(id), hidden)),
      showSecret: async (secretId: string, proof: VaultProof) =>
        (await localEngine.vault()).showSecret(secretId, proof),
      removeAccount: async (id: string, proof: VaultProof) => {
        const vault = await localEngine.vault();
        const result = await vault.removeAccount(localId(id), proof);
        resetStorageForLifecycle('account-removal');
        const state = await vault.state();
        setLocalState(state);
        if (result.vaultEmpty) {
          if (!embeddedLockRef.current) clearPinFormat();
          localIdleRepository.remove();
        }
        if (state.activeId) await switchAccountRef.current!(`local:${state.activeId}`);
        else if (embeddedAccount && identityRef.current)
          await switchAccountRef.current!('embedded');
        else {
          custodyChoiceRepository.remove();
          setConnection(signedOut(null));
        }
        return result;
      },
      replaceSecret: (
        secretId: string,
        input: { phrase: string } | { privateKey: string },
        pin: string,
        confirmedLoss: boolean
      ) => add((vault) => vault.replaceSecret(secretId, input, pin, confirmedLoss)),
      resetWithSecret: (
        input: { phrase: string } | { privateKey: string },
        pin: string,
        confirmedLoss: boolean
      ) =>
        add(async (vault) => {
          const account = await vault.resetWithSecret(input, pin, confirmedLoss);
          identityRef.current?.stop();
          identityRef.current = null;
          publishIdentity(null);
          setEmbeddedAccount(null);
          setEmbeddedLockState(null);
          if (pin.length === 6) markPinFormatSix();
          else clearPinFormat();
          return account;
        }),
    };
  }, [localEngine, runLocal, embeddedAccount, setConnection, setEmbeddedLockState]);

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
      setBusy(true);
      setError(null);
      try {
        const detail = injectedRef.current.find((candidate) => candidate.info.uuid === uuid);
        if (!detail) throw new WalletUnavailableError('the injected wallet is no longer announced');
        leaveLocal();
        setConnection((prev) => ({ ...prev, status: 'connecting', mode: 'injected' }));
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
    [adoptInjected, leaveLocal, setConnection]
  );

  useEffect(() => {
    const target = eventTarget ?? defaultTarget();
    let alive = true;
    bootstrappingRef.current = true;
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
          const state = await localEngine.inspectState();
          if (!alive) return;
          setLocalState(state);
          if (choice === 'local' && state.hasWallet)
            setConnection({ ...LOADING, mode: 'local' });
        }
        const storage = await identityStore();
        const locked = await storage?.state();
        if (!alive) return;
        setEmbeddedLockState(locked ?? null);
        if (localEngine.available) {
          const idle = localIdleRepository.read();
          await localEngine.setIdleMinutes(idle);
          publishIdleMinutes(idle);
          const state = await (await localEngine.vault()).state();
          if (!alive) return;
          setLocalState(state);
          if (choice === 'local' && state.hasWallet) {
            if (!locked) await listEmbeddedAccount();
            if (!alive) return;
            setConnection({ ...LOADING, mode: 'local' });
            await refreshLocalState();
            return;
          }
        }
        const needsUnlock = locked && localEngine.session.state === 'locked';
        if (needsUnlock) {
          if (choice === 'embedded')
            setConnection({
              chainId: activeWalletChain('embedded', expectedRef.current),
              status: 'locked',
              mode: 'embedded',
              address: ethers.getAddress(locked.address) as Hex,
              identity: null,
              wallet: null,
            });
        } else if (config && identityProp !== null) {
          await getIdentity();
        }
        if (choice === 'embedded' && needsUnlock) return;
        const identity = identityRef.current;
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
      } finally {
        if (alive) bootstrappingRef.current = false;
      }
    })();
    return () => {
      alive = false;
      adoptionRef.current += 1;
      discovery?.stop();
      injectedRef.current = [];
      setInjected([]);
    };
  }, [
    eventTarget,
    connectEmbedded,
    adoptInjected,
    localEngine,
    refreshLocalState,
    identityStore,
    listEmbeddedAccount,
    getIdentity,
    setEmbeddedLockState,
    config,
    identityProp,
  ]);

  useEffect(() => {
    if (!identity) return undefined;
    return identity.onChange((event) => {
      const provider = connectionRef.current.wallet?.provider;
      if (provider instanceof PaxeerProvider) provider.invalidateCapsSession();
      if (event !== 'SIGNED_OUT') return;
      setEmbeddedAccount(null);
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
      if (connectionRef.current.wallet !== wallet) return;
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
      setBusy(true);
      setError(null);
      try {
        const identity = await getIdentity();
        await identity.sendEmailCode(email, redirect());
      } catch (cause) {
        setError(message(cause));
        throw cause;
      } finally {
        setBusy(false);
      }
    },
    [getIdentity, redirect, resolved.error]
  );

  const verifyEmailCode = useCallback(
    async (email: string, code: string): Promise<Hex> => {
      setBusy(true);
      setError(null);
      try {
        const identity = await getIdentity();
        await identity.verifyEmailCode(email, code);
        return await connectEmbedded();
      } catch (cause) {
        setError(message(cause));
        throw cause;
      } finally {
        setBusy(false);
      }
    },
    [getIdentity, connectEmbedded, resolved.error]
  );

  const signInWithProvider = useCallback(
    async (provider: IdentityProvider): Promise<void> => {
      setBusy(true);
      setError(null);
      try {
        const identity = await getIdentity();
        await identity.signInWithProvider(provider, redirect());
      } catch (cause) {
        setError(message(cause));
        throw cause;
      } finally {
        setBusy(false);
      }
    },
    [getIdentity, redirect, resolved.error]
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
      localEngine.session.lock('sign-out');
      await localEngine.flush();
      custodyChoiceRepository.remove();
      setConnection(signedOut(null));
      setError(null);
      return;
    }
    if (current.mode === 'embedded' && embeddedLockRef.current && !identityRef.current) {
      const cause = new WalletNotReadyError('unlock before sign out');
      setError(message(cause));
      throw cause;
    }
    setConnection(signedOut(null));
    setBusy(true);
    try {
      if (current.mode === 'embedded') {
        setEmbeddedAccount(null);
        const client = identityRef.current;
        if (embeddedLockRef.current && !client)
          throw new WalletNotReadyError('unlock before sign out');
        if (client) await client.signOut();
        if (embeddedLockRef.current) {
          await (await identityStore())?.forget();
          setEmbeddedLockState(null);
        }
      }
      localEngine.session.lock('sign-out');
      await localEngine.flush();
      if (current.wallet?.provider instanceof PaxeerProvider) current.wallet.provider.disconnect();
      custodyChoiceRepository.remove();
      setError(null);
      setConnection(signedOut(null));
    } catch (cause) {
      setError(message(cause));
      throw cause;
    } finally {
      setBusy(false);
    }
  }, [localEngine, identityStore, setEmbeddedLockState, setConnection]);

  const setEmbeddedLock = useCallback(
    async (pin: string): Promise<void> => {
      const current = connectionRef.current;
      if (current.mode !== 'embedded' || current.status !== 'ready' || !current.address || !config)
        throw new WalletNotReadyError('set embedded lock');
      const storage = await identityStore();
      if (!storage) throw new WalletUnavailableError('device storage is unavailable');
      await storage.enableLock(pin, identityStorageKey(config), current.address);
      if (pin.length === 6) markPinFormatSix();
      else clearPinFormat();
      setEmbeddedLockState((await storage.state()) ?? null);
    },
    [config, identityStore, setEmbeddedLockState]
  );

  const unlockEmbedded = useCallback(
    async (proof: VaultProof): Promise<void> => {
      const storage = await identityStore();
      if (!storage || !(await storage.state()))
        throw new WalletUnavailableError('the embedded lock is not set');
      leaveLocal();
      const adoption = ++adoptionRef.current;
      try {
        await storage.unlock(proof);
        await refreshLocalState();
        if (adoption !== adoptionRef.current)
          throw new WalletNotReadyError('unlock embedded session');
        await connectEmbedded();
      } catch (cause) {
        lockEmbedded();
        throw cause;
      } finally {
        await refreshLocalState();
      }
    },
    [identityStore, leaveLocal, connectEmbedded, lockEmbedded, refreshLocalState]
  );

  const unlockEmbeddedPin = useCallback(
    (pin: string) => unlockEmbedded({ kind: 'pin', pin }),
    [unlockEmbedded]
  );
  const unlockEmbeddedPasskey = useCallback(
    () => unlockEmbedded({ kind: 'passkey' }),
    [unlockEmbedded]
  );

  const removeEmbeddedLock = useCallback(
    async (proof: VaultProof): Promise<void> => {
      const storage = await identityStore();
      if (!storage) throw new WalletUnavailableError('device storage is unavailable');
      await storage.disableLock(proof);
      if (!(await (await localEngine.vault()).state()).hasWallet) clearPinFormat();
      setEmbeddedLockState(null);
      await connectEmbedded();
    },
    [identityStore, localEngine, setEmbeddedLockState, connectEmbedded]
  );

  const forgetEmbeddedSession = useCallback(async (): Promise<void> => {
    lockEmbedded();
    await (await identityStore())?.forget();
    setEmbeddedLockState(null);
    setEmbeddedAccount(null);
    custodyChoiceRepository.remove();
    await getIdentity();
    setConnection(signedOut(null));
  }, [identityStore, lockEmbedded, setEmbeddedLockState, setConnection, getIdentity]);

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
      snapshot: {
        accounts: localState.accounts.map((entry) => ({
          address: entry.address as Address,
          chainId: expectedChain as ChainId,
        })),
        activeAccount: account,
        locked: localState.locked,
      },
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

  const embeddedSession = useMemo<Extract<
    CustodySession,
    { kind: 'managed' | 'locked' }
  > | null>(() => {
    if (connection.mode !== 'embedded' || !connection.address) return null;
    const account = {
      address: connection.address as Address,
      chainId: connection.chainId as ChainId,
    };
    if (connection.status === 'locked')
      return {
        kind: 'locked',
        requestedKind: 'managed',
        snapshot: { accounts: [account], activeAccount: account, locked: true },
        capabilities: { getReceiveAddress: async () => account.address },
      };
    if (connection.status !== 'ready' || !connection.identity) return null;
    return {
      kind: 'managed',
      identityId: connection.identity.id,
      snapshot: { accounts: [account], activeAccount: account, locked: false },
      capabilities: {
        getReceiveAddress: async () => account.address,
        submitTransfer: async (request) => {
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
        signOut,
      },
    };
  }, [connection, expectedChain, sendTransaction, signOut, lockEmbedded]);

  const accounts = useMemo<readonly ListedAccount[]>(
    () => [
      ...(embeddedAccount
        ? [embeddedAccount]
        : embeddedLock
          ? [
              {
                id: 'embedded',
                mode: 'embedded' as const,
                address: embeddedLock.address,
                name: EMBEDDED_WALLET_INFO.name,
                secretId: null,
                kind: 'embedded' as const,
                path: null,
                hidden: false,
                lastOfSecret: true,
              },
            ]
          : []),
      ...localState.accounts.map(listedLocal),
      ...(connection.mode === 'injected' && connection.address
        ? [
            {
              id: `injected:${connection.address.toLowerCase()}`,
              mode: 'injected' as const,
              address: connection.address,
              name: connection.wallet?.info?.name ?? 'Browser wallet',
              secretId: null,
              kind: 'injected' as const,
              path: null,
              hidden: false,
              lastOfSecret: true,
            },
          ]
        : []),
    ],
    [
      embeddedAccount,
      embeddedLock,
      localState.accounts,
      connection.mode,
      connection.address,
      connection.wallet,
    ]
  );
  const activeAccount =
    accounts.find(
      (account) =>
        account.mode === connection.mode &&
        account.address.toLowerCase() === connection.address?.toLowerCase()
    ) ?? null;

  const value = useMemo<WalletContextValue>(
    () => ({
      accounts,
      activeAccount,
      switchAccount,
      ...accountActions,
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
      localExternalSecretEnabled:
        (localState as VaultState & { hasExternalSecret?: boolean }).hasExternalSecret === true,
      localSession,
      localIdleMinutes,
      pinFormat: readPinFormat,
      ...localActions,
      connectLocal,
      lockLocal,
      refreshLocalState,
      setLocalIdleMinutes,
      embeddedLock,
      embeddedSession,
      setEmbeddedLock,
      removeEmbeddedLock,
      unlockEmbeddedPin,
      unlockEmbeddedPasskey,
      lockEmbedded,
      forgetEmbeddedSession,
      embeddedAvailable: Boolean(config && identityProp !== null),
      configError: resolved.error
        ? getMessages(preferencesRepository.read().language).onboarding.callbackUnconfigured
        : null,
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
      accounts,
      activeAccount,
      switchAccount,
      accountActions,
      embeddedLock,
      embeddedSession,
      setEmbeddedLock,
      removeEmbeddedLock,
      unlockEmbeddedPin,
      unlockEmbeddedPasskey,
      lockEmbedded,
      forgetEmbeddedSession,
      identityProp,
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
  label: string | null,
  listed?: ListedAccount
): WalletAccount {
  return {
    id: listed?.id ?? `${mode}:${address.toLowerCase()}`,
    kind: mode === 'embedded' ? 'managed' : mode,
    address,
    name: listed?.name ?? label ?? `${address.slice(0, 6)}…${address.slice(-4)}`,
    derivationPath: listed?.path ?? '',
    accountIndex: listed?.path ? Number(listed.path.split('/').at(-1)) : 0,
  };
}

export function useWalletState(): WalletState {
  const { status, accounts: listed, activeAccount } = useWallet();
  return useMemo(() => {
    const accounts = listed.map((account) =>
      walletAccount(account.mode, account.address as Hex, account.name, account)
    );
    return {
      ready: status !== 'loading' && status !== 'connecting',
      hasWallet: accounts.length > 0,
      accounts,
      activeAccount: accounts.find((account) => account.id === activeAccount?.id) ?? null,
    };
  }, [status, listed, activeAccount]);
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

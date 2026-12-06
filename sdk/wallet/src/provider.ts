import {
  concat,
  encodeAbiParameters,
  recoverAddress,
  recoverMessageAddress,
  recoverTypedDataAddress,
  hashMessage,
  keccak256,
  toHex,
  toRlp,
} from 'viem';
import { readSequencerReceipt, waitForSequencerReceipt } from './receipt.js';
import { parseReceiptKeyResponse } from './rpc.js';
import { GatewayCapabilities, type GatewayCapability } from './capabilities.js';
import {
  ChainDisconnectedError,
  DisconnectedError,
  GatewayRefusalError,
  InvalidParamsError,
  PROVIDER_ERROR_CODES,
  ProviderRpcError,
  RpcResponseError,
  UnauthorizedError,
  UnsupportedMethodError,
  UserRejectedRequestError,
  WalletProvisionUnavailableError,
  gatewayRefusal,
  isRetriableProvisionCode,
} from './errors.js';
import type {
  ChainInfo,
  DigestConstruction,
  Eip1193Provider,
  Hex,
  ProviderEvent,
  ProviderListener,
  PublicWallet,
  RequestArguments,
  SequencerReceiptAnswer,
  SendTxResponse,
  SignDigestResponse,
  SignMessageResponse,
  SignTypedDataResponse,
  SponsoredBatchConstruction,
  TypedDataPayload,
  UintInput,
  WireDigestConstruction,
  WireEip7702Authorization,
  WireSponsoredBatch,
} from './types.js';

import { assertSendTxResponse } from './types.js';

export const PAXEER_CHAIN_ID = 125;

// Paxeer mainnet v6.12.0 upgrade plan activation height (the ledger precompile is gated on a plan applied after it).
export const LEDGER_PRECOMPILE_LOG_FLOOR: Readonly<Record<number, bigint>> = Object.freeze({
  [PAXEER_CHAIN_ID]: 37_333_101n,
});

export function ledgerLogFloor(chainId: number): bigint | undefined {
  return LEDGER_PRECOMPILE_LOG_FLOOR[chainId];
}

export type TokenSupplier = () =>
  | string
  | null
  | undefined
  | Promise<string | null | undefined>;

export interface ConfirmRequest {
  method: string;
  params: readonly unknown[];
}

export interface BindingMarkerStore {
  has(key: string): boolean;
  set(key: string): void;
}

export interface PaxeerProviderConfig {
  gatewayUrl: string;
  rpcUrl?: string;
  discoverRpc?: boolean;
  token: TokenSupplier;
  chainId?: number;
  confirm?: (request: ConfirmRequest) => boolean | Promise<boolean>;
  fetch?: typeof fetch;
  bindingMarkerStore?: BindingMarkerStore;
}

const BINDING_MARKERS_STORAGE_KEY = 'paxeer.wallet.bindingMarkers';

function createBindingMarkerStore(configured?: BindingMarkerStore): BindingMarkerStore {
  const local = new Set<string>();
  let shared = configured;
  if (!shared) {
    try {
      const storage = globalThis.sessionStorage;
      if (storage) {
        const read = (): Set<string> => {
          const keys: unknown = JSON.parse(
            storage.getItem(BINDING_MARKERS_STORAGE_KEY) ?? '[]',
          );
          if (!Array.isArray(keys) || !keys.every((key) => typeof key === 'string'))
            throw new Error('invalid wallet binding markers');
          return new Set(keys);
        };
        storage.setItem(BINDING_MARKERS_STORAGE_KEY, JSON.stringify([...read()]));
        shared = {
          has: (key) => read().has(key),
          set: (key) => {
            const keys = read();
            keys.add(key);
            storage.setItem(BINDING_MARKERS_STORAGE_KEY, JSON.stringify([...keys]));
          },
        };
      }
    } catch {
      shared = undefined;
    }
  }
  return {
    has(key) {
      if (local.has(key)) return true;
      try {
        return shared?.has(key) ?? false;
      } catch {
        shared = undefined;
        return false;
      }
    },
    set(key) {
      local.add(key);
      try {
        shared?.set(key);
      } catch {
        shared = undefined;
      }
    },
  };
}

const UNSUPPORTED_METHODS = new Set([
  'eth_signTypedData',
  'eth_signTypedData_v1',
  'eth_signTypedData_v3',
  'eth_signTransaction',
  'wallet_addEthereumChain',
]);

const SIGNING_METHODS = new Set([
  'eth_sendTransaction',
  'paxeer_sendTransactionReceipted',
  'eth_signTypedData_v4',
  'personal_sign',
  'eth_sign',
  'paxeer_submitSponsored',
]);

const QUOTE_TYPEHASH = keccak256(
  toHex(
    'Quote(uint256 chainId,address account,address sponsor,address token,uint256 maxTokenAmount,uint256 tokenAmount,uint256 deadline,uint256 quoteNonce,uint256 gasCost)',
  ),
);
const BATCH_TYPEHASH = keccak256(
  toHex('SponsoredBatch(uint256 nonce,bytes32 callsHash,bytes32 quoteDigest)'),
);

const UINT256_MAX = (1n << 256n) - 1n;
const UINT64_MAX = (1n << 64n) - 1n;
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const BYTES = /^0x(?:[0-9a-fA-F]{2})*$/;
const QUANTITY = /^0x[0-9a-fA-F]+$/;

export class BindingRefusedError extends ProviderRpcError {
  constructor(
    message: string,
    public readonly boundDid: string | null,
  ) {
    super(PROVIDER_ERROR_CODES.internal, message, {
      reason: 'binding_refused',
      bound_did: boundDid,
    });
    this.name = 'BindingRefusedError';
  }
}

interface SigningContext {
  readonly account: Hex;
  readonly chain: number;
  readonly generation: number;
  readonly token: string;
}

export interface BindingStatus {
  state: 'bound' | 'pending' | 'unbound' | null;
  code: string | null;
  retriable: boolean;
}

export class PaxeerProvider implements Eip1193Provider {
  readonly isPaxeer = true;
  private readonly gatewayUrl: string;
  protected rpcUrl: string;
  private readonly token: TokenSupplier;
  private readonly confirm?: PaxeerProviderConfig['confirm'];
  private readonly fetchImpl: typeof fetch;
  protected readonly gatewayCapabilities: GatewayCapabilities;
  private readonly bindingMarkers: BindingMarkerStore;
  private readonly listeners = new Map<ProviderEvent, Set<ProviderListener>>();
  private accounts: Hex[] = [];
  private chainId: number;
  private activeChainSelected = false;
  private connected = false;
  private rpcId = 0;
  private capsGeneration = 0;
  private accountToken: string | null = null;
  private binding: BindingStatus = { state: null, code: null, retriable: false };
  private readonly failedSends = new Map<string, string>();
  private readonly sends = new Map<string, Promise<Response>>();

  constructor(config: PaxeerProviderConfig) {
    if (!config.gatewayUrl) throw new Error('PaxeerProvider: gatewayUrl required');
    if (!config.rpcUrl && !config.discoverRpc)
      throw new Error('PaxeerProvider: rpcUrl required');
    if (typeof config.token !== 'function')
      throw new Error('PaxeerProvider: token supplier required');
    this.gatewayUrl = config.gatewayUrl.replace(/\/$/, '');
    this.rpcUrl = config.rpcUrl ?? '';
    this.token = config.token;
    this.confirm = config.confirm;
    this.chainId = config.chainId ?? PAXEER_CHAIN_ID;
    this.fetchImpl = config.fetch ?? globalThis.fetch.bind(globalThis);
    this.gatewayCapabilities = new GatewayCapabilities(this.gatewayUrl, this.fetchImpl);
    this.bindingMarkers = createBindingMarkerStore(config.bindingMarkerStore);
  }

  on(event: ProviderEvent, listener: ProviderListener): this {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(listener);
    return this;
  }

  removeListener(event: ProviderEvent, listener: ProviderListener): this {
    this.listeners.get(event)?.delete(listener);
    return this;
  }

  isConnected(): boolean {
    return this.connected;
  }

  bindingStatus(): BindingStatus {
    return { ...this.binding };
  }

  invalidateCapsSession(): void {
    this.capsGeneration += 1;
    for (const [intent, key] of this.failedSends) {
      if (!this.retainSendKey(key)) this.failedSends.delete(intent);
    }
    this.emit('message', { type: 'wallet_caps_invalidated' });
  }

  protected retainSendKey(key: string): boolean {
    return this.sends.has(key);
  }

  protected readSendCapabilities(token: string): Promise<ReadonlySet<GatewayCapability>> {
    return this.gatewayCapabilities.read(token);
  }

  protected async fetchSend(
    url: string,
    init: RequestInit,
    key: string,
    _capabilities: ReadonlySet<GatewayCapability>,
  ): Promise<Response> {
    let request = this.sends.get(key);
    if (!request) {
      request = this.fetchImpl(url, init);
      this.sends.set(key, request);
    }
    let response: Response;
    try {
      response = await request;
    } catch (error) {
      this.sends.delete(key);
      throw error;
    }
    const body: unknown = await response.clone().json().catch(() => null);
    if (response.status !== 202 && !(isRecord(body) && body.must_not_resubmit === true))
      this.sends.delete(key);
    return response.clone();
  }

  protected acceptSendResponse(
    _response: Response,
    _body: unknown,
    _capabilities: ReadonlySet<GatewayCapability>,
  ): void {}

  protected switchActiveChain(chainId: number, rpcUrl: string): void {
    const chainChanged = chainId !== this.chainId;
    this.chainId = chainId;
    this.rpcUrl = rpcUrl;
    this.activeChainSelected = true;
    this.invalidateCapsSession();
    if (chainChanged) this.emit('chainChanged', toQuantity(BigInt(chainId)));
  }

  protected acceptGatewayChain(chain: ChainInfo): void {
    if (!this.rpcUrl) this.rpcUrl = chain.rpc_url;
  }

  disconnect(): void {
    this.invalidateCapsSession();
    const hadAccounts = this.accounts.length > 0;
    this.accounts = [];
    this.connected = false;
    this.accountToken = null;
    this.binding = { state: null, code: null, retriable: false };
    if (hadAccounts) this.emit('accountsChanged', []);
    this.emit('disconnect', new DisconnectedError('the embedded wallet was disconnected'));
  }

  async request(args: RequestArguments): Promise<unknown> {
    if (
      !args ||
      typeof args !== 'object' ||
      typeof args.method !== 'string' ||
      args.method.length === 0
    ) {
      throw new InvalidParamsError('method', 'request requires a method name');
    }
    const method = args.method;
    let params = positional(args.params);
    if (SIGNING_METHODS.has(method)) {
      try {
        params = freezeRequest(structuredClone(params));
      } catch {
        throw new InvalidParamsError('params', 'signing parameters must be immutable data');
      }
    }
    if (UNSUPPORTED_METHODS.has(method)) throw new UnsupportedMethodError(method);
    const context = SIGNING_METHODS.has(method)
      ? await this.captureSigningContext()
      : undefined;
    if (context && this.confirm) {
      const approved = await this.confirm({ method, params });
      if (!approved) throw new UserRejectedRequestError();
    }
    if (context) await this.assertSigningContext(context);
    switch (method) {
      case 'pax_sequencerReceipt': {
        if (typeof params[0] !== 'string' || params.length !== 1)
          throw new InvalidParamsError('hash', 'one transaction hash required');
        return readSequencerReceipt(this.proxy.bind(this), params[0]);
      }
      case 'eth_requestAccounts':
        return this.requestAccounts();
      case 'eth_accounts':
        return [...this.accounts];
      case 'paxeer_submitSponsored':
        return this.sponsoredGateway(params, false, context!);
      case 'paxeer_sponsoredStatus':
        return this.paxeer_sponsoredStatus(params);
      case 'eth_chainId':
        return toQuantity(BigInt(this.chainId));
      case 'net_version':
        return String(this.chainId);
      case 'wallet_switchEthereumChain':
        return this.switchChain(params);
      case 'eth_sendTransaction':
        return this.sendTransaction(params, context!);
      case 'paxeer_sendTransactionReceipted':
        return this.paxeer_sendTransactionReceipted(params, context!);
      case 'eth_signTypedData_v4':
        return this.signTypedData(params, context!);
      case 'personal_sign':
        return this.personalSign(params, context!);
      case 'eth_sign':
        return this.ethSign(params, context!);
      default:
        if (method.startsWith('paxeer_')) throw new UnsupportedMethodError(method);
        return this.proxy(method, args.params);
    }
  }

  private async requestAccounts(): Promise<Hex[]> {
    const generation = this.capsGeneration;
    const sessionToken = await this.token();
    if (!sessionToken) throw new UnauthorizedError('no_token', 'no signed-in session');
    let me: { wallet: PublicWallet; chain: ChainInfo } | null;
    try {
      me = await this.gateway<{ wallet: PublicWallet; chain: ChainInfo }>(
        'GET',
        '/v1/wallet/me',
        undefined,
        sessionToken,
      );
    } catch (error) {
      if (!(error instanceof ProviderRpcError) || !isNoWallet(error)) throw error;
      me = null;
    }
    let address: Hex;
    let chainId = this.chainId;
    let binding: BindingStatus;
    if (me) {
      this.acceptGatewayChain(me.chain);
      address = me.wallet.address;
      if (!this.activeChainSelected) chainId = me.chain.id;
      binding = { state: walletBindingState(me.wallet), code: null, retriable: false };
      const markerKey = JSON.stringify([this.gatewayUrl, address.toLowerCase()]);
      if (needsBinding(me.wallet) && !this.bindingMarkers.has(markerKey)) {
        try {
          const wallet = await this.completeBinding(sessionToken);
          binding.state = walletBindingState(wallet);
          if (needsBinding(wallet)) this.bindingMarkers.set(markerKey);
        } catch (error) {
          if (error instanceof GatewayRefusalError && error.status >= 500) {
            binding.code = provisionGatewayCode(error);
            binding.retriable = isRetriableProvisionCode(binding.code);
          } else if (error instanceof DisconnectedError) {
            binding.code = 'unreachable';
            binding.retriable = true;
          } else {
            throw error;
          }
        }
      }
    } else {
      let provisioned: { wallet: PublicWallet };
      try {
        provisioned = await this.gateway<{ wallet: PublicWallet }>(
          'POST',
          '/v1/wallet/provision',
          undefined,
          sessionToken,
        );
      } catch (error) {
        if (error instanceof GatewayRefusalError && error.status >= 500)
          throw new WalletProvisionUnavailableError(
            provisionGatewayCode(error),
            error.status,
            error.message,
          );
        throw error;
      }
      this.validateProvisionedWallet(provisioned.wallet);
      if (!this.rpcUrl) {
        const discovered = await this.gateway<{ chain: ChainInfo }>(
          'GET',
          '/v1/wallet/me',
          undefined,
          sessionToken,
        );
        this.acceptGatewayChain(discovered.chain);
      }
      address = provisioned.wallet.address;
      if (!this.activeChainSelected) chainId = provisioned.wallet.chain_id;
      binding = {
        state: walletBindingState(provisioned.wallet),
        code: null,
        retriable: false,
      };
    }
    if (!ADDRESS.test(address))
      throw new InvalidParamsError(
        'wallet.address',
        'the gateway returned an invalid address',
      );
    const currentToken = await this.token();
    if (sessionToken !== currentToken || generation !== this.capsGeneration)
      throw new UnauthorizedError('session_changed', 'the wallet session changed');
    const wasConnected = this.connected;
    const accountsChanged =
      this.accounts.length !== 1 || this.accounts[0]?.toLowerCase() !== address.toLowerCase();
    const chainChanged = chainId !== this.chainId;
    if (accountsChanged || chainChanged || this.accountToken !== sessionToken)
      this.invalidateCapsSession();
    this.accountToken = sessionToken;
    this.accounts = [address];
    this.chainId = chainId;
    this.connected = true;
    this.binding = binding;
    if (!wasConnected) this.emit('connect', { chainId: toQuantity(BigInt(chainId)) });
    if (chainChanged) this.emit('chainChanged', toQuantity(BigInt(chainId)));
    if (accountsChanged) this.emit('accountsChanged', [...this.accounts]);
    return [...this.accounts];
  }

  private async completeBinding(sessionToken: string): Promise<PublicWallet> {
    try {
      const provisioned = await this.gateway<{ wallet: PublicWallet }>(
        'POST',
        '/v1/wallet/provision',
        undefined,
        sessionToken,
      );
      this.validateProvisionedWallet(provisioned.wallet);
      return provisioned.wallet;
    } catch (error) {
      if (error instanceof ProviderRpcError && isBindingRefused(error)) {
        const body = (error.data as { body: Record<string, unknown> }).body;
        throw new BindingRefusedError(
          typeof body.message === 'string' ? body.message : 'the account binding was refused',
          typeof body.bound_did === 'string' ? body.bound_did : null,
        );
      }
      throw error;
    }
  }

  protected validateProvisionedWallet(wallet: PublicWallet): void {
    if (!wallet || typeof wallet.address !== 'string' || !ADDRESS.test(wallet.address))
      throw new InvalidParamsError(
        'wallet.address',
        'the gateway returned an invalid address',
      );
    if (!Number.isSafeInteger(wallet.chain_id) || wallet.chain_id <= 0)
      throw new InvalidParamsError(
        'wallet.chain_id',
        'the gateway returned an invalid chain',
      );
  }

  private switchChain(params: readonly unknown[]): null {
    const target = params[0];
    if (
      !isRecord(target) ||
      typeof target.chainId !== 'string' ||
      !QUANTITY.test(target.chainId)
    ) {
      throw new InvalidParamsError(
        'chainId',
        'wallet_switchEthereumChain requires a hex chainId',
      );
    }
    const requested = Number(BigInt(target.chainId));
    if (requested !== this.chainId) throw new ChainDisconnectedError(requested, this.chainId);
    return null;
  }

  private async sendTransaction(
    params: readonly unknown[],
    context: SigningContext,
  ): Promise<Hex> {
    const { account } = context;
    const tx = params[0];
    if (!isRecord(tx))
      throw new InvalidParamsError('tx', 'eth_sendTransaction requires a transaction object');
    if (tx.from !== undefined) this.requireSameAccount(tx.from, account, 'from');
    const wire: Record<string, unknown> = { chainId: context.chain };
    if (tx.to !== undefined && tx.to !== null) wire.to = addressField(tx.to, 'to');
    if (tx.data !== undefined) wire.data = bytesField(tx.data, 'data');
    else if (tx.input !== undefined) wire.data = bytesField(tx.input, 'input');
    for (const field of ['value', 'gas', 'maxFeePerGas', 'maxPriorityFeePerGas'] as const) {
      const value = tx[field] ?? (field === 'gas' ? tx.gasLimit : undefined);
      if (value !== undefined) wire[field] = uintField(value as UintInput, field).toString();
    }
    if (tx.nonce !== undefined)
      wire.nonce = safeInteger(uintField(tx.nonce as UintInput, 'nonce'), 'nonce');
    if (tx.chainId !== undefined) {
      const chainId = safeInteger(uintField(tx.chainId as UintInput, 'chainId'), 'chainId');
      if (chainId !== this.chainId) throw new ChainDisconnectedError(chainId, this.chainId);
      wire.chainId = chainId;
    }
    const intent = JSON.stringify({
      account: account.toLowerCase(),
      chainId: context.chain,
      to: typeof wire.to === 'string' ? wire.to.toLowerCase() : null,
      value: wire.value ?? '0',
      data: typeof wire.data === 'string' ? wire.data.toLowerCase() : '0x',
      nonce: wire.nonce ?? null,
    });
    const key = this.failedSends.get(intent) ?? globalThis.crypto.randomUUID();
    this.failedSends.set(intent, key);
    let response: SendTxResponse;
    try {
      response = await this.signingGateway<SendTxResponse>(
        context,
        '/v1/wallet/send',
        {
          tx: wire,
        },
        key,
      );
      assertSendTxResponse(response, { chainId: context.chain, account });
    } catch (error) {
      if (
        context.generation === this.capsGeneration &&
        context.account === this.accounts[0] &&
        context.token === this.accountToken
      )
        this.failedSends.set(intent, key);
      if (error instanceof ProviderRpcError) throw error;
      throw new InvalidParamsError('response', (error as Error).message);
    }
    if (this.failedSends.get(intent) === key && !this.retainSendKey(key))
      this.failedSends.delete(intent);
    return response.tx_hash;
  }

  private async paxeer_sendTransactionReceipted(
    params: readonly unknown[],
    context: SigningContext,
  ): Promise<SequencerReceiptAnswer> {
    const hash = await this.sendTransaction(params, context);
    const receipt = await waitForSequencerReceipt(this.proxy.bind(this), hash, {
      rung: 'receipted',
    });
    await this.assertSigningContext(context);
    return receipt;
  }

  private async signTypedData(
    params: readonly unknown[],
    context: SigningContext,
  ): Promise<Hex> {
    const { account } = context;
    this.requireSameAccount(params[0], account, 'address');
    const raw = params[1];
    let parsed: unknown = raw;
    if (typeof raw === 'string') {
      try {
        parsed = JSON.parse(raw);
      } catch {
        throw new InvalidParamsError('typedData', 'typed data is not valid JSON');
      }
    }
    if (
      !isRecord(parsed) ||
      !isRecord(parsed.types) ||
      typeof parsed.primaryType !== 'string' ||
      parsed.primaryType.length === 0 ||
      !isRecord(parsed.message) ||
      (parsed.domain !== undefined && !isRecord(parsed.domain))
    ) {
      throw new InvalidParamsError(
        'typedData',
        'typed data requires types, primaryType and message',
      );
    }
    if (isRecord(parsed.domain) && parsed.domain.chainId !== undefined) {
      const chainId = safeInteger(
        uintField(parsed.domain.chainId as UintInput, 'domain.chainId'),
        'domain.chainId',
      );
      if (chainId !== this.chainId) throw new ChainDisconnectedError(chainId, this.chainId);
    }
    const typedData = parsed as unknown as TypedDataPayload;
    const response = await this.signingGateway<SignTypedDataResponse>(
      context,
      '/v1/wallet/sign-typed-data',
      { typedData },
    );
    const signature = signatureField(response.signature);
    this.requireSameAccount(response.address, account, 'response.address');
    this.requireSameAccount(
      await recoverTypedDataAddress({ ...typedData, signature } as Parameters<
        typeof recoverTypedDataAddress
      >[0]),
      account,
      'signature',
    );
    await this.assertSigningContext(context);
    return signature;
  }

  private async personalSign(
    params: readonly unknown[],
    context: SigningContext,
  ): Promise<Hex> {
    const { account } = context;
    const [first, second] = params;
    if (typeof first !== 'string')
      throw new InvalidParamsError('message', 'personal_sign requires a message');
    this.requireSameAccount(second, account, 'address');
    const message = decodeMessage(first);
    const response = await this.signingGateway<SignMessageResponse>(
      context,
      '/v1/wallet/sign-message',
      {
        message,
      },
    );
    const signature = signatureField(response.signature);
    this.requireSameAccount(response.address, account, 'response.address');
    this.requireSameAccount(
      await recoverMessageAddress({ message, signature }),
      account,
      'signature',
    );
    await this.assertSigningContext(context);
    return signature;
  }

  private async paxeer_sponsoredStatus(
    params: readonly unknown[],
  ): Promise<Record<string, unknown> & { rung: SequencerReceiptAnswer['rung'] | null }> {
    const answer = await this.sponsoredGateway(params, true);
    if (
      !isRecord(answer) ||
      (answer.tx_hash !== null && typeof answer.tx_hash !== 'string')
    ) {
      throw new InvalidParamsError('tx_hash', 'gateway returned an invalid sponsored status');
    }
    const receipt =
      answer.tx_hash === null
        ? null
        : await readSequencerReceipt(this.proxy.bind(this), answer.tx_hash);
    return { ...answer, rung: receipt === null ? null : receipt.rung };
  }

  private async sponsoredGateway(
    params: readonly unknown[],
    readOnly: boolean,
    captured?: SigningContext,
  ): Promise<unknown> {
    const context = captured ?? (await this.captureSigningContext());
    const { account } = context;
    if (params.length !== 1 || !isRecord(params[0]))
      throw new InvalidParamsError('sponsored', 'complete sponsored construction required');
    let body: Record<string, unknown>;
    try {
      body = freezeRequest(structuredClone(params[0]));
    } catch {
      throw new InvalidParamsError('sponsored', 'immutable construction required');
    }
    this.requireSameAccount(body.account, account, 'account');
    if (readOnly) {
      exactKeys(body, ['account', 'sponsor', 'quoteNonce', 'relayerSignature'], 'status');
      addressField(body.sponsor, 'sponsor');
      uintField(body.quoteNonce as UintInput, 'quoteNonce');
      signatureField(body.relayerSignature);
    } else {
      exactKeys(
        body,
        [
          'chain_id',
          'account',
          'to',
          'data',
          'value',
          'construction',
          'account_signature',
          'relayer_signature',
          'authorization',
          'quote_decimals',
        ],
        'sponsored',
      );
      if (
        !isRecord(body.construction) ||
        body.construction.kind !== 'sponsored_batch' ||
        !isRecord(body.authorization) ||
        body.quote_decimals !== 6
      )
        throw new InvalidParamsError(
          'sponsored',
          'complete batch and authorization required',
        );
      this.wireConstruction(body.construction, account);
      this.requireChain(String(body.chain_id));
      this.requireSameAccount(body.to, account, 'to');
      signatureField(body.account_signature);
      signatureField(body.relayer_signature);
      bytesField(body.data, 'data');
      if (uintField(body.value as UintInput, 'value') !== 0n)
        throw new InvalidParamsError('value', 'sponsored adapter value must be zero');
      this.requireChain(String(body.authorization.chainId));
      addressField(body.authorization.address, 'authorization.address');
    }
    await this.assertSigningContext(context);
    const answer = await this.signingGateway<unknown>(
      context,
      readOnly ? '/v1/wallet/sponsored/status' : '/v1/wallet/sponsored/submit',
      body,
    );
    await this.assertSigningContext(context);
    return answer;
  }

  private async ethSign(params: readonly unknown[], context: SigningContext): Promise<Hex> {
    const { account } = context;
    if (params.length !== 3)
      throw new InvalidParamsError(
        'params',
        'eth_sign requires account, digest and complete construction',
      );
    const [address, digest, construction] = params;
    this.requireSameAccount(address, account, 'address');
    if (typeof digest !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(digest)) {
      throw new InvalidParamsError('digest', 'eth_sign requires a 32-byte digest');
    }
    if (!isRecord(construction)) {
      throw new UnauthorizedError(
        'missing_construction',
        'eth_sign is accepted only with a sponsored batch or EIP-7702 authorisation construction',
      );
    }
    const wire = this.wireConstruction(construction, account);
    if (
      wire.kind === 'sponsored_batch' &&
      BigInt(wire.quote.deadline) <= BigInt(Math.floor(Date.now() / 1000))
    )
      throw new InvalidParamsError('deadline', 'sponsored consent has expired');
    const recomputed = constructionDigest(wire);
    if (recomputed.toLowerCase() !== digest.toLowerCase()) {
      throw new UnauthorizedError(
        'digest_mismatch',
        'the supplied digest does not match its construction',
      );
    }
    await this.assertSigningContext(context);
    const response = await this.signingGateway<SignDigestResponse>(
      context,
      '/v1/wallet/sign-digest',
      {
        construction: wire,
      },
    );
    await this.assertSigningContext(context);
    if (
      wire.kind === 'sponsored_batch' &&
      BigInt(wire.quote.deadline) <= BigInt(Math.floor(Date.now() / 1000))
    )
      throw new InvalidParamsError('deadline', 'sponsored consent has expired');
    this.requireSameAccount(response.address, account, 'response.address');
    const signature = signatureField(response.signature);
    this.requireSameAccount(
      await recoverAddress({ hash: recomputed, signature }),
      account,
      'signature',
    );
    await this.assertSigningContext(context);
    return signature;
  }

  private wireConstruction(
    construction: Record<string, unknown>,
    account: Hex,
  ): WireDigestConstruction {
    if (
      construction.kind !== 'sponsored_batch' &&
      construction.kind !== 'eip7702_authorization'
    ) {
      throw new UnauthorizedError(
        'unknown_construction',
        'eth_sign construction must be sponsored_batch or eip7702_authorization',
      );
    }
    const wire = toWireConstruction(construction as unknown as DigestConstruction);
    if (wire.kind === 'sponsored_batch')
      this.requireSameAccount(wire.account, account, 'account');
    this.requireChain(wire.chainId);
    return wire;
  }

  private async proxy(method: string, params: RequestArguments['params']): Promise<unknown> {
    if (!this.rpcUrl) await this.requestAccounts();
    if (!this.rpcUrl) throw new DisconnectedError('the wallet chain RPC is unavailable');
    this.rpcId += 1;
    let res: Response;
    try {
      res = await this.fetchImpl(this.rpcUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: this.rpcId,
          method,
          params: params ?? [],
        }),
      });
    } catch (error) {
      throw new DisconnectedError('the RPC base is unreachable', {
        cause: (error as Error).message,
      });
    }
    let payload: unknown;
    try {
      payload =
        method === 'px_getReceiptKeys'
          ? parseReceiptKeyResponse(await res.text())
          : await res.json();
    } catch {
      throw new RpcResponseError(
        -32603,
        `the RPC base returned a non-JSON response: ${res.status}`,
      );
    }
    if (!isRecord(payload))
      throw new RpcResponseError(-32603, 'the RPC base returned a malformed response');
    if (isRecord(payload.error)) {
      const code = typeof payload.error.code === 'number' ? payload.error.code : -32603;
      const message =
        typeof payload.error.message === 'string' ? payload.error.message : 'RPC error';
      throw new RpcResponseError(code, message, payload.error.data);
    }
    if (!res.ok) throw new RpcResponseError(-32603, `the RPC base failed: ${res.status}`);
    if (!('result' in payload))
      throw new RpcResponseError(-32603, 'the RPC base returned no result');
    return payload.result;
  }

  private async gateway<T>(
    method: 'GET' | 'POST',
    path: string,
    body?: unknown,
    expectedToken?: string,
    context?: SigningContext,
    idempotencyKey?: string,
  ): Promise<T> {
    const token = await this.token();
    if (!token) {
      this.dropAccounts();
      throw new UnauthorizedError('no_token', 'no signed-in session');
    }
    if (expectedToken !== undefined && token !== expectedToken)
      throw new UnauthorizedError('session_changed', 'the wallet session changed');
    if (context) this.assertSigningContextNow(context);
    const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
    let capabilities: ReadonlySet<GatewayCapability> = new Set();
    if (idempotencyKey !== undefined) {
      capabilities = await this.readSendCapabilities(token).catch(() => new Set<GatewayCapability>());
      if (context) await this.assertSigningContext(context);
      if (capabilities.has('idempotency-key')) headers['Idempotency-Key'] = idempotencyKey;
    }
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    let res: Response;
    try {
      const init: RequestInit = {
        method,
        headers,
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      };
      res = idempotencyKey === undefined
        ? await this.fetchImpl(`${this.gatewayUrl}${path}`, init)
        : await this.fetchSend(`${this.gatewayUrl}${path}`, init, idempotencyKey, capabilities);
    } catch (error) {
      if (idempotencyKey !== undefined) this.gatewayCapabilities.invalidate();
      if (error instanceof ProviderRpcError) throw error;
      if (
        error instanceof Error &&
        'code' in error &&
        (error.code === 'SESSION_CHANGED' ||
          error.code === 'NO_SESSION' ||
          error.code === 4100)
      )
        throw new UnauthorizedError('session_changed', error.message);
      throw new DisconnectedError('the wallet gateway is unreachable', {
        cause: (error as Error).message,
      });
    }
    let payload: unknown;
    try {
      payload = await res.json();
    } catch {
      payload = null;
      if (idempotencyKey !== undefined) this.gatewayCapabilities.invalidate();
    }
    if (context) await this.assertSigningContext(context);
    if (!res.ok) {
      if (idempotencyKey !== undefined) this.gatewayCapabilities.invalidate();
      if (idempotencyKey !== undefined) this.acceptSendResponse(res, payload, capabilities);
      if (res.status === 401) this.dropAccounts();
      throw gatewayRefusal(res.status, payload);
    }
    if (idempotencyKey !== undefined) this.acceptSendResponse(res, payload, capabilities);
    return payload as T;
  }

  private async captureSigningContext(): Promise<SigningContext> {
    const account = this.requireAccount();
    const generation = this.capsGeneration;
    const chain = this.chainId;
    const token = await this.token();
    if (!token || token !== this.accountToken)
      throw new UnauthorizedError(
        'session_changed',
        'reconnect the authenticated wallet session',
      );
    const context = Object.freeze({ account, generation, chain, token });
    this.assertSigningContextNow(context);
    return context;
  }

  private assertSigningContextNow(context: SigningContext): void {
    if (
      context.generation !== this.capsGeneration ||
      context.account !== this.accounts[0] ||
      context.chain !== this.chainId ||
      context.token !== this.accountToken
    )
      throw new UnauthorizedError('session_changed', 'the wallet session changed');
  }

  private async assertSigningContext(context: SigningContext): Promise<void> {
    const token = await this.token();
    this.assertSigningContextNow(context);
    if (token !== context.token)
      throw new UnauthorizedError('session_changed', 'the wallet session changed');
  }

  private async signingGateway<T>(
    context: SigningContext,
    path: string,
    body: unknown,
    idempotencyKey?: string,
  ): Promise<T> {
    await this.assertSigningContext(context);
    const response = await this.gateway<T>(
      'POST',
      path,
      body,
      context.token,
      context,
      idempotencyKey,
    );
    await this.assertSigningContext(context);
    return response;
  }

  private dropAccounts(): void {
    this.invalidateCapsSession();
    this.accountToken = null;
    if (this.accounts.length === 0) return;
    this.accounts = [];
    this.emit('accountsChanged', []);
  }

  private requireAccount(): Hex {
    const account = this.accounts[0];
    if (!account)
      throw new UnauthorizedError('not_connected', 'call eth_requestAccounts first');
    return account;
  }

  private requireSameAccount(value: unknown, account: Hex, field: string): void {
    const address = addressField(value, field);
    if (address.toLowerCase() !== account.toLowerCase()) {
      throw new UnauthorizedError(
        'account_mismatch',
        `${field} is not the connected account`,
      );
    }
  }

  private requireChain(chainId: string): void {
    const requested = Number(chainId);
    if (requested !== this.chainId) throw new ChainDisconnectedError(requested, this.chainId);
  }

  private emit(event: ProviderEvent, payload: unknown): void {
    const set = this.listeners.get(event);
    if (!set) return;
    for (const listener of [...set]) listener(payload);
  }
}

export function sponsoredBatchDigest(batch: WireSponsoredBatch): Hex {
  const quoteDigest = hashMessage({
    raw: keccak256(
      encodeAbiParameters(
        [
          { type: 'bytes32' },
          { type: 'uint256' },
          { type: 'address' },
          { type: 'address' },
          { type: 'address' },
          { type: 'uint256' },
          { type: 'uint256' },
          { type: 'uint256' },
          { type: 'uint256' },
          { type: 'uint256' },
        ],
        [
          QUOTE_TYPEHASH,
          BigInt(batch.chainId),
          batch.account,
          batch.quote.sponsor,
          batch.quote.token,
          BigInt(batch.quote.maxTokenAmount),
          BigInt(batch.quote.tokenAmount),
          BigInt(batch.quote.deadline),
          BigInt(batch.quote.quoteNonce),
          BigInt(batch.quote.gasCost),
        ],
      ),
    ),
  });
  const callsHash = keccak256(
    encodeAbiParameters(
      [
        {
          type: 'tuple[]',
          components: [
            { name: 'to', type: 'address' },
            { name: 'value', type: 'uint256' },
            { name: 'data', type: 'bytes' },
          ],
        },
      ],
      [
        batch.calls.map((call) => ({
          to: call.to,
          value: BigInt(call.value),
          data: call.data,
        })),
      ],
    ),
  );
  return hashMessage({
    raw: keccak256(
      encodeAbiParameters(
        [{ type: 'bytes32' }, { type: 'uint256' }, { type: 'bytes32' }, { type: 'bytes32' }],
        [BATCH_TYPEHASH, BigInt(batch.nonce), callsHash, quoteDigest],
      ),
    ),
  });
}

export function eip7702AuthorizationDigest(authorization: WireEip7702Authorization): Hex {
  return keccak256(
    concat([
      '0x05',
      toRlp([
        rlpInteger(BigInt(authorization.chainId)),
        authorization.address.toLowerCase() as Hex,
        rlpInteger(BigInt(authorization.nonce)),
      ]),
    ]),
  );
}

export function constructionDigest(construction: WireDigestConstruction): Hex {
  return construction.kind === 'sponsored_batch'
    ? sponsoredBatchDigest(construction)
    : eip7702AuthorizationDigest(construction);
}

export function wireSponsoredBatch(
  construction: SponsoredBatchConstruction,
): WireSponsoredBatch {
  exactKeys(
    construction as unknown as Record<string, unknown>,
    ['kind', 'chainId', 'account', 'nonce', 'calls', 'quote'],
    'construction',
  );
  if (!Array.isArray(construction.calls) || construction.calls.length === 0) {
    throw new InvalidParamsError('calls', 'a sponsored batch requires at least one call');
  }
  const quote = construction.quote;
  if (!isRecord(quote))
    throw new InvalidParamsError('quote', 'a sponsored batch requires a quote');
  exactKeys(
    quote,
    [
      'sponsor',
      'token',
      'maxTokenAmount',
      'tokenAmount',
      'deadline',
      'quoteNonce',
      'gasCost',
    ],
    'quote',
  );
  return {
    kind: 'sponsored_batch',
    chainId: uintField(construction.chainId, 'chainId').toString(),
    account: addressField(construction.account, 'account'),
    nonce: uintField(construction.nonce, 'nonce').toString(),
    calls: construction.calls.map((call, index) => {
      if (!isRecord(call))
        throw new InvalidParamsError(`calls.${index}`, 'each call must be an object');
      exactKeys(call, ['to', 'value', 'data'], `calls.${index}`);
      return {
        to: addressField(call.to, `calls.${index}.to`),
        value: uintField(call.value as UintInput, `calls.${index}.value`).toString(),
        data: bytesField(call.data, `calls.${index}.data`),
      };
    }),
    quote: {
      sponsor: addressField(quote.sponsor, 'quote.sponsor'),
      token: addressField(quote.token, 'quote.token'),
      maxTokenAmount: uintField(quote.maxTokenAmount, 'quote.maxTokenAmount').toString(),
      tokenAmount: uintField(quote.tokenAmount, 'quote.tokenAmount').toString(),
      deadline: uintField(quote.deadline, 'quote.deadline').toString(),
      quoteNonce: uintField(quote.quoteNonce, 'quote.quoteNonce').toString(),
      gasCost: uintField(quote.gasCost, 'quote.gasCost').toString(),
    },
  };
}

export function toWireConstruction(construction: DigestConstruction): WireDigestConstruction {
  if (construction.kind === 'sponsored_batch') return wireSponsoredBatch(construction);
  if (construction.kind !== 'eip7702_authorization')
    throw new InvalidParamsError('kind', 'unknown digest construction');
  exactKeys(
    construction as unknown as Record<string, unknown>,
    ['kind', 'chainId', 'address', 'nonce'],
    'construction',
  );
  const nonce = uintField(construction.nonce, 'nonce');
  if (nonce >= UINT64_MAX)
    throw new InvalidParamsError('nonce', 'authorisation nonce exceeds 2^64 - 2');
  return {
    kind: 'eip7702_authorization',
    chainId: uintField(construction.chainId, 'chainId').toString(),
    address: addressField(construction.address, 'address'),
    nonce: nonce.toString(),
  };
}

function rlpInteger(value: bigint): Hex {
  if (value === 0n) return '0x';
  const body = value.toString(16);
  return `0x${body.length % 2 === 0 ? body : `0${body}`}`;
}

function toQuantity(value: bigint): Hex {
  return `0x${value.toString(16)}`;
}

function positional(params: RequestArguments['params']): readonly unknown[] {
  if (params === undefined) return [];
  if (Array.isArray(params)) return params;
  return [params];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function needsBinding(wallet: PublicWallet): boolean {
  const state = walletBindingState(wallet);
  return state === 'unbound' || state === 'pending';
}

function walletBindingState(wallet: PublicWallet): BindingStatus['state'] {
  const state = (wallet as { binding_state?: unknown }).binding_state;
  return state === 'bound' || state === 'pending' || state === 'unbound' ? state : null;
}

function provisionGatewayCode(error: GatewayRefusalError): string {
  return isRecord(error.body) && typeof error.body.error === 'string' ? error.body.error : '';
}

function isBindingRefused(error: ProviderRpcError): boolean {
  return (
    isRecord(error.data) &&
    error.data.status === 409 &&
    isRecord(error.data.body) &&
    error.data.body.error === 'binding_refused'
  );
}

function isNoWallet(error: ProviderRpcError): boolean {
  return (
    isRecord(error.data) && error.data.reason === 'no_wallet' && error.data.status === 404
  );
}

function addressField(value: unknown, field: string): Hex {
  if (typeof value !== 'string' || !ADDRESS.test(value)) {
    throw new InvalidParamsError(field, `${field} must be a 20-byte address`);
  }
  return value as Hex;
}

function bytesField(value: unknown, field: string): Hex {
  if (typeof value !== 'string' || !BYTES.test(value)) {
    throw new InvalidParamsError(field, `${field} must be 0x-prefixed bytes`);
  }
  return value as Hex;
}

function uintField(value: UintInput | undefined, field: string): bigint {
  let parsed: bigint;
  if (typeof value === 'bigint') parsed = value;
  else if (typeof value === 'number' && Number.isSafeInteger(value)) parsed = BigInt(value);
  else if (
    typeof value === 'string' &&
    (QUANTITY.test(value) || /^(0|[1-9][0-9]*)$/.test(value))
  )
    parsed = BigInt(value);
  else throw new InvalidParamsError(field, `${field} must be an unsigned integer`);
  if (parsed < 0n || parsed > UINT256_MAX)
    throw new InvalidParamsError(field, `${field} is out of range`);
  return parsed;
}

function safeInteger(value: bigint, field: string): number {
  if (value > BigInt(Number.MAX_SAFE_INTEGER))
    throw new InvalidParamsError(field, `${field} is out of range`);
  return Number(value);
}

function decodeMessage(message: string): string {
  if (!message.startsWith('0x')) return message;
  if (!BYTES.test(message))
    throw new InvalidParamsError(
      'message',
      'personal_sign requires complete even-length hex',
    );
  const bytes = new Uint8Array((message.length - 2) / 2);
  for (let i = 0; i < bytes.length; i += 1)
    bytes[i] = Number.parseInt(message.slice(2 + i * 2, 4 + i * 2), 16);
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw new InvalidParamsError('message', 'personal_sign bytes must be UTF-8 text');
  }
}

function signatureField(value: unknown): Hex {
  if (typeof value !== 'string' || !/^0x[0-9a-fA-F]{130}$/.test(value))
    throw new InvalidParamsError('signature', 'invalid signature');
  return value.toLowerCase() as Hex;
}
function exactKeys(
  value: Record<string, unknown>,
  allowed: readonly string[],
  field: string,
): void {
  if (Object.keys(value).some((key) => !allowed.includes(key)))
    throw new InvalidParamsError(field, 'unexpected fields are not accepted');
}

function freezeRequest<T>(value: T): T {
  if (typeof value === 'object' && value !== null) {
    for (const child of Object.values(value)) freezeRequest(child);
    Object.freeze(value);
  }
  return value;
}

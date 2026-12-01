import type {
  Eip1193Provider,
  ProviderEvent,
  ProviderListener,
  RequestArguments,
} from '@paxeer/wallet';
import {
  getAddress,
  getBigInt,
  getBytes,
  getNumber,
  hexlify,
  toQuantity,
  Transaction,
  TypedDataEncoder,
  verifyMessage,
  verifyTypedData,
  type BigNumberish,
  type TransactionLike,
  type TypedDataDomain,
  type TypedDataField,
} from 'ethers';
import { signMessage, signTransaction, signTypedData, type KeyOperation } from './account';

export class LocalProviderError extends Error {
  constructor(readonly code: 4001 | 4100 | 4200 | -32602 | -32603) {
    super(String(code));
  }
}

export type WithKey = <T>(operation: KeyOperation<T>) => Promise<T>;
export type RpcRead = (args: RequestArguments) => Promise<unknown>;
export type FeeQuote =
  | { readonly maxFeePerGas: BigNumberish; readonly maxPriorityFeePerGas: BigNumberish }
  | { readonly gasPrice: BigNumberish };

export interface LocalProviderOptions {
  readonly address: string;
  readonly withKey: WithKey;
  readonly chainId: BigNumberish;
  readonly read: RpcRead;
  readonly confirm?: (request: {
    readonly method: string;
    readonly params: readonly unknown[];
  }) => boolean | Promise<boolean>;
  readonly fee: () => FeeQuote | Promise<FeeQuote>;
}

const SIGNING_METHODS = new Set(['personal_sign', 'eth_signTypedData_v4', 'eth_sendTransaction']);
const READ_METHODS = new Set([
  'web3_clientVersion',
  'web3_sha3',
  'net_version',
  'net_listening',
  'net_peerCount',
  'eth_protocolVersion',
  'eth_syncing',
  'eth_coinbase',
  'eth_mining',
  'eth_hashrate',
  'eth_gasPrice',
  'eth_maxPriorityFeePerGas',
  'eth_feeHistory',
  'eth_blobBaseFee',
  'eth_blockNumber',
  'eth_getBalance',
  'eth_getStorageAt',
  'eth_getTransactionCount',
  'eth_getBlockTransactionCountByHash',
  'eth_getBlockTransactionCountByNumber',
  'eth_getUncleCountByBlockHash',
  'eth_getUncleCountByBlockNumber',
  'eth_getCode',
  'eth_call',
  'eth_estimateGas',
  'eth_createAccessList',
  'eth_getBlockByHash',
  'eth_getBlockByNumber',
  'eth_getTransactionByHash',
  'eth_getTransactionByBlockHashAndIndex',
  'eth_getTransactionByBlockNumberAndIndex',
  'eth_getTransactionReceipt',
  'eth_getBlockReceipts',
  'eth_getUncleByBlockHashAndIndex',
  'eth_getUncleByBlockNumberAndIndex',
  'eth_getLogs',
  'eth_getProof',
]);
const TRANSACTION_FIELDS = new Set([
  'from',
  'to',
  'data',
  'value',
  'gas',
  'gasLimit',
  'maxFeePerGas',
  'maxPriorityFeePerGas',
  'nonce',
  'chainId',
]);

function invalid(): never {
  throw new LocalProviderError(-32602);
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return invalid();
  return value as Record<string, unknown>;
}

function uint(value: unknown): bigint {
  if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'bigint') {
    return invalid();
  }
  const number = getBigInt(value);
  if (number < 0n) return invalid();
  return number;
}

function freeze(value: unknown): void {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
}

export function createLocalProvider(options: LocalProviderOptions): Eip1193Provider {
  let address: string;
  let chainId: bigint;
  try {
    address = getAddress(options.address);
    chainId = uint(options.chainId);
    if (chainId === 0n) return invalid();
  } catch {
    throw new LocalProviderError(-32602);
  }
  const { withKey, read, confirm, fee } = options;
  const listeners = new Map<ProviderEvent, Set<ProviderListener>>();

  function assertSender(value: unknown): void {
    if (typeof value !== 'string' || getAddress(value) !== address) invalid();
  }

  async function approve(method: string, params: readonly unknown[]): Promise<void> {
    try {
      if (!confirm || (await confirm({ method, params })) !== true) {
        throw new LocalProviderError(4001);
      }
    } catch {
      throw new LocalProviderError(4001);
    }
  }

  async function useKey(operation: (key: Uint8Array) => string): Promise<string> {
    try {
      return await withKey((key) => {
        try {
          return operation(key);
        } finally {
          key.fill(0);
        }
      });
    } catch {
      throw new LocalProviderError(4100);
    }
  }

  async function sendTransaction(params: readonly unknown[]): Promise<unknown> {
    if (params.length !== 1) invalid();
    const tx = record(params[0]);
    for (const field of Reflect.ownKeys(tx)) {
      if (typeof field !== 'string' || !TRANSACTION_FIELDS.has(field)) invalid();
    }
    if (tx.from !== undefined) assertSender(tx.from);
    if (tx.chainId !== undefined && uint(tx.chainId) !== chainId) invalid();
    if (tx.gas !== undefined && tx.gasLimit !== undefined) invalid();
    const request: TransactionLike = { chainId };
    if (tx.to !== undefined && tx.to !== null) {
      if (typeof tx.to !== 'string') invalid();
      request.to = getAddress(tx.to);
    }
    if (tx.data !== undefined) {
      if (typeof tx.data !== 'string') invalid();
      request.data = hexlify(getBytes(tx.data));
    }
    if (tx.value !== undefined) request.value = uint(tx.value);
    if (tx.nonce !== undefined) request.nonce = getNumber(uint(tx.nonce));
    if (tx.gas !== undefined || tx.gasLimit !== undefined) {
      request.gasLimit = uint(tx.gas ?? tx.gasLimit);
    }
    if (tx.maxFeePerGas !== undefined) request.maxFeePerGas = uint(tx.maxFeePerGas);
    if (tx.maxPriorityFeePerGas !== undefined) {
      request.maxPriorityFeePerGas = uint(tx.maxPriorityFeePerGas);
    }
    await approve('eth_sendTransaction', params);
    if (request.nonce === undefined) {
      request.nonce = getNumber(
        uint(
          await read({
            method: 'eth_getTransactionCount',
            params: [address, 'pending'],
          })
        )
      );
    }
    if (request.gasLimit === undefined) {
      const estimate: Record<string, unknown> = { from: address };
      for (const field of [
        'to',
        'data',
        'value',
        'maxFeePerGas',
        'maxPriorityFeePerGas',
      ] as const) {
        const value = request[field];
        if (value !== undefined && value !== null) {
          estimate[field] = field === 'to' || field === 'data' ? value : toQuantity(value);
        }
      }
      request.gasLimit = uint(await read({ method: 'eth_estimateGas', params: [estimate] }));
    }
    if (request.maxFeePerGas === undefined || request.maxPriorityFeePerGas === undefined) {
      const quote = await fee();
      if ('maxFeePerGas' in quote) {
        request.maxFeePerGas ??= uint(quote.maxFeePerGas);
        request.maxPriorityFeePerGas ??= uint(quote.maxPriorityFeePerGas);
      } else {
        if (request.maxFeePerGas !== undefined || request.maxPriorityFeePerGas !== undefined)
          invalid();
        request.gasPrice = uint(quote.gasPrice);
      }
    }
    request.type = request.maxFeePerGas !== undefined ? 2 : 0;
    if (request.type === 2 && uint(request.maxPriorityFeePerGas) > uint(request.maxFeePerGas))
      invalid();
    const raw = await useKey((key) => signTransaction(key, request));
    if (Transaction.from(raw).from !== address) throw new LocalProviderError(4100);
    return read({ method: 'eth_sendRawTransaction', params: [raw] });
  }

  const provider: Eip1193Provider = {
    async request(args) {
      try {
        if (!args || typeof args.method !== 'string') invalid();
        const { method } = args;
        if (method === 'eth_accounts' || method === 'eth_requestAccounts') return [address];
        if (method === 'eth_chainId') return toQuantity(chainId);
        if (!SIGNING_METHODS.has(method)) {
          if (!READ_METHODS.has(method)) throw new LocalProviderError(4200);
          return await read(args);
        }
        if (!Array.isArray(args.params)) invalid();
        const params: unknown[] = structuredClone(args.params);
        freeze(params);
        if (method === 'eth_sendTransaction') return await sendTransaction(params);
        if (params.length !== 2) invalid();
        if (method === 'personal_sign') {
          assertSender(params[1]);
          if (typeof params[0] !== 'string') invalid();
          const message = getBytes(params[0]);
          await approve(method, params);
          const signature = await useKey((key) => signMessage(key, message));
          if (verifyMessage(message, signature) !== address) throw new LocalProviderError(4100);
          return signature;
        }
        assertSender(params[0]);
        const payload = record(typeof params[1] === 'string' ? JSON.parse(params[1]) : params[1]);
        freeze(payload);
        const domain = record(payload.domain) as TypedDataDomain;
        if (domain.chainId !== undefined && uint(domain.chainId) !== chainId) invalid();
        const types: Record<string, TypedDataField[]> = {};
        for (const [name, fields] of Object.entries(record(payload.types))) {
          if (name === 'EIP712Domain') continue;
          if (
            !Array.isArray(fields) ||
            fields.some((field) => {
              const item = record(field);
              return typeof item.name !== 'string' || typeof item.type !== 'string';
            })
          )
            invalid();
          Object.defineProperty(types, name, { value: fields, enumerable: true });
        }
        const value = record(payload.message);
        if (TypedDataEncoder.getPrimaryType(types) !== payload.primaryType) invalid();
        TypedDataEncoder.hash(domain, types, value);
        await approve(method, params);
        const signature = await useKey((key) => signTypedData(key, domain, types, value));
        if (verifyTypedData(domain, types, value, signature) !== address)
          throw new LocalProviderError(4100);
        return signature;
      } catch (error) {
        if (error instanceof LocalProviderError) throw error;
        throw new LocalProviderError(-32602);
      }
    },
    on(event, listener) {
      let callbacks = listeners.get(event);
      if (!callbacks) {
        callbacks = new Set();
        listeners.set(event, callbacks);
      }
      callbacks.add(listener);
      return provider;
    },
    removeListener(event, listener) {
      listeners.get(event)?.delete(listener);
      return provider;
    },
  };
  return provider;
}

export interface SwapStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface SwapTransaction {
  to?: `0x${string}`;
  value?: bigint;
  data?: `0x${string}`;
  gas?: bigint;
  maxFeePerGas?: bigint;
  maxPriorityFeePerGas?: bigint;
  nonce?: number;
  chainId?: number;
}

export type ReviewedRequest =
  | {
      readonly kind: 'transaction';
      readonly account: string;
      readonly transaction: SwapTransaction;
    }
  | { readonly kind: 'message'; readonly account: string; readonly message: string };

export interface SwapPorts {
  readonly chain: { readonly rpcUrl: string };
  readonly storage: () => SwapStorage | null;
  readonly metadataCache: {
    get<T>(key: string, ttlMs: number): T | null;
    set<T>(key: string, value: T): void;
  };
  readonly rewriteLogoUrl: (url: string | null | undefined) => string | undefined;
}

let ports: Readonly<Partial<SwapPorts>> = {};
export let RPC_URL = '';

export function configureSwapPorts(value: Partial<SwapPorts>): void {
  ports = Object.freeze({
    ...ports,
    ...value,
    ...(value.chain ? { chain: Object.freeze({ ...value.chain }) } : {}),
  });
  if (value.chain) RPC_URL = value.chain.rpcUrl;
}

export function getSwapPort<K extends keyof SwapPorts>(key: K): SwapPorts[K] {
  const port = ports[key];
  if (!port) throw new Error(`Configure the swap ${key} port before using wallet services`);
  return port;
}

import { PaxeerProvider, type ConfirmRequest } from './provider.js';
import {
  ChainDisconnectedError,
  GatewayRefusalError,
  ProviderRpcError,
  UnauthorizedError,
  GATEWAY_REFUSAL_REASONS,
  gatewayReason,
  gatewayRefusalMessage,
  gatewayRetryable,
  type GatewayRefusalReason,
} from './errors.js';
import type { GatewayCapability } from './capabilities.js';
import { OwnerClient } from './owner.js';
import type { ChainInfo, PublicWallet, RequestArguments } from './types.js';

export * from './provider.js';

export const GATEWAY_CODES = [
  ...GATEWAY_REFUSAL_REASONS,
  'custody_authority_unavailable',
] as const;

export type GatewayCode = GatewayRefusalReason | 'custody_authority_unavailable';

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function providerReason(status: number, body: unknown): GatewayCode {
  const reason = gatewayReason(status, body);
  if (reason !== 'gateway_error') return reason;
  const data = record(body);
  if (
    [data.error, data.legacy_code, data.code, record(data.error).code].includes(
      'custody_authority_unavailable',
    )
  )
    return 'custody_authority_unavailable';
  return reason;
}

export class GatewayProviderError extends Error {
  readonly retryable: boolean;
  readonly scope?: 'client' | 'account';
  readonly retry_after_seconds?: number;
  readonly replication_pending?: boolean;

  constructor(
    readonly code: GatewayCode,
    readonly status: number,
    body?: unknown,
  ) {
    super(
      code === 'custody_authority_unavailable'
        ? 'The wallet service could not complete this request.'
        : gatewayRefusalMessage(code, body),
    );
    this.name = 'GatewayProviderError';
    const data = record(body);
    this.retryable =
      code === 'custody_authority_unavailable'
        ? status >= 500 && data.must_not_resubmit !== true
        : gatewayRetryable(code, status, body);
    if (typeof data.replication_pending === 'boolean')
      this.replication_pending = data.replication_pending;
    if (data.scope === 'client' || data.scope === 'account') this.scope = data.scope;
    if (
      typeof data.retry_after_seconds === 'number' &&
      Number.isFinite(data.retry_after_seconds) &&
      data.retry_after_seconds >= 0
    )
      this.retry_after_seconds = data.retry_after_seconds;
  }
}

export interface GatewayPendingOutcome {
  readonly status: 'pending';
  readonly code: GatewayCode;
  readonly retryable: false;
  readonly must_not_resubmit: true;
  readonly tx_hash?: string;
  readonly outcome_url?: string;
}

class PendingOutcome extends ProviderRpcError {
  constructor(readonly outcome: GatewayPendingOutcome) {
    super(-32002, 'The transaction outcome is pending.');
  }
}

export interface GatewayProviderOptions {
  gatewayUrl: string;
  chainId: number;
  getAccessToken: () => Promise<string | null>;
  confirm: (request: ConfirmRequest) => boolean | Promise<boolean>;
  fetch?: typeof fetch;
}

export class GatewayProvider extends PaxeerProvider {
  private readonly expectedChainId: number;

  constructor(options: GatewayProviderOptions) {
    if (!Number.isSafeInteger(options.chainId) || options.chainId <= 0)
      throw new Error('GatewayProvider: a positive chainId is required');
    if (typeof options.confirm !== 'function')
      throw new Error('GatewayProvider: confirmation is required');
    const gatewayUrl = options.gatewayUrl.replace(/\/+$/, '');
    super({
      gatewayUrl,
      discoverRpc: true,
      chainId: options.chainId,
      token: options.getAccessToken,
      confirm: options.confirm,
      ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
    });
    this.expectedChainId = options.chainId;
  }

  protected override acceptSendResponse(
    response: Response,
    payload: unknown,
    capabilities: ReadonlySet<GatewayCapability>,
  ): void {
    const body = record(payload);
    if (response.status !== 202 && body.must_not_resubmit !== true) return;
    // Retain every 202, including an unreadable answer: sending again is unsafe.
    throw new PendingOutcome(
      Object.freeze({
        status: 'pending',
        code: gatewayReason(202, body),
        retryable: false,
        must_not_resubmit: true,
        ...(typeof body.tx_hash === 'string' ? { tx_hash: body.tx_hash } : {}),
        ...(capabilities.has('send-outcome') && typeof body.outcome_url === 'string'
          ? { outcome_url: body.outcome_url }
          : {}),
      }),
    );
  }

  protected override validateProvisionedWallet(wallet: PublicWallet): void {
    super.validateProvisionedWallet(wallet);
    if (wallet.chain_id !== this.expectedChainId)
      throw new ChainDisconnectedError(this.expectedChainId, wallet.chain_id);
  }

  protected override acceptGatewayChain(chain: ChainInfo): void {
    if (chain.id !== this.expectedChainId)
      throw new ChainDisconnectedError(this.expectedChainId, chain.id);
    if (typeof chain.rpc_url !== 'string' || !/^https?:\/\//.test(chain.rpc_url))
      throw new GatewayProviderError('rpc_unavailable', 503);
    super.acceptGatewayChain(chain);
  }

  override async request(args: RequestArguments): Promise<unknown> {
    try {
      return await super.request(args);
    } catch (error) {
      if (error instanceof PendingOutcome) return error.outcome;
      if (error instanceof GatewayRefusalError)
        throw new GatewayProviderError(
          providerReason(error.status, error.body),
          error.status,
          error.body,
        );
      if (error instanceof UnauthorizedError && error.reason === 'no_token')
        throw new GatewayProviderError('unauthorized', 401);
      throw error;
    }
  }
}

export function createGatewayProvider(options: GatewayProviderOptions): GatewayProvider {
  return new GatewayProvider(options);
}

export interface GatewayOwnerOptions {
  gatewayUrl: string;
  getAccessToken: () => Promise<string | null>;
  fetch?: typeof fetch;
}

export function createOwnerClient(options: GatewayOwnerOptions): OwnerClient {
  return new OwnerClient({
    apiUrl: options.gatewayUrl,
    ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
    token: async () => {
      const token = await options.getAccessToken();
      if (!token) throw new GatewayProviderError('unauthorized', 401);
      return token;
    },
  });
}

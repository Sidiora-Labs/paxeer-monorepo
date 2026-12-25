export const PROVIDER_ERROR_CODES = {
  userRejectedRequest: 4001,
  unauthorized: 4100,
  unsupportedMethod: 4200,
  disconnected: 4900,
  chainDisconnected: 4901,
  invalidParams: -32602,
  internal: -32603,
} as const;

export type ProviderErrorCode =
  (typeof PROVIDER_ERROR_CODES)[keyof typeof PROVIDER_ERROR_CODES];

export class ProviderRpcError extends Error {
  constructor(
    public readonly code: number,
    message: string,
    public readonly data?: unknown,
  ) {
    super(message);
    this.name = 'ProviderRpcError';
  }
}

export class UserRejectedRequestError extends ProviderRpcError {
  constructor(message = 'the user rejected the request', data?: unknown) {
    super(PROVIDER_ERROR_CODES.userRejectedRequest, message, data);
    this.name = 'UserRejectedRequestError';
  }
}

export type UnauthorizedReason =
  | 'not_connected'
  | 'no_token'
  | 'session_changed'
  | 'account_mismatch'
  | 'missing_construction'
  | 'unknown_construction'
  | 'digest_mismatch';

export class UnauthorizedError extends ProviderRpcError {
  constructor(
    public readonly reason: UnauthorizedReason,
    message: string,
  ) {
    super(PROVIDER_ERROR_CODES.unauthorized, message, { reason });
    this.name = 'UnauthorizedError';
  }
}

export class UnsupportedMethodError extends ProviderRpcError {
  constructor(public readonly method: string) {
    super(PROVIDER_ERROR_CODES.unsupportedMethod, `method ${method} is not supported`, {
      method,
    });
    this.name = 'UnsupportedMethodError';
  }
}

export class DisconnectedError extends ProviderRpcError {
  constructor(message = 'the provider is disconnected from all chains', data?: unknown) {
    super(PROVIDER_ERROR_CODES.disconnected, message, data);
    this.name = 'DisconnectedError';
  }
}

export class ChainDisconnectedError extends ProviderRpcError {
  constructor(
    public readonly requestedChainId: number,
    public readonly connectedChainId: number,
  ) {
    super(
      PROVIDER_ERROR_CODES.chainDisconnected,
      `the provider is connected to chain ${connectedChainId}, not ${requestedChainId}`,
      { requestedChainId, connectedChainId },
    );
    this.name = 'ChainDisconnectedError';
  }
}

export class InvalidParamsError extends ProviderRpcError {
  constructor(
    public readonly field: string,
    message: string,
  ) {
    super(PROVIDER_ERROR_CODES.invalidParams, message, { field });
    this.name = 'InvalidParamsError';
  }
}

export const GATEWAY_REFUSAL_REASONS = [
  'unauthorized',
  'invalid_body',
  'no_wallet',
  'wallet_provision_failed',
  'sign_failed',
  'send_failed',
  'nonce_gap',
  'nonce_used',
  'nonce_conflict',
  'nonce_below_latest',
  'nonce_outstanding',
  'nonce_unresolved',
  'send_rejected',
  'policy_unavailable',
  'nonce_gap_pending',
  'send_in_progress',
  'insufficient_funds',
  'simulation_failed',
  'rate_limited',
  'rate_limited_client',
  'rate_limited_account',
  'POLICY_UNAVAILABLE',
  'broadcast_failed',
  'rpc_unavailable',
  'sequencer_receipt_unavailable',
  'outcome_unknown',
  'broadcast_outcome_unknown',
  'signing_unknown',
  'held',
  'RATE_LIMIT',
  'TX_VALUE_CAP',
  'DAILY_VALUE_CAP',
  'WALLET_DISABLED',
] as const;

export type GatewayRefusalReason =
  | (typeof GATEWAY_REFUSAL_REASONS)[number]
  | 'gateway_error';

const LEGACY_CODES: Readonly<Record<string, GatewayRefusalReason>> = {
  nonce_below_latest: 'nonce_used',
  nonce_outstanding: 'send_in_progress',
  nonce_conflict: 'nonce_gap_pending',
  nonce_unresolved: 'nonce_gap_pending',
  send_rejected: 'send_failed',
  policy_unavailable: 'POLICY_UNAVAILABLE',
};

export function gatewayReason(status: number, body: unknown): GatewayRefusalReason {
  if (status === 401) return 'unauthorized';
  const data = refusalRecord(body);
  for (const candidate of [
    data.error,
    data.legacy_code,
    data.code,
    refusalRecord(data.error).code,
    data.status,
  ]) {
    if (typeof candidate !== 'string') continue;
    if (Object.hasOwn(LEGACY_CODES, candidate)) return LEGACY_CODES[candidate]!;
    if ((GATEWAY_REFUSAL_REASONS as readonly string[]).includes(candidate))
      return candidate as GatewayRefusalReason;
  }
  return 'gateway_error';
}

function refusalRecord(body: unknown): Record<string, unknown> {
  return typeof body === 'object' && body !== null && !Array.isArray(body)
    ? (body as Record<string, unknown>)
    : {};
}

export function gatewayRetryable(
  reason: GatewayRefusalReason,
  status: number,
  body: unknown,
): boolean {
  if (status === 202 || refusalRecord(body).must_not_resubmit === true) return false;
  return (
    reason === 'unauthorized' ||
    reason === 'rate_limited' ||
    reason === 'rate_limited_client' ||
    reason === 'rate_limited_account' ||
    reason === 'POLICY_UNAVAILABLE' ||
    reason === 'rpc_unavailable' ||
    (['send_failed', 'broadcast_failed', 'sign_failed'].includes(reason) && status >= 500)
  );
}

export function gatewayRefusalMessage(
  reason: GatewayRefusalReason,
  body: unknown,
): string {
  switch (reason) {
    case 'unauthorized':
      return 'Sign in again to continue.';
    case 'TX_VALUE_CAP':
      return 'This transaction exceeds the wallet limit.';
    case 'DAILY_VALUE_CAP':
      return 'This transaction exceeds the daily wallet limit.';
    case 'RATE_LIMIT':
      return 'The wallet has reached its transaction limit.';
    case 'WALLET_DISABLED':
      return 'This wallet is disabled.';
    case 'rate_limited':
    case 'rate_limited_client':
    case 'rate_limited_account':
      return 'Wait a moment before trying again.';
    case 'insufficient_funds':
      return 'This account has insufficient funds.';
    case 'simulation_failed':
    case 'send_failed': {
      const data = refusalRecord(body);
      const reason =
        data.revert_reason ?? refusalRecord(data.simulation).revert_reason ?? data.detail;
      return typeof reason === 'string' ? reason : 'The transaction was rejected.';
    }
    case 'send_in_progress':
    case 'nonce_gap':
    case 'nonce_used':
    case 'nonce_gap_pending':
      return 'Another transaction from this account is still settling.';
    case 'POLICY_UNAVAILABLE':
    case 'broadcast_failed':
    case 'sign_failed':
    case 'rpc_unavailable':
      return 'The wallet service could not complete this request.';
    default:
      return 'The wallet service refused this request.';
  }
}

export class GatewayRefusalError extends ProviderRpcError {
  public readonly retryable: boolean;
  constructor(
    public readonly reason: GatewayRefusalReason,
    public readonly status: number,
    message: string,
    public readonly body: unknown,
  ) {
    super(gatewayCode(status), message, { reason, status, body });
    this.name = 'GatewayRefusalError';
    this.retryable = gatewayRetryable(reason, status, body);
  }
}

export class NonceGapError extends GatewayRefusalError {
  constructor(
    public readonly expected_nonce: number,
    public readonly supplied_nonce: number,
    message: string,
    body: unknown,
  ) {
    super('nonce_gap', 409, message, body);
    this.name = 'NonceGapError';
  }
}

export class NonceUsedError extends GatewayRefusalError {
  constructor(
    public readonly expected_nonce: number,
    message: string,
    body: unknown,
  ) {
    super('nonce_used', 409, message, body);
    this.name = 'NonceUsedError';
  }
}

export function isRetriableProvisionCode(code: string): boolean {
  return (
    code === 'provision_in_progress' ||
    code === 'gas_station_unavailable' ||
    code === 'attestor_unavailable' ||
    code === 'custody_inventory_pending' ||
    code === 'custody_authority_unavailable'
  );
}

export class WalletProvisionUnavailableError extends ProviderRpcError {
  public readonly retriable: boolean;

  constructor(
    public readonly gatewayCode: string,
    public readonly status: number,
    message = 'wallet provision is unavailable',
  ) {
    const retriable = isRetriableProvisionCode(gatewayCode);
    super(PROVIDER_ERROR_CODES.disconnected, message, { gatewayCode, status, retriable });
    this.name = 'WalletProvisionUnavailableError';
    this.retriable = retriable;
  }
}

export class RpcResponseError extends ProviderRpcError {
  constructor(code: number, message: string, data?: unknown) {
    super(code, message, data);
    this.name = 'RpcResponseError';
  }
}

function gatewayCode(status: number): number {
  if (status === 401 || status === 403 || status === 404)
    return PROVIDER_ERROR_CODES.unauthorized;
  if (status === 400) return PROVIDER_ERROR_CODES.invalidParams;
  return PROVIDER_ERROR_CODES.internal;
}

export function gatewayRefusal(status: number, body: unknown): GatewayRefusalError {
  const record = refusalRecord(body);
  const reason = gatewayReason(status, body);
  const message =
    reason !== 'gateway_error' && typeof record.message === 'string'
      ? record.message
      : reason !== 'gateway_error' && typeof record.detail === 'string'
        ? record.detail
        : gatewayRefusalMessage(reason, body);
  if (
    status === 409 &&
    typeof record.expected_nonce === 'number' &&
    Number.isSafeInteger(record.expected_nonce) &&
    record.expected_nonce >= 0
  ) {
    if (
      reason === 'nonce_gap' &&
      typeof record.supplied_nonce === 'number' &&
      Number.isSafeInteger(record.supplied_nonce) &&
      record.supplied_nonce >= 0
    )
      return new NonceGapError(
        record.expected_nonce,
        record.supplied_nonce,
        message,
        body,
      );
    if (reason === 'nonce_used')
      return new NonceUsedError(record.expected_nonce, message, body);
  }
  return new GatewayRefusalError(reason, status, message, body);
}

import { ConnectError, connectAddress } from './siwe.js';

export type OriginStatus = 'verified' | 'attested' | 'unverified';
export type RiskFlag = 'blocklisted' | 'lookalike_of' | 'unlimited_approval' | 'permit' |
  'set_approval_for_all' | 'contract_transfer' | 'simulation_failed';
export interface Simulation {
  ok: boolean;
  gas: string;
  revert_reason?: string;
}
export interface DappContext {
  origin: string;
  origin_status: OriginStatus;
  risk: readonly RiskFlag[];
  simulation?: Simulation;
  lookalike_of?: string;
  chain_id: number;
  expires_at: string;
}
export interface DappRequest extends DappContext {
  id: string;
  topic: string;
  method: string;
  params: unknown;
  account?: string;
}

// Structural approval port: method and params are consumed by the shared approval host.
export interface DappApprovalRequest extends DappContext {
  id: string;
  topic: string;
  method: string;
  params: readonly unknown[];
  account?: string;
}

export const CONNECT_METHODS = [
  'eth_sendTransaction', 'personal_sign', 'eth_signTypedData_v4',
  'wallet_switchEthereumChain', 'eth_accounts', 'eth_chainId',
] as const;
export type ConnectMethod = typeof CONNECT_METHODS[number];

export function requestAccount(request: Pick<DappRequest, 'method' | 'params' | 'account'>): string | undefined {
  const params = request.params;
  if (!Array.isArray(params)) throw new ConnectError('The dApp request parameters are invalid.', -32602);
  let account: unknown;
  if (request.method === 'eth_sendTransaction') {
    account = (params[0] as Record<string, unknown> | null)?.from;
  } else if (request.method === 'personal_sign') {
    account = params[1];
  } else if (request.method === 'eth_signTypedData_v4') {
    account = params[0];
  } else {
    return request.account === undefined ? undefined : connectAddress(request.account);
  }
  if (typeof account !== 'string') throw new ConnectError('The dApp request must name its signing account.', -32602);
  const address = connectAddress(account);
  if (request.account !== undefined && connectAddress(request.account) !== address) {
    throw new ConnectError('The dApp request names a different account.', 4001);
  }
  return address;
}

export function toApprovalRequest(request: DappRequest): DappApprovalRequest {
  if (request.chain_id !== 125 || !CONNECT_METHODS.some(method => method === request.method)) {
    throw new ConnectError('Unsupported method or chain.', 4200);
  }
  if (!Array.isArray(request.params)) throw new ConnectError('The dApp request parameters are invalid.', -32602);
  if (!Array.isArray(request.risk) || typeof request.origin !== 'string' || !request.origin ||
    !Number.isFinite(Date.parse(request.expires_at))) {
    throw new ConnectError('The dApp request context is invalid.', -32602);
  }
  if (request.risk.includes('blocklisted')) throw new ConnectError('This dApp origin is blocked.', 4001);
  if (!['verified', 'attested', 'unverified'].includes(request.origin_status)) {
    throw new ConnectError('The dApp origin status is invalid.', -32602);
  }
  const account = requestAccount(request);
  const params: unknown[] = structuredClone(request.params);
  if (request.method === 'eth_signTypedData_v4' && params[1] !== null && typeof params[1] === 'object') {
    // The shared approval parser consumes typed data as JSON text.
    params[1] = JSON.stringify(params[1]);
  }
  if (request.method === 'eth_sendTransaction') {
    const tx = params[0] as Record<string, unknown>;
    if (params.length !== 1 || !tx || typeof tx !== 'object' || Array.isArray(tx)) {
      throw new ConnectError('The transaction parameters are invalid.', -32602);
    }
    if (tx.chainId !== undefined && tx.chainId !== '0x7d' && tx.chainId !== 125) {
      throw new ConnectError('Unsupported chain.', 4200);
    }
    tx.chainId = '0x7d';
    if (!request.simulation || typeof request.simulation.ok !== 'boolean' || typeof request.simulation.gas !== 'string') {
      throw new ConnectError('Transaction simulation is unavailable.', -32000);
    }
  }
  if (request.method === 'wallet_switchEthereumChain') {
    const chain = (params[0] as Record<string, unknown> | null)?.chainId;
    if (params.length !== 1 || (chain !== '0x7d' && chain !== 125)) {
      throw new ConnectError('Unsupported chain.', 4200);
    }
  }
  return {
    id: request.id, topic: request.topic, method: request.method, params, account,
    origin: request.origin, origin_status: request.origin_status, risk: [...request.risk],
    ...(request.simulation ? { simulation: { ...request.simulation } } : {}),
    ...(request.lookalike_of ? { lookalike_of: request.lookalike_of } : {}),
    chain_id: request.chain_id, expires_at: request.expires_at,
  };
}

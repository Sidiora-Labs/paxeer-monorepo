import type { OriginStatus } from '../walletconnect/index.js';
import type { ConnectConfig } from '../config.js';
import { isBlocklisted } from './domains.js';
import { lookalikeOf } from './lookalike.js';
import { inspectRequest } from './requests.js';
import { simulateTransaction } from './simulate.js';

export function createRiskAssessor(config: ConnectConfig): RiskAssessor {
  const rpcUrl = config.riskRpcUrl;
  if (!rpcUrl) return createUnavailableRiskAssessor();
  try {
    if (!['http:', 'https:'].includes(new URL(rpcUrl).protocol)) return createUnavailableRiskAssessor();
  } catch { return createUnavailableRiskAssessor(); }
  return {
    available: true,
    async assess(input) {
      let lookalike: string | undefined;
      try {
        if (isBlocklisted(input.origin)) return { risk: ['blocklisted'] };
        lookalike = lookalikeOf(input.origin);
      } catch { throw new RiskUnavailableError(); }
      const assessment: RiskAssessment = { risk: [] };
      if (lookalike) {
        assessment.risk.push('lookalike_of');
        assessment.lookalike_of = lookalike;
      }
      const request = inspectRequest(input);
      assessment.risk.push(...request.risk);
      if (request.transaction) {
        if (input.chain_id !== 125) {
          assessment.simulation = { ok: false, gas: '0', revert_reason: 'Unsupported transaction chain.' };
        } else {
          const result = await simulateTransaction(request.transaction, { rpcUrl, owner: input.owner,
            chainId: input.chain_id, recipients: request.recipients });
          assessment.simulation = result.simulation;
          if (result.contractTransfer) assessment.risk.push('contract_transfer');
        }
        if (!assessment.simulation.ok) assessment.risk.push('simulation_failed');
      }
      return assessment;
    },
  };
}

export type RiskFlag =
  | 'blocklisted'
  | 'lookalike_of'
  | 'new_domain'
  | 'unlimited_approval'
  | 'permit'
  | 'set_approval_for_all'
  | 'contract_transfer'
  | 'simulation_failed';

export interface Simulation {
  ok: boolean;
  gas: string;
  revert_reason?: string;
}

export interface RiskInput {
  origin: string;
  origin_status: OriginStatus;
  owner: string;
  method?: string;
  params?: unknown;
  chain_id: number;
}

export interface RiskAssessment {
  risk: RiskFlag[];
  simulation?: Simulation;
  lookalike_of?: string;
}

export interface RiskAssessor {
  readonly available: boolean;
  assess(input: RiskInput): Promise<RiskAssessment>;
}

export class RiskUnavailableError extends Error {
  readonly code = 'risk_unavailable';
  readonly statusCode = 503;

  constructor() {
    super('dApp risk assessment is unavailable.');
    this.name = 'RiskUnavailableError';
  }
}

export function createUnavailableRiskAssessor(): RiskAssessor {
  return {
    available: false,
    async assess() {
      throw new RiskUnavailableError();
    },
  };
}

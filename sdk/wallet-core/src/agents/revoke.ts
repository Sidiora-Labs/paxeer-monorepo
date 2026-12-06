import {
  assertAgentAddress, assertAgentAmount, assertAgentDid, validatePolicyEdit,
  type AgentAddress, type AgentPolicyPatch,
} from './policy.js';

export interface AgentRevokeClient {
  sweep(did: string, input: { token?: AgentAddress | null; amount: string }): Promise<{ tx_hash: AgentAddress }>;
  freeze(did: string): Promise<unknown>;
  updatePolicy(did: string, patch: AgentPolicyPatch): Promise<unknown>;
  listRules(did: string): Promise<{ did: string; rules: { id: string }[] }>;
  removeRule(did: string, ruleId: string): Promise<{ deleted: boolean }>;
  listBudgets(did: string): Promise<{ did: string; budgets: { id: string }[] }>;
  removeBudget(did: string, budgetId: string): Promise<{ deactivated: boolean }>;
}

/** Supply the complete holdings inventory, including every token held by the agent. */
export interface AgentRevokeBalances {
  native_wei: string | null;
  tokens: readonly { token: string; balance: string | null }[];
}

export type AgentRevokeStep =
  | { kind: 'sweep'; token: AgentAddress | null; amount: string }
  | { kind: 'freeze' }
  | { kind: 'policy' }
  | { kind: 'removeRule'; id: string }
  | { kind: 'removeBudget'; id: string };

export interface AgentRevokeCheckpoint {
  version: 1;
  did: string;
  steps: AgentRevokeStep[];
  next: number;
  sweepPending: boolean;
  transactions: { step: number; txHash: AgentAddress }[];
}

export class AgentRevokeError extends Error {
  constructor(public readonly checkpoint: AgentRevokeCheckpoint, options: ErrorOptions) {
    super(`Agent revocation stopped at step ${checkpoint.next + 1}`, options);
    this.name = 'AgentRevokeError';
  }
}

export const REVOKED_AGENT_POLICY: Readonly<AgentPolicyPatch> = Object.freeze({
  mode: 'read_only', max_tx_value_wei: '0', max_daily_value_wei: '0', max_approve_wei: '0',
  allow_native_transfer: false, withdrawal_allowlist_only: true,
});

export async function createRevokePlan(owner: AgentRevokeClient, did: string, balances: AgentRevokeBalances) {
  assertAgentDid(did);
  assertAgentAmount(balances.native_wei, 'native_wei');
  const steps: AgentRevokeStep[] = [];
  const seen = new Set<string>();
  for (const balance of balances.tokens) {
    assertAgentAddress(balance.token, 'token');
    assertAgentAmount(balance.balance, 'balance');
    const token = balance.token.toLowerCase() as AgentAddress;
    if (seen.has(token)) throw new Error('Duplicate token balance');
    seen.add(token);
    if (BigInt(balance.balance) > 0n) steps.push({ kind: 'sweep', token, amount: balance.balance });
  }
  // Native currency is swept last so token transfers can still pay fees.
  if (BigInt(balances.native_wei) > 0n) steps.push({ kind: 'sweep', token: null, amount: balances.native_wei });
  steps.push({ kind: 'freeze' }, { kind: 'policy' });
  const rules = await owner.listRules(did);
  const budgets = await owner.listBudgets(did);
  if (rules.did !== did || budgets.did !== did) throw new Error('Agent policy DID mismatch');
  for (const rule of rules.rules) steps.push({ kind: 'removeRule', id: rule.id });
  for (const budget of budgets.budgets) steps.push({ kind: 'removeBudget', id: budget.id });
  return resumeRevokePlan({ version: 1, did, steps, next: 0, sweepPending: false, transactions: [] });
}

export function resumeRevokePlan(checkpoint: AgentRevokeCheckpoint) {
  const state = structuredClone(checkpoint);
  assertAgentDid(state.did);
  if (state.version !== 1 || !Number.isInteger(state.next) || state.next < 0 || state.next > state.steps.length ||
      typeof state.sweepPending !== 'boolean') throw new Error('Invalid revoke checkpoint');
  let phase = 0;
  for (const step of state.steps) {
    switch (step.kind) {
      case 'sweep':
        if (phase !== 0) throw new Error('Sweep must precede freeze');
        if (step.token !== null) assertAgentAddress(step.token, 'token');
        assertAgentAmount(step.amount);
        break;
      case 'freeze':
        if (phase !== 0) throw new Error('Invalid freeze step');
        phase = 1;
        break;
      case 'policy':
        if (phase !== 1) throw new Error('Invalid policy step');
        phase = 2;
        break;
      case 'removeRule':
        if (phase !== 2) throw new Error('Rules must follow policy');
        validatePolicyEdit({ kind: 'removeRule', ruleId: step.id });
        break;
      case 'removeBudget':
        if (phase !== 2) throw new Error('Budgets must follow policy');
        validatePolicyEdit({ kind: 'removeBudget', budgetId: step.id });
        break;
      default: throw new Error('Unknown revoke step');
    }
  }
  if (phase !== 2 || (state.sweepPending && state.steps[state.next]?.kind !== 'sweep')) {
    throw new Error('Incomplete revoke checkpoint');
  }
  let running = false;
  const snapshot = () => structuredClone(state);
  return {
    get checkpoint(): AgentRevokeCheckpoint { return snapshot(); },
    get done() { return state.next === state.steps.length; },
    /** Resolve an interrupted sweep from its transaction outcome before sending again. */
    resolveSweep(outcome: { status: 'not_submitted' } | { status: 'submitted'; txHash: AgentAddress }): void {
      if (running || !state.sweepPending) throw new Error('No interrupted sweep to resolve');
      if (outcome.status === 'submitted') {
        if (!/^0x[0-9a-fA-F]{64}$/.test(outcome.txHash)) throw new Error('Invalid transaction hash');
        state.transactions.push({ step: state.next, txHash: outcome.txHash });
        state.next++;
      } else if (outcome.status !== 'not_submitted') throw new Error('Unknown sweep outcome');
      state.sweepPending = false;
    },
    async run(owner: AgentRevokeClient, save?: (checkpoint: AgentRevokeCheckpoint) => void | Promise<void>): Promise<void> {
      if (running) throw new Error('Revoke plan is already running');
      if (state.sweepPending) throw new Error('Reconcile the interrupted sweep before resuming');
      running = true;
      try {
        while (state.next < state.steps.length) {
          const step = state.steps[state.next]!;
          switch (step.kind) {
            case 'sweep': {
              // Persist intent before sending: the owner route has no idempotency key.
              state.sweepPending = true;
              await save?.(snapshot());
              const result = await owner.sweep(state.did, { token: step.token, amount: step.amount });
              if (!/^0x[0-9a-fA-F]{64}$/.test(result.tx_hash)) throw new Error('Invalid sweep transaction hash');
              state.transactions.push({ step: state.next, txHash: result.tx_hash });
              state.sweepPending = false;
              break;
            }
            case 'freeze': await owner.freeze(state.did); break;
            case 'policy': await owner.updatePolicy(state.did, { ...REVOKED_AGENT_POLICY }); break;
            case 'removeRule': await owner.removeRule(state.did, step.id); break;
            case 'removeBudget': await owner.removeBudget(state.did, step.id); break;
          }
          state.next++;
          await save?.(snapshot());
        }
      } catch (cause) {
        throw new AgentRevokeError(snapshot(), { cause });
      } finally { running = false; }
    },
  };
}

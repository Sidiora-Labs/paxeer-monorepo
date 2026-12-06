export type AgentAddress = `0x${string}`;
export type AgentMode = 'read_only' | 'trade_only' | 'full';

export interface AgentPolicyPatch {
  mode?: AgentMode;
  max_tx_value_wei?: string | null;
  max_daily_value_wei?: string | null;
  max_approve_wei?: string | null;
  rate_limit_per_min?: number | null;
  allow_native_transfer?: boolean;
  withdrawal_allowlist_only?: boolean;
  daily_reset_utc_hour?: number;
}

export interface AgentRuleInput {
  effect: 'allow' | 'deny';
  subject: 'contract' | 'selector' | 'token' | 'address' | 'withdrawal';
  value: string;
  max_value_wei?: string | null;
  note?: string | null;
}

export interface AgentBudgetInput {
  target_contract?: AgentAddress | null;
  token?: AgentAddress | null;
  cap_wei: string;
  expires_in_seconds: number;
}

export interface AgentPolicyClient {
  updatePolicy(did: string, patch: AgentPolicyPatch): Promise<unknown>;
  listRules(did: string): Promise<{ did: string; rules: AgentRuleInput[] }>;
  addRule(did: string, rule: AgentRuleInput): Promise<unknown>;
  removeRule(did: string, ruleId: string): Promise<{ deleted: boolean }>;
  listBudgets(did: string): Promise<{ did: string; budgets: { id: string; cap_wei: string }[] }>;
  addBudget(did: string, budget: AgentBudgetInput): Promise<unknown>;
  removeBudget(did: string, budgetId: string): Promise<{ deactivated: boolean }>;
  unfreeze(did: string): Promise<{ did: string; is_frozen: false }>;
}

export type AgentPolicyEdit =
  | { kind: 'policy'; patch: AgentPolicyPatch }
  | { kind: 'addRule'; rule: AgentRuleInput }
  | { kind: 'ensureRule'; rule: AgentRuleInput }
  | { kind: 'removeRule'; ruleId: string }
  | { kind: 'addBudget'; budget: AgentBudgetInput }
  | { kind: 'removeBudget'; budgetId: string }
  | { kind: 'unfreeze' };

export class AgentValidationError extends Error {
  constructor(public readonly field: string, message: string) {
    super(`${field}: ${message}`);
    this.name = 'AgentValidationError';
  }
}

export function assertAgentAddress(value: unknown, field = 'address'): asserts value is AgentAddress {
  if (typeof value !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(value)) {
    throw new AgentValidationError(field, 'expected a 20-byte hex address');
  }
}

export function assertAgentAmount(value: unknown, field = 'amount'): asserts value is string {
  if (typeof value !== 'string' || !/^\d{1,78}$/.test(value) || BigInt(value) >= 1n << 256n) {
    throw new AgentValidationError(field, 'expected an unsigned 256-bit decimal amount');
  }
}

export function assertAgentDid(value: string): void {
  if (!/^did:matrix:[A-Za-z0-9_-]{1,128}:[0-9a-f]{16}$/.test(value)) {
    throw new AgentValidationError('did', 'expected a Matrix agent DID');
  }
}

function integer(value: unknown, field: string, min: number, max: number): void {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw new AgentValidationError(field, `expected an integer from ${min} to ${max}`);
  }
}

function fields(value: object, allowed: readonly string[]): void {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) throw new AgentValidationError(key, 'unknown field');
  }
}

function id(value: string, field: string): void {
  if (!/^\d+$/.test(value)) throw new AgentValidationError(field, 'expected a decimal ID');
}

export function validatePolicyEdit(edit: AgentPolicyEdit): void {
  switch (edit.kind) {
    case 'policy': {
      const patch = edit.patch;
      fields(patch, ['mode', 'max_tx_value_wei', 'max_daily_value_wei', 'max_approve_wei',
        'rate_limit_per_min', 'allow_native_transfer', 'withdrawal_allowlist_only', 'daily_reset_utc_hour']);
      if (!Object.values(patch).some((value) => value !== undefined)) {
        throw new AgentValidationError('policy', 'at least one field is required');
      }
      if (patch.mode !== undefined && !['read_only', 'trade_only', 'full'].includes(patch.mode)) {
        throw new AgentValidationError('mode', 'unknown agent mode');
      }
      for (const field of ['max_tx_value_wei', 'max_daily_value_wei', 'max_approve_wei'] as const) {
        if (patch[field] !== undefined && patch[field] !== null) assertAgentAmount(patch[field], field);
      }
      if (patch.rate_limit_per_min != null) integer(patch.rate_limit_per_min, 'rate_limit_per_min', 1, 10_000);
      if (patch.daily_reset_utc_hour !== undefined) integer(patch.daily_reset_utc_hour, 'daily_reset_utc_hour', 0, 23);
      for (const field of ['allow_native_transfer', 'withdrawal_allowlist_only'] as const) {
        if (patch[field] !== undefined && typeof patch[field] !== 'boolean') {
          throw new AgentValidationError(field, 'expected a boolean');
        }
      }
      return;
    }
    case 'addRule':
    case 'ensureRule': {
      const rule = edit.rule;
      fields(rule, ['effect', 'subject', 'value', 'max_value_wei', 'note']);
      if (!['allow', 'deny'].includes(rule.effect)) throw new AgentValidationError('effect', 'unknown rule effect');
      if (!['contract', 'selector', 'token', 'address', 'withdrawal'].includes(rule.subject)) {
        throw new AgentValidationError('subject', 'unknown rule subject');
      }
      if (rule.subject === 'selector') {
        if (!/^0x[0-9a-fA-F]{8}$/.test(rule.value)) throw new AgentValidationError('value', 'expected a 4-byte selector');
      } else assertAgentAddress(rule.value, 'value');
      if (rule.max_value_wei != null) assertAgentAmount(rule.max_value_wei, 'max_value_wei');
      if (rule.note != null && (typeof rule.note !== 'string' || rule.note.length > 256)) {
        throw new AgentValidationError('note', 'expected at most 256 characters');
      }
      return;
    }
    case 'removeRule': return id(edit.ruleId, 'ruleId');
    case 'addBudget': {
      const budget = edit.budget;
      fields(budget, ['target_contract', 'token', 'cap_wei', 'expires_in_seconds']);
      if (budget.target_contract != null) assertAgentAddress(budget.target_contract, 'target_contract');
      if (budget.token != null) assertAgentAddress(budget.token, 'token');
      assertAgentAmount(budget.cap_wei, 'cap_wei');
      integer(budget.expires_in_seconds, 'expires_in_seconds', 1, 31_536_000);
      return;
    }
    case 'removeBudget': return id(edit.budgetId, 'budgetId');
    case 'unfreeze': return;
    default: throw new AgentValidationError('kind', 'unknown policy edit');
  }
}

export function createPolicyPlan(did: string, edits: readonly AgentPolicyEdit[]) {
  assertAgentDid(did);
  const steps = structuredClone(edits);
  steps.forEach(validatePolicyEdit);
  if (steps.some((edit, index) => edit.kind === 'unfreeze' && index !== steps.length - 1)) {
    throw new AgentValidationError('unfreeze', 'must be the final policy step');
  }
  let next = 0;
  let running = false;
  return {
    get completed() { return next; },
    get edits(): readonly AgentPolicyEdit[] { return structuredClone(steps); },
    async run(owner: AgentPolicyClient): Promise<void> {
      if (running) throw new Error('Policy plan is already running');
      running = true;
      try {
        // A rule POST upserts and clears omitted caps and notes. Presets only fill missing tuples.
        const ruleKey = (rule: AgentRuleInput) => `${rule.effect}:${rule.subject}:${rule.value.toLowerCase()}`;
        const existing = new Set<string>();
        if (steps.slice(next).some((edit) => edit.kind === 'ensureRule')) {
          const current = await owner.listRules(did);
          if (current.did !== did) throw new Error('Agent rules DID mismatch');
          current.rules.forEach((rule) => existing.add(ruleKey(rule)));
        }
        while (next < steps.length) {
          const edit = steps[next]!;
          switch (edit.kind) {
            case 'policy': await owner.updatePolicy(did, { ...edit.patch }); break;
            case 'addRule':
              await owner.addRule(did, { ...edit.rule });
              existing.add(ruleKey(edit.rule));
              break;
            case 'ensureRule':
              if (!existing.has(ruleKey(edit.rule))) {
                await owner.addRule(did, { ...edit.rule });
                existing.add(ruleKey(edit.rule));
              }
              break;
            case 'removeRule':
              await owner.removeRule(did, edit.ruleId);
              if (steps.slice(next + 1).some((step) => step.kind === 'ensureRule')) {
                const current = await owner.listRules(did);
                if (current.did !== did) throw new Error('Agent rules DID mismatch');
                existing.clear();
                current.rules.forEach((rule) => existing.add(ruleKey(rule)));
              }
              break;
            case 'addBudget': await owner.addBudget(did, { ...edit.budget }); break;
            case 'removeBudget': await owner.removeBudget(did, edit.budgetId); break;
            case 'unfreeze': await owner.unfreeze(did); break;
          }
          next++;
        }
      } finally { running = false; }
    },
  };
}

export const EVO_SWAP_DAILY_PAX = [1, 10, 100] as const;
export const EVO_SWAP_APPROVAL_UNITS = [100, 1_000, 10_000] as const;

export interface EvoSwapPresetOptions {
  vault: AgentAddress;
  tokens: readonly AgentAddress[];
  dailyPax?: (typeof EVO_SWAP_DAILY_PAX)[number];
  approvalUnits?: (typeof EVO_SWAP_APPROVAL_UNITS)[number];
}

export function evoSwapPreset(options: EvoSwapPresetOptions): AgentPolicyEdit[] {
  const daily = options.dailyPax ?? 10;
  const approval = options.approvalUnits ?? 1_000;
  assertAgentAddress(options.vault, 'vault');
  options.tokens.forEach((token) => assertAgentAddress(token, 'token'));
  if (!EVO_SWAP_DAILY_PAX.includes(daily)) throw new AgentValidationError('dailyPax', 'unknown preset');
  if (!EVO_SWAP_APPROVAL_UNITS.includes(approval)) throw new AgentValidationError('approvalUnits', 'unknown preset');
  const edits: AgentPolicyEdit[] = [{ kind: 'policy', patch: {
    mode: 'trade_only',
    max_daily_value_wei: (BigInt(daily) * 10n ** 18n).toString(),
    max_approve_wei: (BigInt(approval) * 10n ** 18n).toString(),
  } }];
  const rules: AgentRuleInput[] = [{ effect: 'allow', subject: 'contract', value: options.vault }];
  for (const token of new Set(options.tokens.map((value) => value.toLowerCase()))) {
    rules.push({ effect: 'allow', subject: 'contract', value: token }, { effect: 'allow', subject: 'token', value: token });
  }
  rules.push({ effect: 'allow', subject: 'withdrawal', value: options.vault });
  for (const rule of rules) edits.push({ kind: 'ensureRule', rule });
  edits.push({ kind: 'unfreeze' });
  return edits;
}

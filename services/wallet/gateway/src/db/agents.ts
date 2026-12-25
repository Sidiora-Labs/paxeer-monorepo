import { randomUUID } from 'node:crypto';
import type { TransactionSerializable } from 'viem';
import { unsignedTransactionBytes } from '../attestor/client.js';
import type { PoolClient } from 'pg';
import { getPool, query, withTransaction, signingSessionClient } from './pool.js';
import { env } from '../env.js';

/**
 * Repository for the agent-native tables (migrations/004_agent_native.sql).
 *
 * Plaintext key material never lives here — agent wallets reuse the encrypted
 * `wallets` rows via db/wallets.ts. This module owns principals, the policy
 * leash, allow/deny rules, time-boxed budgets, and the auth-challenge nonce
 * store. All queries are strictly parameterised.
 */

// -----------------------------------------------------------------------------
// Types
// -----------------------------------------------------------------------------

export type AgentMode = 'read_only' | 'trade_only' | 'full';
export type RuleEffect = 'allow' | 'deny';
export type RuleSubject = 'contract' | 'selector' | 'token' | 'address' | 'withdrawal';

export interface AgentPrincipalRow {
  did: string;
  owner_user_id: string | null;
  label: string;
  key_fingerprint: string;
  public_key: string;
  wallet_id: string | null;
  is_frozen: boolean;
  created_at: string;
  last_seen_at: string | null;
}

export interface AgentPolicyRow {
  did: string;
  mode: AgentMode;
  max_tx_value_wei: bigint | null;
  max_daily_value_wei: bigint | null;
  rate_limit_per_min: number | null;
  max_approve_wei: bigint | null;
  allow_native_transfer: boolean;
  withdrawal_allowlist_only: boolean;
  daily_reset_utc_hour: number;
  updated_at: string;
  updated_by: string | null;
}

export interface AgentPolicyRuleRow {
  id: string;
  did: string;
  effect: RuleEffect;
  subject: RuleSubject;
  value: string;
  max_value_wei: bigint | null;
  note: string | null;
  created_at: string;
  created_by: string | null;
}

export interface AgentBudgetRow {
  id: string;
  did: string;
  target_contract: string | null;
  token: string | null;
  cap_wei: bigint;
  spent_wei: bigint;
  expires_at: string;
  active: boolean;
  created_at: string;
  created_by: string | null;
}

export class AgentKeyRegisteredError extends Error {
  readonly registeredDid: string;

  constructor(registeredDid: string) {
    super('agent key is already registered');
    this.name = 'AgentKeyRegisteredError';
    this.registeredDid = registeredDid;
  }
}

export async function findRegisteredPrincipalByPublicKey(
  executor: Pick<PoolClient, 'query'>,
  publicKey: string
): Promise<string | null> {
  const registered = await executor.query<{ did: string }>(
    `select p.did from agent_principals p
       left join wallets w on w.id = p.wallet_id and w.kind = 'agent'
       where lower(regexp_replace(p.public_key, '^0x', '')) = lower(regexp_replace($1, '^0x', ''))
       order by (w.id is not null) desc, p.created_at asc, p.did collate "C"
       limit 1`,
    [publicKey]
  );
  return registered.rows[0]?.did ?? null;
}

function toBigIntOrNull(v: unknown): bigint | null {
  if (v === null || v === undefined || v === '') return null;
  return BigInt(String(v));
}

// -----------------------------------------------------------------------------
// Auth challenges (single-use nonce store)
// -----------------------------------------------------------------------------

/** Persist a freshly-minted challenge nonce. */
export async function createChallenge(
  did: string,
  nonce: string,
  ttlSeconds: number
): Promise<void> {
  await query(
    `insert into agent_auth_challenges (nonce, did, expires_at)
     values ($1, $2, now() + ($3 || ' seconds')::interval)`,
    [nonce, did, String(ttlSeconds)]
  );
}

/**
 * Atomically consume a challenge: mark it used IFF it exists, matches the DID,
 * is unexpired, and hasn't been consumed. Returns true on success (single-use).
 */
export async function consumeChallenge(nonce: string, did: string): Promise<boolean> {
  const { rowCount } = await query(
    `update agent_auth_challenges
        set consumed_at = now()
      where nonce = $1
        and did = $2
        and consumed_at is null
        and expires_at > now()`,
    [nonce, did]
  );
  return (rowCount ?? 0) > 0;
}

/** Opportunistic cleanup of expired/consumed challenges. Best-effort. */
export async function purgeExpiredChallenges(): Promise<void> {
  await query(
    `delete from agent_auth_challenges where expires_at < now() - interval '1 hour'`
  ).catch(() => undefined);
}

// -----------------------------------------------------------------------------
// Principals
// -----------------------------------------------------------------------------

export async function findPrincipal(did: string): Promise<AgentPrincipalRow | null> {
  const { rows } = await query<AgentPrincipalRow>(
    `select did, owner_user_id, label, key_fingerprint, public_key, wallet_id,
            is_frozen, created_at, last_seen_at
       from agent_principals where did = $1 limit 1`,
    [did]
  );
  return rows[0] ?? null;
}

export async function listPrincipalsByOwner(ownerUserId: string): Promise<AgentPrincipalRow[]> {
  const { rows } = await query<AgentPrincipalRow>(
    `select did, owner_user_id, label, key_fingerprint, public_key, wallet_id,
            is_frozen, created_at, last_seen_at
       from agent_principals where owner_user_id = $1 order by created_at desc`,
    [ownerUserId]
  );
  return rows;
}

/**
 * Upsert a principal on a successful DID verify. Creates the row (with the
 * safe-by-default frozen posture + a default policy) on first sight, otherwise
 * bumps last_seen_at. It never records an owner.
 *
 * Principal + default policy are written in one transaction so a principal can
 * never exist without a policy row.
 */
export async function upsertPrincipalOnVerify(args: {
  did: string;
  label: string;
  keyFingerprint: string;
  publicKey: string;
}): Promise<AgentPrincipalRow> {
  return withTransaction(async (client) => {
    // Serialize all verifies for the same normalized public key without a schema change.
    await client.query(
      `select pg_advisory_xact_lock(hashtextextended(lower(regexp_replace($1, '^0x', '')), 0))`,
      [args.publicKey]
    );
    const registeredDid = await findRegisteredPrincipalByPublicKey(client, args.publicKey);
    if (registeredDid && registeredDid !== args.did)
      throw new AgentKeyRegisteredError(registeredDid);
    const { rows } = await client.query<AgentPrincipalRow>(
      `insert into agent_principals (did, label, key_fingerprint, public_key, is_frozen)
       values ($1, $2, $3, $4, $5)
       on conflict (did) do update
         set last_seen_at = now()
       returning did, owner_user_id, label, key_fingerprint, public_key, wallet_id,
                 is_frozen, created_at, last_seen_at`,
      [args.did, args.label, args.keyFingerprint, args.publicKey, env.AGENT_DEFAULT_FROZEN]
    );
    // Ensure a default policy row exists for this principal.
    await client.query(
      `insert into agent_policies (did, mode) values ($1, $2)
       on conflict (did) do nothing`,
      [args.did, env.AGENT_DEFAULT_MODE]
    );
    // last_seen_at on a brand-new row is null; set it.
    await client.query(`update agent_principals set last_seen_at = now() where did = $1`, [
      args.did,
    ]);
    return rows[0]!;
  });
}

export async function setPrincipalWallet(did: string, walletId: string): Promise<void> {
  await query(`update agent_principals set wallet_id = $2 where did = $1`, [did, walletId]);
}

export async function setPrincipalFrozen(
  did: string,
  frozen: boolean,
  ownerUserId?: string
): Promise<boolean> {
  const result = await query(
    ownerUserId === undefined
      ? `update agent_principals set is_frozen = $2 where did = $1`
      : `update agent_principals set is_frozen = $2 where did = $1 and owner_user_id = $3`,
    ownerUserId === undefined ? [did, frozen] : [did, frozen, ownerUserId]
  );
  return (result.rowCount ?? 0) > 0;
}

/** Record the owner of an UNOWNED principal. Returns false if it already has an owner. */
export async function claimPrincipal(did: string, ownerUserId: string): Promise<boolean> {
  const { rowCount } = await query(
    `update agent_principals set owner_user_id = $2
      where did = $1 and owner_user_id is null`,
    [did, ownerUserId]
  );
  return (rowCount ?? 0) > 0;
}

/** Return a wallet-less principal to the same safe state as a newly registered principal. */
export async function releasePrincipal(did: string, ownerUserId: string): Promise<boolean> {
  return withTransaction(async (client) => {
    const released = await client.query(
      `update agent_principals set owner_user_id = null, is_frozen = true
        where did = $1 and owner_user_id = $2 and wallet_id is null`,
      [did, ownerUserId]
    );
    if (!released.rowCount) return false;

    // Keep the grant rows for existing reservation and history references.
    await client.query('update agent_budgets set active = false where did = $1 and active', [did]);
    await client.query('delete from agent_policy_rules where did = $1', [did]);
    await client.query(
      `insert into agent_policies (did, mode) values ($1, $2)
       on conflict (did) do update
         set mode = excluded.mode, max_tx_value_wei = default, max_daily_value_wei = default,
             rate_limit_per_min = default, max_approve_wei = default,
             allow_native_transfer = default, withdrawal_allowlist_only = default,
             daily_reset_utc_hour = default, updated_by = default`,
      [did, env.AGENT_DEFAULT_MODE]
    );
    return true;
  });
}

// -----------------------------------------------------------------------------
// Policies
// -----------------------------------------------------------------------------

// Lock the principal before any child row. Release and claim must update it.
// Only direct, trusted callers omit the owner. A lost owner is distinct from
// a missing child (false) so the route can exit before publishing.
function withOwnerWrite<T>(
  did: string,
  ownerUserId: string | undefined,
  write: (client: PoolClient) => Promise<T>
): Promise<T | null> {
  return withTransaction(async (client) => {
    if (ownerUserId !== undefined) {
      const owned = await client.query(
        'select 1 from agent_principals where did = $1 and owner_user_id = $2 for share',
        [did, ownerUserId]
      );
      if (!owned.rowCount) return null;
    }
    return write(client);
  });
}

type PolicyRecord = Omit<AgentPolicyRow, 'max_tx_value_wei' | 'max_daily_value_wei' | 'max_approve_wei'> & {
  max_tx_value_wei: string | null;
  max_daily_value_wei: string | null;
  max_approve_wei: string | null;
};

const policyColumns = `did, mode, max_tx_value_wei::text, max_daily_value_wei::text,
  rate_limit_per_min, max_approve_wei::text, allow_native_transfer,
  withdrawal_allowlist_only, daily_reset_utc_hour, updated_at, updated_by`;

function policyRow(r: PolicyRecord): AgentPolicyRow {
  return {
    ...r,
    max_tx_value_wei: toBigIntOrNull(r.max_tx_value_wei),
    max_daily_value_wei: toBigIntOrNull(r.max_daily_value_wei),
    max_approve_wei: toBigIntOrNull(r.max_approve_wei),
  };
}

export async function getPolicy(did: string): Promise<AgentPolicyRow | null> {
  const { rows } = await query<PolicyRecord>(
    `select ${policyColumns} from agent_policies where did = $1 limit 1`,
    [did]
  );
  return rows[0] ? policyRow(rows[0]) : null;
}

export interface PolicyPatch {
  mode?: AgentMode;
  max_tx_value_wei?: bigint | null;
  max_daily_value_wei?: bigint | null;
  rate_limit_per_min?: number | null;
  max_approve_wei?: bigint | null;
  allow_native_transfer?: boolean;
  withdrawal_allowlist_only?: boolean;
  daily_reset_utc_hour?: number;
}

/** Upsert the policy row for a principal, applying only the provided fields. */
export function upsertPolicy(
  did: string, patch: PolicyPatch, updatedBy: string | null
): Promise<AgentPolicyRow>;
export function upsertPolicy(
  did: string, patch: PolicyPatch, updatedBy: string | null, ownerUserId: string
): Promise<AgentPolicyRow | null>;
export async function upsertPolicy(
  did: string,
  patch: PolicyPatch,
  updatedBy: string | null,
  ownerUserId?: string
): Promise<AgentPolicyRow | null> {
  // Build a dynamic SET list over the provided keys only.
  const cols: string[] = [];
  const vals: unknown[] = [did];
  const push = (col: string, val: unknown): void => {
    vals.push(val);
    cols.push(`${col} = $${vals.length}`);
  };
  if (patch.mode !== undefined) push('mode', patch.mode);
  if (patch.max_tx_value_wei !== undefined)
    push(
      'max_tx_value_wei',
      patch.max_tx_value_wei === null ? null : patch.max_tx_value_wei.toString()
    );
  if (patch.max_daily_value_wei !== undefined)
    push(
      'max_daily_value_wei',
      patch.max_daily_value_wei === null ? null : patch.max_daily_value_wei.toString()
    );
  if (patch.rate_limit_per_min !== undefined) push('rate_limit_per_min', patch.rate_limit_per_min);
  if (patch.max_approve_wei !== undefined)
    push(
      'max_approve_wei',
      patch.max_approve_wei === null ? null : patch.max_approve_wei.toString()
    );
  if (patch.allow_native_transfer !== undefined)
    push('allow_native_transfer', patch.allow_native_transfer);
  if (patch.withdrawal_allowlist_only !== undefined)
    push('withdrawal_allowlist_only', patch.withdrawal_allowlist_only);
  if (patch.daily_reset_utc_hour !== undefined)
    push('daily_reset_utc_hour', patch.daily_reset_utc_hour);

  vals.push(updatedBy);
  const updatedByPlaceholder = `$${vals.length}`;

  return withOwnerWrite(did, ownerUserId, async (client) => {
    await client.query(
      `insert into agent_policies (did, mode) values ($1, $2)
       on conflict (did) do nothing`,
      [did, patch.mode ?? env.AGENT_DEFAULT_MODE]
    );
    const setClause = [...cols, `updated_by = ${updatedByPlaceholder}`, 'updated_at = now()'].join(
      ', '
    );
    const { rows } = await client.query<PolicyRecord>(
      `update agent_policies set ${setClause} where did = $1 returning ${policyColumns}`,
      vals
    );
    return policyRow(rows[0]!);
  });
}

// -----------------------------------------------------------------------------
// Rules (allow/deny + withdrawal allowlist)
// -----------------------------------------------------------------------------

export async function listRules(did: string): Promise<AgentPolicyRuleRow[]> {
  const { rows } = await query<{
    id: string;
    did: string;
    effect: RuleEffect;
    subject: RuleSubject;
    value: string;
    max_value_wei: string | null;
    note: string | null;
    created_at: string;
    created_by: string | null;
  }>(
    `select id::text, did, effect, subject, value, max_value_wei::text, note, created_at, created_by
       from agent_policy_rules where did = $1 order by id asc`,
    [did]
  );
  return rows.map((r) => ({ ...r, max_value_wei: toBigIntOrNull(r.max_value_wei) }));
}

interface RuleInput {
  did: string;
  effect: RuleEffect;
  subject: RuleSubject;
  value: string;
  maxValueWei?: bigint | null;
  note?: string | null;
  createdBy?: string | null;
}

export function addRule(args: RuleInput): Promise<AgentPolicyRuleRow>;
export function addRule(args: RuleInput, ownerUserId: string): Promise<AgentPolicyRuleRow | null>;
export async function addRule(args: RuleInput, ownerUserId?: string): Promise<AgentPolicyRuleRow | null> {
  const rows = await addRulesBatch([args], ownerUserId);
  return rows ? rows[0]! : null;
}

export async function addRulesBatch(
  args: RuleInput[],
  ownerUserId?: string
): Promise<AgentPolicyRuleRow[] | null> {
  const did = args[0]!.did;
  if (ownerUserId !== undefined && args.some((rule) => rule.did !== did)) return null;
  // PostgreSQL cannot update a conflict target twice in one INSERT. Keep the
  // first position and the final cap and note, as with successive upserts.
  const key = (r: Pick<AgentPolicyRuleRow, 'did' | 'effect' | 'subject' | 'value'>) =>
    `${r.did}:${r.effect}:${r.subject}:${r.value.toLowerCase()}`;
  const unique = new Map(args.map((rule) => [key(rule), rule]));
  const rules = [...unique.values()];
  // Acquire conflicting rows in the same order across batches. Keep Map order for the response.
  const insertKeys = [...unique.keys()].sort();
  return withOwnerWrite(did, ownerUserId, async (client) => {
    const values: unknown[] = [];
    const placeholders = insertKeys.map((k, index) => {
      const rule = unique.get(k)!;
      const offset = index * 7;
      values.push(
        rule.did,
        rule.effect,
        rule.subject,
        rule.value.toLowerCase(),
        rule.maxValueWei != null ? rule.maxValueWei.toString() : null,
        rule.note ?? null,
        rule.createdBy ?? null
      );
      return `($${offset + 1}, $${offset + 2}, $${offset + 3}, $${offset + 4}, $${offset + 5}, $${offset + 6}, $${offset + 7})`;
    });
    const { rows } = await client.query<
      Omit<AgentPolicyRuleRow, 'max_value_wei'> & { max_value_wei: string | null }
    >(
      `insert into agent_policy_rules (did, effect, subject, value, max_value_wei, note, created_by)
       values ${placeholders.join(', ')}
       on conflict (did, effect, subject, value) do update
         set max_value_wei = excluded.max_value_wei, note = excluded.note
       returning id::text, did, effect, subject, value, max_value_wei::text, note, created_at, created_by`,
      values
    );
    // RETURNING has no ordering guarantee.
    const byKey = new Map(rows.map((row) => [key(row), row]));
    return rules.map((rule) => {
      const row = byKey.get(key(rule))!;
      return { ...row, max_value_wei: toBigIntOrNull(row.max_value_wei) };
    });
  });
}

export async function deleteRule(
  did: string,
  ruleId: string,
  ownerUserId?: string
): Promise<boolean | null> {
  return withOwnerWrite(did, ownerUserId, async (client) => {
    const { rowCount } = await client.query(
      `delete from agent_policy_rules where did = $1 and id = $2`,
      [did, ruleId]
    );
    return (rowCount ?? 0) > 0;
  });
}

// -----------------------------------------------------------------------------
// Budgets (time-boxed spend grants; pre-charge + release-on-failure)
// -----------------------------------------------------------------------------

type BudgetRecord = Omit<AgentBudgetRow, 'cap_wei' | 'spent_wei'> & {
  cap_wei: string;
  spent_wei: string;
};

const budgetColumns = `id::text, did, target_contract, token, cap_wei::text, spent_wei::text,
  expires_at, active, created_at, created_by`;

function budgetRow(r: BudgetRecord): AgentBudgetRow {
  return { ...r, cap_wei: BigInt(r.cap_wei), spent_wei: BigInt(r.spent_wei) };
}

export async function listActiveBudgets(did: string): Promise<AgentBudgetRow[]> {
  const { rows } = await query<BudgetRecord>(
    `select ${budgetColumns} from agent_budgets
      where did = $1 and active and expires_at > now()
      order by id asc`,
    [did]
  );
  return rows.map(budgetRow);
}

interface BudgetInput {
  did: string;
  targetContract?: string | null;
  token?: string | null;
  capWei: bigint;
  expiresAt: Date;
  createdBy?: string | null;
}

export function addBudget(args: BudgetInput): Promise<AgentBudgetRow>;
export function addBudget(args: BudgetInput, ownerUserId: string): Promise<AgentBudgetRow | null>;
export async function addBudget(
  args: BudgetInput,
  ownerUserId?: string
): Promise<AgentBudgetRow | null> {
  return withOwnerWrite(args.did, ownerUserId, async (client) => {
    const { rows } = await client.query<BudgetRecord>(
      `insert into agent_budgets (did, target_contract, token, cap_wei, expires_at, created_by)
       values ($1, $2, $3, $4, $5, $6)
       returning ${budgetColumns}`,
      [
        args.did,
        args.targetContract ? args.targetContract.toLowerCase() : null,
        args.token ? args.token.toLowerCase() : null,
        args.capWei.toString(),
        args.expiresAt.toISOString(),
        args.createdBy ?? null,
      ]
    );
    return budgetRow(rows[0]!);
  });
}

export async function deactivateBudget(
  did: string,
  budgetId: string,
  ownerUserId?: string
): Promise<boolean | null> {
  return withOwnerWrite(did, ownerUserId, async (client) => {
    const { rowCount } = await client.query(
      `update agent_budgets set active = false where did = $1 and id = $2`,
      [did, budgetId]
    );
    return (rowCount ?? 0) > 0;
  });
}

// PostgreSQL rechecks these outer predicates against the current tuple after a
// concurrent updater releases its row lock. The selector alone uses a snapshot.
export const BUDGET_RESERVATION_SQL = `update agent_budgets b
        set spent_wei = spent_wei + $4
      where b.id = (
        select id from agent_budgets
         where did = $1 and active and expires_at > clock_timestamp()
           and (target_contract is null or target_contract = $2)
           and (token is null or token = $3)
           and spent_wei + $4 <= cap_wei
         order by ((target_contract is not null)::int + (token is not null)::int) desc, id asc
         limit 1
      )
        and b.did = $1 and b.active and b.expires_at > clock_timestamp()
        and (b.target_contract is null or b.target_contract = $2)
        and (b.token is null or b.token = $3)
        and b.spent_wei + $4 <= b.cap_wei
      returning id::text`;

/**
 * Atomically reserve `valueWei` against the MOST SPECIFIC active, unexpired
 * budget that covers (targetContract, token) and still has headroom. Returns
 * the charged budget id, or null if no matching budget could absorb the spend.
 *
 * Specificity order: both scoped > target-scoped > token-scoped > unscoped.
 */
export async function reserveBudget(
  args: {
    did: string;
    targetContract: string | null;
    token: string | null;
    valueWei: bigint;
  },
  client?: PoolClient
): Promise<string | null> {
  const { rows } = await (client ?? signingSessionClient() ?? getPool()).query<{ id: string }>(
    BUDGET_RESERVATION_SQL,
    [
      args.did,
      args.targetContract ? args.targetContract.toLowerCase() : null,
      args.token ? args.token.toLowerCase() : null,
      args.valueWei.toString(),
    ]
  );
  return rows[0]?.id ?? null;
}

/** Release a previously reserved budget amount (called when a send fails). */
export async function releaseBudget(budgetId: string, valueWei: bigint): Promise<void> {
  await query(`update agent_budgets set spent_wei = greatest(0, spent_wei - $2) where id = $1`, [
    budgetId,
    valueWei.toString(),
  ]).catch(() => undefined);
}

// -----------------------------------------------------------------------------
// Spend + rate aggregates (per-agent, keyed on wallet_signatures.principal_did)
// -----------------------------------------------------------------------------

export interface PendingAgentSignature {
  requestHash: string;
  operationHash: string;
}

const OTHER_AGENT_SIGNATURES = `not exists (
  select 1 from wallet_signature_reservations r
  where r.signature_id = s.id and r.wallet_id = s.wallet_id and r.kind = s.kind
    and r.request_hash = $3 and r.operation_hash = $4 and r.signed_evidence is null
)`;

/** Count agent signing requests in the last 60s (rate-limit window). */
export async function countAgentSignaturesLastMinute(
  did: string,
  pending?: PendingAgentSignature
): Promise<number> {
  const { rows } = await query<{ count: string }>(
    `select count(*)::text as count
       from wallet_signatures s
      where principal_did = $1 and created_at >= now() - $2::interval
        and exists (select 1 from wallets w where w.id = s.wallet_id and w.kind = 'agent')
        and ${OTHER_AGENT_SIGNATURES}`,
    [did, '60 seconds', pending?.requestHash ?? null, pending?.operationHash ?? null]
  );
  return Number(rows[0]?.count ?? '0');
}

/** Sum native-value tx spend for this agent since `windowStartIso`. */
export async function sumAgentDailyValue(
  did: string,
  windowStartIso: string,
  pending?: PendingAgentSignature
): Promise<bigint> {
  const { rows } = await query<{ total: string }>(
    `select coalesce(sum(value_wei), 0)::text as total
       from wallet_signatures s
      where principal_did = $1 and kind = 'transaction' and created_at >= $2
        and exists (select 1 from wallets w where w.id = s.wallet_id and w.kind = 'agent')
        and ${OTHER_AGENT_SIGNATURES}`,
    [did, windowStartIso, pending?.requestHash ?? null, pending?.operationHash ?? null]
  );
  return BigInt(rows[0]?.total ?? '0');
}

export async function bindCustodyBudgetReservation(args: {
  did: string;
  budgetId: string;
  valueWei: bigint;
  requestNonce: string;
  transaction: TransactionSerializable;
}): Promise<string> {
  if (
    !/^[0-9a-f]{32}$/.test(args.requestNonce) ||
    args.valueWei <= 0n ||
    args.transaction.value !== args.valueWei
  ) {
    throw new Error('custody budget reservation differs from final transaction');
  }
  const transaction = unsignedTransactionBytes(args.transaction);
  return withTransaction(async (client) => {
    const existing = await client.query<{
      id: string;
      budget_id: string;
      value_wei: string;
      transaction: string;
    }>(
      'select id, budget_id::text, value_wei::text, unsigned_transaction as transaction from custody_budget_reservations where did = $1 and request_nonce = $2 for update',
      [args.did, args.requestNonce]
    );
    if (existing.rows[0]) {
      const row = existing.rows[0];
      if (
        row.budget_id !== args.budgetId ||
        row.value_wei !== args.valueWei.toString() ||
        row.transaction !== transaction
      )
        throw new Error('custody budget reservation cannot be retargeted');
      return row.id;
    }
    const budget = await client.query<{ id: string }>(
      `select id::text from agent_budgets
      where id = $1 and did = $2 and active and expires_at > now() and spent_wei >= $3 and spent_wei <= cap_wei
        and token is null and (target_contract is null or lower(target_contract) = lower($4)) for update`,
      [args.budgetId, args.did, args.valueWei.toString(), args.transaction.to ?? null]
    );
    if (!budget.rows[0])
      throw new Error('custody budget reservation has no matching charged grant');
    const id = randomUUID();
    await client.query(
      `insert into custody_budget_reservations (id, did, budget_id, request_nonce, unsigned_transaction, value_wei)
      values ($1, $2, $3, $4, $5, $6)`,
      [id, args.did, args.budgetId, args.requestNonce, transaction, args.valueWei.toString()]
    );
    return id;
  });
}

export async function releaseCustodyBudgetReservation(
  id: string,
  did: string,
  transaction?: PoolClient
): Promise<void> {
  const refund = async (client: PoolClient) => {
    const selected = await client.query<{ budget_id: string; value_wei: string }>(
      'select budget_id::text, value_wei::text from custody_budget_reservations where id = $1 and did = $2 for update',
      [id, did]
    );
    const row = selected.rows[0];
    if (!row) return;
    const released = await client.query(
      `update agent_budgets set spent_wei = spent_wei - $3
      where id = $1 and did = $2 and spent_wei >= $3`,
      [row.budget_id, did, row.value_wei]
    );
    if (released.rowCount !== 1)
      throw new Error('charged custody budget reservation cannot be released');
    await client.query('delete from custody_budget_reservations where id = $1 and did = $2', [
      id,
      did,
    ]);
  };
  return transaction ? refund(transaction) : withTransaction(refund);
}

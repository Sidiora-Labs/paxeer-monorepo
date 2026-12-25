import type { PoolClient } from 'pg';
import { createPrivateKey, createPublicKey, sign, verify, type KeyObject } from 'node:crypto';
import { closeSync, constants, fstatSync, openSync, readFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { getPool } from '../db/pool.js';
import { loadRetainedWalletInventory, retainWalletInventory } from '../db/custodyInventory.js';
import { env } from '../env.js';
import { fromRlp, isAddress, parseTransaction, serializeTransaction, type TransactionSerializableEIP1559 } from 'viem';
import type {
  AuthorityPublicationReport,
  AuthorityPublicationStep,
} from '../attestor/client.js';

export interface WalletInventoryKey {
  key_id: string;
  epoch: number;
  curve: 'secp256k1' | 'ed25519';
  public_key: string;
  owner: string;
  operations: Array<'sign' | 'generate' | 'import' | 'refresh'>;
}
export interface WalletInventory {
  version: 1;
  iss: string;
  aud: 'wallet-custody-inventory';
  tenant: string;
  sequence: string;
  iat: number;
  exp: number;
  protocol: 'wallet';
  threshold: 3;
  members: Array<{ id: string; spki_sha256: string }>;
  keys: WalletInventoryKey[];
}

export class CustodyAuthorityError extends Error {
  readonly code = 'custody_authority_unavailable';
  readonly status = 503;
  readonly statusCode = 503;
  readonly replicationPending = true;
}

interface AuthorityLogger {
  warn(fields: Record<string, unknown>, message: string): void;
}

let authorityLogger: AuthorityLogger = {
  warn(fields, message) {
    console.warn(message, fields);
  },
};

export function setCustodyAuthorityLogger(logger: AuthorityLogger): void {
  authorityLogger = logger;
}

function authorityReport(target: CustodyAuthorityPublisher | undefined): AuthorityPublicationReport | null {
  const report = target && 'getAuthorityPublicationReport' in target
    ? (target as CustodyAuthorityPublisher & { getAuthorityPublicationReport?: () => AuthorityPublicationReport | null }).getAuthorityPublicationReport?.()
    : null;
  return report ?? null;
}

/** A database SQLSTATE or the error's class; never its text, which can name an agent or an address. */
function authorityCause(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code;
  if (typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code)) return `sqlstate_${code}`;
  return error instanceof Error && /^[A-Za-z]{1,40}$/.test(error.name) ? error.name : 'other';
}

function logAuthorityFailure(
  step: AuthorityPublicationStep,
  target: CustodyAuthorityPublisher | undefined,
  error: unknown
): void {
  // The members' report is this publish's own only once the servers were asked.
  const report = step === 'member_answer' ? authorityReport(target) : null;
  authorityLogger.warn(
    {
      step: report?.step ?? step,
      cause: authorityCause(error),
      members: report?.members ?? [],
    },
    'custody authority publication failed'
  );
}

type AuthorityRow = {
  principal: Record<string, any>;
  authority_rank: number;
  wallet_present: boolean;
  normalized_public_key: string;
};

function authorityRowOrder(a: AuthorityRow, b: AuthorityRow): number {
  return a.authority_rank - b.authority_rank;
}

function validAmount(value: unknown): value is string {
  if (typeof value !== 'string' || !/^(0|[1-9][0-9]*)$/.test(value)) return false;
  try {
    return BigInt(value) <= ((1n << 256n) - 1n);
  } catch {
    return false;
  }
}

function validInt64(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= -9_223_372_036_854_775_808 && value <= 9_223_372_036_854_775_807;
}

function validUint32(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 0xffff_ffff;
}

function validReservationTransaction(raw: unknown, value: string): boolean {
  if (typeof raw !== 'string' || !/^0x[0-9a-fA-F]+$/.test(raw)) return false;
  try {
    const parsed = parseTransaction(raw as `0x${string}`);
    const type = parsed.type;
    const fields = type === 'legacy' ? fromRlp(raw as `0x${string}`) : fromRlp(`0x${raw.slice(4)}` as `0x${string}`);
    const expectedFields = type === 'legacy' ? 9 : type === 'eip2930' ? 11 : type === 'eip1559' ? 12 : type === 'eip7702' ? 13 : -1;
    if (expectedFields < 0 || !Array.isArray(fields) || fields.length !== expectedFields) return false;
    return parsed.value === BigInt(value) && parsed.chainId === env.HYPERPAXEER_CHAIN_ID;
  } catch {
    return false;
  }
}

function validAuthorityPrincipal(principal: Record<string, any>): string | null {
  const publicKey = principal.public_key;
  if (typeof publicKey !== 'string' || !/^[0-9a-f]{64}$/.test(publicKey)) return 'invalid_public_key';
  if (
    typeof principal.did !== 'string' ||
    !/^did:matrix:[A-Za-z0-9_-]{1,128}:[0-9a-f]{16}$/.test(principal.did) ||
    !principal.did.endsWith(`:${publicKey.slice(0, 16)}`)
  )
    return 'invalid_did';
  if (
    typeof principal.owner_subject !== 'string' ||
    principal.owner_subject.trim() !== principal.owner_subject ||
    Buffer.byteLength(principal.owner_subject, 'utf8') > 256
  )
    return 'invalid_owner_subject';
  const keyIds = principal.key_ids;
  if (!Array.isArray(keyIds) || keyIds.some((id: unknown) => typeof id !== 'string' || id.length === 0))
    return 'invalid_key_id';
  if (new Set(keyIds).size !== keyIds.length) return 'invalid_key_id';
  const policy = principal.policy;
  if (
    !policy ||
    !['read_only', 'trade_only', 'full'].includes(policy.mode) ||
    !Number.isInteger(policy.daily_reset_utc_hour) ||
    policy.daily_reset_utc_hour < 0 ||
    policy.daily_reset_utc_hour > 23 ||
    !Number.isInteger(policy.rate_limit_per_min) ||
    !validUint32(policy.rate_limit_per_min) ||
    policy.rate_limit_per_min === 0 ||
    typeof policy.allow_native_transfer !== 'boolean' ||
    typeof policy.withdrawal_allowlist_only !== 'boolean'
  )
    return 'invalid_policy';
  for (const amount of [policy.max_tx_value_wei, policy.max_daily_value_wei, policy.max_approve_wei, principal.legacy_spent])
    if (!validAmount(amount)) return 'invalid_amount';
  if (!validInt64(principal.legacy_window) || !validUint32(principal.legacy_recent_requests)) return 'invalid_legacy';
  const rules = principal.rules;
  if (!Array.isArray(rules)) return 'invalid_rule';
  for (const rule of rules) {
    if (!['allow', 'deny'].includes(rule.effect) || !['contract', 'selector', 'token', 'address', 'withdrawal'].includes(rule.subject))
      return 'invalid_rule';
    if (typeof rule.value !== 'string' || rule.value !== rule.value.toLowerCase()) return 'invalid_rule';
    if (rule.subject === 'selector') {
      if (!/^0x[0-9a-f]{8}$/.test(rule.value)) return 'invalid_rule';
    } else if (!isAddress(rule.value, { strict: false })) return 'invalid_rule';
    if (rule.max_value_wei !== null && rule.max_value_wei !== undefined && !validAmount(rule.max_value_wei))
      return 'invalid_rule';
  }
  const budgets = principal.budgets;
  if (!Array.isArray(budgets)) return 'invalid_budget';
  const budgetIds = new Set<string>();
  for (const budget of budgets) {
    if (typeof budget.id !== 'string' || budget.id.length === 0 || budgetIds.has(budget.id) || !validInt64(budget.expires_at) || budget.expires_at <= 0)
      return 'invalid_budget';
    budgetIds.add(budget.id);
    if (!validAmount(budget.cap_wei) || !validAmount(budget.spent_wei) || BigInt(budget.spent_wei) > BigInt(budget.cap_wei))
      return 'invalid_budget';
    if (budget.target_contract !== null && (!isAddress(budget.target_contract, { strict: false }))) return 'invalid_budget';
    if (budget.token !== null && (!isAddress(budget.token, { strict: false }))) return 'invalid_budget';
  }
  if (!Array.isArray(principal.reservations)) return 'invalid_reservation';
  const reservationIds = new Set<string>();
  for (const reservation of principal.reservations) {
    if (
      typeof reservation.id !== 'string' ||
      reservation.id.length === 0 ||
      reservationIds.has(reservation.id) ||
      !budgetIds.has(reservation.budget_id) ||
      typeof reservation.transaction !== 'string' ||
      !/^0x[0-9a-fA-F]+$/.test(reservation.transaction) ||
      !validAmount(reservation.value) ||
      BigInt(reservation.value) <= 0n
    )
      return 'invalid_reservation';
    reservationIds.add(reservation.id);
    try {
      if (!validReservationTransaction(reservation.transaction, reservation.value)) return 'invalid_reservation';
    } catch {
      return 'invalid_reservation';
    }
  }
  return null;
}

const frozenAuthorityReasons = new Set([
  'invalid_policy',
  'invalid_amount',
  'invalid_legacy',
  'invalid_rule',
  'invalid_budget',
  'invalid_reservation',
]);

function frozenPrincipal(principal: Record<string, any>): Record<string, any> {
  return {
    ...principal,
    frozen: true,
    policy: {
      mode: 'read_only',
      max_tx_value_wei: '0',
      max_daily_value_wei: '0',
      rate_limit_per_min: 1,
      max_approve_wei: '0',
      daily_reset_utc_hour: 0,
      allow_native_transfer: false,
      withdrawal_allowlist_only: true,
    },
    rules: [],
    budgets: [],
    reservations: [],
    legacy_spent: '0',
    legacy_recent_requests: 0,
    legacy_window: validInt64(principal.legacy_window) ? principal.legacy_window : 0,
  };
}

export function filterAuthorityRows(
  rows: AuthorityRow[],
  limit = 65_536,
  invalidReservationDids: ReadonlySet<string> = new Set()
): { rows: AuthorityRow[]; counts: Record<string, number>; frozen: Record<string, number> } {
  const counts: Record<string, number> = {};
  const frozenCounts: Record<string, number> = {};
  const add = (reason: string, amount = 1): void => { counts[reason] = (counts[reason] ?? 0) + amount; };
  const ordered = [...rows].sort(authorityRowOrder);
  const byPublicKey = new Set<string>();
  const byKeyId = new Set<string>();
  const kept = new Set<AuthorityRow>();
  for (const row of ordered) {
    const fault = validAuthorityPrincipal(row.principal);
    const invalid = invalidReservationDids.has(row.principal.did) && (!fault || frozenAuthorityReasons.has(fault))
      ? 'invalid_reservation'
      : fault;
    if (invalid && !frozenAuthorityReasons.has(invalid)) {
      add(invalid);
      continue;
    }
    const duplicatePublicKey = byPublicKey.has(row.normalized_public_key);
    const duplicateKeyId = Array.isArray(row.principal.key_ids) &&
      (row.principal.key_ids as unknown[]).some((id) => typeof id === 'string' && byKeyId.has(id));
    if (duplicatePublicKey) {
      add('duplicate_public_key');
      continue;
    }
    if (duplicateKeyId) {
      add('duplicate_key_id');
      continue;
    }
    byPublicKey.add(row.normalized_public_key);
    if (Array.isArray(row.principal.key_ids))
      for (const id of row.principal.key_ids as string[]) byKeyId.add(id);
    if (invalid) {
      frozenCounts[invalid] = (frozenCounts[invalid] ?? 0) + 1;
      row.principal = frozenPrincipal(row.principal);
    }
    kept.add(row);
  }
  const selectedByRank = ordered.filter((row) => kept.has(row));
  const selected = new Set(selectedByRank.slice(0, limit));
  if (selectedByRank.length > limit) add('principal_limit', selectedByRank.length - limit);
  return {
    rows: rows.filter((row) => selected.has(row)),
    counts,
    frozen: frozenCounts,
  };
}

function producerKey(): KeyObject {
  const path = env.WALLET_IDENTITY_BINDING_PRIVATE_KEY_FILE;
  if (!path || !isAbsolute(path) || !env.WALLET_IDENTITY_BINDING_TENANT)
    throw new CustodyAuthorityError('wallet identity producer is not configured');
  let descriptor: number | undefined;
  try {
    descriptor = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
    const metadata = fstatSync(descriptor);
    if (
      !metadata.isFile() ||
      metadata.nlink !== 1 ||
      (metadata.mode & 0o777) !== 0o600 ||
      metadata.uid !== process.getuid?.() ||
      metadata.size < 1 ||
      metadata.size > 16_384
    )
      throw new Error('invalid producer file');
    const key = createPrivateKey(readFileSync(descriptor));
    if (key.asymmetricKeyType !== 'ec' || key.asymmetricKeyDetails?.namedCurve !== 'prime256v1')
      throw new Error('invalid producer key');
    return key;
  } catch {
    throw new CustodyAuthorityError('wallet identity producer is unavailable');
  } finally {
    if (descriptor !== undefined) closeSync(descriptor);
  }
}

function encodeSigned(payload: unknown): string {
  const header = Buffer.from(
    JSON.stringify({ alg: 'ES256', typ: 'wallet-custody-authority+jwt' })
  ).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const input = `${header}.${body}`;
  if (Buffer.byteLength(input) > 1_900_000)
    throw new CustodyAuthorityError('custody snapshot exceeds bound');
  const signature = sign('sha256', Buffer.from(input, 'ascii'), {
    key: producerKey(),
    dsaEncoding: 'ieee-p1363',
  });
  return `${input}.${signature.toString('base64url')}`;
}

let inventoryHighWater = 0n;
let inventoryTokenAtHighWater: string | null = null;
export function verifyWalletInventory(token: string): WalletInventory {
  try {
    const pub = env.WALLET_CUSTODY_INVENTORY_PUBLIC_KEY_FILE;
    if (!pub || !env.WALLET_IDENTITY_BINDING_TENANT) throw new Error('missing inventory authority');
    if (Buffer.byteLength(token) > 2_097_152) throw new Error('inventory exceeds bound');
    const parts = token.split('.');
    if (parts.length !== 3 || parts.some((v) => !/^[A-Za-z0-9_-]+$/.test(v)))
      throw new Error('invalid inventory');
    const header = JSON.parse(Buffer.from(parts[0]!, 'base64url').toString('utf8')) as Record<
      string,
      unknown
    >;
    if (
      Object.keys(header).sort().join(',') !== 'alg,typ' ||
      header.alg !== 'ES256' ||
      header.typ !== 'wallet-custody-inventory+jwt'
    )
      throw new Error('invalid inventory signature type');
    const publicKey = createPublicKey(readFileSync(pub));
    if (
      publicKey.asymmetricKeyType !== 'ec' ||
      publicKey.asymmetricKeyDetails?.namedCurve !== 'prime256v1'
    )
      throw new Error('invalid inventory authority');
    const sig = Buffer.from(parts[2]!, 'base64url');
    if (
      sig.length !== 64 ||
      !verify(
        'sha256',
        Buffer.from(`${parts[0]}.${parts[1]}`, 'ascii'),
        { key: publicKey, dsaEncoding: 'ieee-p1363' },
        sig
      )
    )
      throw new Error('invalid inventory signature');
    const inventory = JSON.parse(
      Buffer.from(parts[1]!, 'base64url').toString('utf8')
    ) as WalletInventory;
    const now = Math.floor(Date.now() / 1000);
    if (
      inventory.version !== 1 ||
      inventory.iss !== `${env.SUPABASE_URL.replace(/\/$/, '')}/auth/v1` ||
      inventory.tenant !== env.WALLET_IDENTITY_BINDING_TENANT ||
      inventory.aud !== 'wallet-custody-inventory' ||
      inventory.protocol !== 'wallet' ||
      inventory.threshold !== 3 ||
      typeof inventory.sequence !== 'string' ||
      !/^[1-9][0-9]{0,19}$/.test(inventory.sequence) ||
      BigInt(inventory.sequence) > 18_446_744_073_709_551_615n ||
      !Number.isSafeInteger(inventory.iat) ||
      !Number.isSafeInteger(inventory.exp) ||
      inventory.iat > now ||
      inventory.exp <= now ||
      inventory.exp <= inventory.iat ||
      inventory.exp - inventory.iat > 2_592_000 ||
      !Array.isArray(inventory.members) ||
      inventory.members.length !== 5 ||
      !Array.isArray(inventory.keys) ||
      inventory.keys.length > 65_536
    )
      throw new Error('inventory scope or lifetime invalid');
    const ids = new Set<string>();
    const pins = new Set<string>();
    const keys = new Set<string>();
    for (const member of inventory.members) {
      if (
        !member.id ||
        typeof member.id !== 'string' ||
        ids.has(member.id) ||
        !/^[0-9a-f]{64}$/.test(member.spki_sha256) ||
        pins.has(member.spki_sha256)
      )
        throw new Error('inventory members invalid');
      ids.add(member.id);
      pins.add(member.spki_sha256);
    }
    for (const entry of inventory.keys) {
      if (
        !entry.key_id ||
        keys.has(entry.key_id) ||
        !entry.owner ||
        !Number.isSafeInteger(entry.epoch) ||
        entry.epoch < 0 ||
        !['secp256k1', 'ed25519'].includes(entry.curve) ||
        !Array.isArray(entry.operations) ||
        !entry.operations.length ||
        new Set(entry.operations).size !== entry.operations.length ||
        entry.operations.some((op) => !['sign', 'generate', 'import', 'refresh'].includes(op))
      )
        throw new Error('inventory key invalid');
      if (entry.public_key === '') {
        if (
          entry.epoch !== 0 ||
          entry.operations.length !== 1 ||
          entry.operations[0] !== 'generate'
        )
          throw new Error('inventory generation admission invalid');
      } else if (
        !(entry.curve === 'ed25519' ? /^[0-9a-f]{64}$/ : /^04[0-9a-f]{128}$/).test(entry.public_key)
      )
        throw new Error('inventory public key invalid');
      keys.add(entry.key_id);
    }
    return inventory;
  } catch {
    throw new CustodyAuthorityError(
      'approved wallet custody inventory is missing, stale or inconsistent'
    );
  }
}

let retainedInventoryToken: string | null = null;
let retainedInventorySequence = 0n;
let inventoryRefreshError: unknown = null;
let inventoryRefreshTimer: NodeJS.Timeout | null = null;
let inventoryRefreshPending: Promise<void> | null = null;

export function currentWalletInventory(): { token: string; inventory: WalletInventory } {
  if (inventoryRefreshError)
    throw new CustodyAuthorityError('retained wallet custody inventory is unavailable');
  const candidates: Array<{ token: string; inventory: WalletInventory }> = [];
  try {
    const file = env.WALLET_CUSTODY_INVENTORY_FILE;
    if (file) {
      const token = readFileSync(file, 'utf8').trim();
      candidates.push({ token, inventory: verifyWalletInventory(token) });
    }
  } catch {
    if (!retainedInventoryToken)
      throw new CustodyAuthorityError(
        'approved wallet custody inventory is missing, stale or inconsistent'
      );
  }
  if (retainedInventoryToken)
    candidates.push({
      token: retainedInventoryToken,
      inventory: verifyWalletInventory(retainedInventoryToken),
    });
  candidates.sort((a, b) =>
    a.inventory.sequence === b.inventory.sequence
      ? 0
      : BigInt(a.inventory.sequence) > BigInt(b.inventory.sequence)
        ? -1
        : 1
  );
  const selected = candidates[0];
  if (!selected)
    throw new CustodyAuthorityError('approved wallet custody inventory is unavailable');
  const sequence = BigInt(selected.inventory.sequence);
  if (
    sequence < inventoryHighWater ||
    sequence < retainedInventorySequence ||
    (sequence === inventoryHighWater && inventoryTokenAtHighWater !== selected.token) ||
    candidates.some(
      (candidate) =>
        candidate.inventory.sequence === selected.inventory.sequence &&
        candidate.token !== selected.token
    )
  )
    throw new CustodyAuthorityError('wallet custody inventory rollback or conflict');
  inventoryHighWater = sequence;
  inventoryTokenAtHighWater = selected.token;
  return selected;
}

export function loadWalletInventory(): WalletInventory {
  return currentWalletInventory().inventory;
}

export async function refreshWalletInventory(client?: PoolClient): Promise<void> {
  try {
    const retained = await loadRetainedWalletInventory(client);
    const sequence = BigInt(retained.inventory_sequence);
    if (
      retained.inventory_token &&
      verifyWalletInventory(retained.inventory_token).sequence !== retained.inventory_sequence
    )
      throw new CustodyAuthorityError('retained wallet custody inventory sequence differs');
    if (sequence >= retainedInventorySequence) {
      if (
        sequence === retainedInventorySequence &&
        retainedInventoryToken &&
        retainedInventoryToken !== retained.inventory_token
      )
        throw new CustodyAuthorityError('retained wallet custody inventory conflicts');
      retainedInventoryToken = retained.inventory_token;
      retainedInventorySequence = sequence;
    }
    inventoryRefreshError = null;
    loadWalletInventory();
  } catch (error) {
    inventoryRefreshError = error;
    throw error;
  }
}

export async function startWalletInventoryRefresh(): Promise<void> {
  await refreshWalletInventory();
  if (inventoryRefreshTimer) return;
  inventoryRefreshTimer = setInterval(() => {
    if (inventoryRefreshPending) return;
    inventoryRefreshPending = refreshWalletInventory()
      .catch(() => undefined)
      .finally(() => {
        inventoryRefreshPending = null;
      });
  }, env.WALLET_CUSTODY_INVENTORY_REFRESH_INTERVAL_MS);
  inventoryRefreshTimer.unref();
}

export async function stopWalletInventoryRefresh(): Promise<void> {
  if (inventoryRefreshTimer) clearInterval(inventoryRefreshTimer);
  inventoryRefreshTimer = null;
  await inventoryRefreshPending;
}

export interface InventoryMemberResult {
  node_id: string | null;
  sequence: string | null;
  error?: string;
}

export interface CustodyInventoryPublisher {
  publishInventory(token: string, sequence: string): Promise<InventoryMemberResult[]>;
}

export class CustodyInventoryConflictError extends Error {
  readonly code = 'custody_inventory_sequence_conflict';
  readonly statusCode = 409;
}

export async function admitWalletInventory(
  token: string,
  target?: CustodyInventoryPublisher
): Promise<{
  sequence: string;
  members: InventoryMemberResult[];
  retained: boolean;
}> {
  const candidate = verifyWalletInventory(token);
  if (!target) {
    const { defaultWalletAttestors } = await import('../db/wallets.js');
    target = defaultWalletAttestors() ?? undefined;
    if (!target) throw new CustodyAuthorityError('wallet attestors are unavailable');
  }
  const client = await getPool().connect();
  let locked = false;
  let transaction = false;
  try {
    await client.query('select pg_advisory_lock(1380012884, 13)');
    locked = true;
    await refreshWalletInventory(client);
    const current = currentWalletInventory();
    if (
      BigInt(candidate.sequence) < BigInt(current.inventory.sequence) ||
      (candidate.sequence === current.inventory.sequence && current.token !== token)
    )
      throw new CustodyInventoryConflictError('inventory sequence must advance');
    const members = await target.publishInventory(token, candidate.sequence);
    const retained =
      members.length === 5 &&
      members.every(
        (member) =>
          !member.error &&
          member.sequence === candidate.sequence &&
          candidate.members.some((approved) => approved.id === member.node_id)
      ) &&
      new Set(members.map((member) => member.node_id)).size === 5;
    if (retained) {
      await client.query('begin');
      transaction = true;
      await retainWalletInventory(client, token, candidate.sequence);
      await client.query('commit');
      transaction = false;
      await refreshWalletInventory(client);
    }
    return { sequence: candidate.sequence, members, retained };
  } catch (error) {
    if (transaction) await client.query('rollback');
    throw error;
  } finally {
    try {
      if (locked) await client.query('select pg_advisory_unlock(1380012884, 13)');
    } catch (error) {
      client.release(true);
      throw error;
    }
    client.release();
  }
}

export function findWalletInventoryKey(
  inventory: WalletInventory,
  keyId: string,
  operation: WalletInventoryKey['operations'][number],
  owner?: string
): WalletInventoryKey | undefined {
  const entry = inventory.keys.find((key) => key.key_id === keyId);
  return entry &&
    entry.operations.includes(operation) &&
    (owner === undefined || entry.owner === owner)
    ? entry
    : undefined;
}

export function requireInventoryKey(
  keyId: string,
  operation: WalletInventoryKey['operations'][number],
  owner?: string
): WalletInventoryKey {
  const entry = findWalletInventoryKey(loadWalletInventory(), keyId, operation, owner);
  if (!entry)
    throw new CustodyAuthorityError(
      `owner-approved wallet inventory does not admit ${operation} for ${keyId}`
    );
  return entry;
}

export interface CustodyAuthorityPublisher {
  publishAuthority(token: string, sequence: string, required: 3 | 5): Promise<void>;
}

export async function publishCustodyAuthority(
  target?: CustodyAuthorityPublisher,
  required: 3 | 5 = 5
): Promise<string> {
  if (env.ATTESTOR_ENDPOINTS.length !== 5 || env.ATTESTOR_QUORUM !== 3)
    throw new CustodyAuthorityError(
      'wallet custody requires the approved five-member, threshold-three inventory'
    );
  if (!target) {
    const { defaultWalletAttestors } = await import('../db/wallets.js');
    const configured = defaultWalletAttestors();
    if (!configured) throw new CustodyAuthorityError('wallet attestors are unavailable');
    target = configured;
  }
  const client = await getPool().connect();
  let locked = false;
  let transaction = false;
  let failureStep: AuthorityPublicationStep = 'database_state';
  try {
    failureStep = 'inventory';
    await client.query(`select pg_advisory_lock(1380012884, 13)`);
    locked = true;
    await refreshWalletInventory(client);
    const inventory = loadWalletInventory();
    failureStep = 'database_state';
    await client.query('begin isolation level repeatable read');
    transaction = true;
    const prior = await client.query<{ sequence: string; inventory_sequence: string }>(
      `select sequence::text, inventory_sequence::text from wallet_custody_authority where singleton = true for update`
    );
    if (!prior.rows[0])
      throw new CustodyAuthorityError('custody authority durable state is unavailable');
    if (BigInt(inventory.sequence) < BigInt(prior.rows[0].inventory_sequence))
      throw new CustodyAuthorityError('custody inventory rollback');
    const sequence = (BigInt(prior.rows[0].sequence) + 1n).toString();
    const { rows } = await client.query<AuthorityRow>(
      `
      select jsonb_build_object(
        'did', a.did, 'public_key', lower(regexp_replace(a.public_key, '^0x', '')),
        'owner_subject', coalesce(a.owner_user_id::text, ''),
        'frozen', a.is_frozen or coalesce(w.is_disabled, false) or w.archived_at is not null,
        'key_ids', to_jsonb(array_remove(array[w.attestor_key_id, w.layerx_key_id], null)),
        'policy', jsonb_build_object('mode', p.mode,
          'max_tx_value_wei', coalesce(p.max_tx_value_wei::text, $1),
          'max_daily_value_wei', coalesce(p.max_daily_value_wei::text, $2),
          'rate_limit_per_min', coalesce(p.rate_limit_per_min, $3::int),
          'max_approve_wei', coalesce(p.max_approve_wei::text, $4),
          'allow_native_transfer', p.allow_native_transfer, 'withdrawal_allowlist_only', p.withdrawal_allowlist_only,
          'daily_reset_utc_hour', p.daily_reset_utc_hour),
        'rules', coalesce((select jsonb_agg(jsonb_build_object('effect', r.effect, 'subject', r.subject,
          'value', lower(r.value), 'max_value_wei', r.max_value_wei::text) order by r.id)
          from agent_policy_rules r where r.did = a.did), '[]'::jsonb),
        'budgets', coalesce((select jsonb_agg(jsonb_build_object('id', b.id::text,
          'target_contract', b.target_contract, 'token', b.token, 'cap_wei', b.cap_wei::text,
          'spent_wei', b.spent_wei::text, 'expires_at', floor(extract(epoch from b.expires_at))::bigint) order by b.id)
          from agent_budgets b where b.did = a.did and b.active and b.expires_at > now()), '[]'::jsonb)
      ) as principal,
      row_number() over (order by (w.id is not null) desc, a.created_at asc, a.did collate "C")::int as authority_rank,
      (w.id is not null) as wallet_present,
      lower(regexp_replace(a.public_key, '^0x', '')) as normalized_public_key
      from agent_principals a left join wallets w on w.id = a.wallet_id and w.kind = 'agent'
      join agent_policies p on p.did = a.did
      order by a.did`,
      [
        env.AGENT_DEFAULT_MAX_TX_VALUE_WEI.toString(),
        env.AGENT_DEFAULT_MAX_DAILY_VALUE_WEI.toString(),
        env.AGENT_DEFAULT_RATE_LIMIT_PER_MINUTE,
        env.AGENT_DEFAULT_MAX_APPROVE_WEI.toString(),
      ]
    );
    const legacy = await client.query<{
      did: string;
      value: string;
      recent: number;
      window: string;
    }>(`
      select a.did, coalesce(sum(s.value_wei) filter (where s.kind = 'transaction' and s.created_at >= boundary.start), 0)::text as value,
        count(s.id) filter (where s.created_at >= now() - interval '60 seconds')::int as recent,
        extract(epoch from boundary.start)::bigint::text as window
      from agent_principals a join agent_policies p on p.did = a.did
      left join wallets w on w.id = a.wallet_id
      cross join lateral (select (date_trunc('day', now() at time zone 'UTC') + p.daily_reset_utc_hour * interval '1 hour') at time zone 'UTC' as reset) clock
      cross join lateral (select clock.reset - case when clock.reset > now() then interval '1 day' else interval '0 days' end as start) boundary
      left join wallet_signatures s on s.principal_did = a.did and s.wallet_id = w.id and s.created_at >= now() - interval '24 hours'
        and s.created_at < coalesce(w.migrated_at, 'infinity'::timestamptz)
      group by a.did, boundary.start`);
    for (const row of rows) {
      const history = legacy.rows.find((entry) => entry.did === row.principal.did);
      if (!history) throw new CustodyAuthorityError('agent policy history is unavailable');
      row.principal.legacy_spent = history.value;
      row.principal.legacy_window = Number(history.window);
      row.principal.legacy_recent_requests = history.recent;
    }
    const bound = await client.query<{
      did: string;
      id: string;
      budget_id: string;
      value: string;
      transaction: string;
    }>(`
      select r.did, r.id::text, r.budget_id::text, r.value_wei::text as value, r.unsigned_transaction as transaction
        from custody_budget_reservations r join agent_budgets b on b.id = r.budget_id and b.did = r.did
        where b.active and b.expires_at > now() order by r.id`);
    const actions = await client.query<{
      did: string;
      id: string;
      budget_id: string;
      value: string;
      execution: Record<string, { draft?: Record<string, unknown> }> | null;
    }>(`
      select a.did, a.id, a.reserved_budget_id as budget_id, a.reserved_value_wei::text as value,
        a.request->'_execution' as execution from agent_actions a
        join agent_budgets b on b.id::text = a.reserved_budget_id and b.did = a.did
        where b.active and b.expires_at > now() and a.terminal_at is null and a.reserved_value_wei > 0 order by a.id`);
    const invalidReservationDids = new Set<string>();
    for (const action of actions.rows) {
      const draft = action.execution?.call?.draft;
      if (!draft || String(draft.value) !== action.value) continue;
      try {
        const tx: TransactionSerializableEIP1559 = {
          type: 'eip1559',
          chainId: Number(draft.chainId),
          to: String(draft.to).toLowerCase() as `0x${string}`,
          data: String(draft.data) as `0x${string}`,
          value: BigInt(String(draft.value)),
          nonce: Number(draft.nonce),
          gas: BigInt(String(draft.gas)),
          maxFeePerGas: BigInt(String(draft.maxFeePerGas)),
          maxPriorityFeePerGas: BigInt(String(draft.maxPriorityFeePerGas)),
        };
        bound.rows.push({
          did: action.did,
          id: `action:${action.id}:call`,
          budget_id: action.budget_id,
          value: action.value,
          transaction: serializeTransaction(tx, { r: '0x0', s: '0x0', yParity: 0 }),
        });
      } catch {
        invalidReservationDids.add(action.did);
      }
    }
    for (const row of rows)
      row.principal.reservations = bound.rows
        .filter((entry) => entry.did === row.principal.did)
        .map(({ id, budget_id, value, transaction }) => ({ id, budget_id, value, transaction }));
    const filtered = filterAuthorityRows(rows, 65_536, invalidReservationDids);
    if (Object.keys(filtered.counts).length > 0 || Object.keys(filtered.frozen).length > 0)
      authorityLogger.warn(
        { step: 'filter', filtered: filtered.counts, frozen: filtered.frozen },
        'custody authority rows left out'
      );
    const now = Math.floor(Date.now() / 1000);
    failureStep = 'signing';
    const token = encodeSigned({
      version: 1,
      iss: `${env.SUPABASE_URL.replace(/\/$/, '')}/auth/v1`,
      aud: 'wallet-custody-authority',
      tenant: env.WALLET_IDENTITY_BINDING_TENANT,
      sequence,
      iat: now,
      exp: now + 60,
      principals: filtered.rows.map((row) => row.principal),
    });
    await client.query(
      `update wallet_custody_authority set sequence = $1, inventory_sequence = $2,
      snapshot = $3, inventory_token = $4, published_at = null, acknowledged_participants = 0, updated_at = now() where singleton = true`,
      [sequence, inventory.sequence, token, currentWalletInventory().token]
    );
    await client.query('commit');
    transaction = false;
    failureStep = 'member_answer';
    await target.publishAuthority(token, sequence, required);
    await client.query(
      `update wallet_custody_authority set published_at = now(), acknowledged_participants = $2 where singleton = true and sequence = $1`,
      [sequence, required]
    );
    return sequence;
  } catch (error) {
    logAuthorityFailure(failureStep, target, error);
    if (transaction) await client.query('rollback').catch(() => undefined);
    if (error instanceof CustodyAuthorityError) throw error;
    throw new CustodyAuthorityError(
      `custody authority snapshot was not durably accepted by ${required} approved participants`,
      { cause: error }
    );
  } finally {
    try {
      if (locked) await client.query(`select pg_advisory_unlock(1380012884, 13)`);
    } catch (error) {
      client.release(true);
      throw error;
    }
    client.release();
  }
}

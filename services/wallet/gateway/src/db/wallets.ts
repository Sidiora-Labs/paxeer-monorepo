import { createHash, randomUUID } from 'node:crypto';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import type { Hex, TransactionSerializable, TypedDataDefinition } from 'viem';
import { keccak256, parseSignature, parseTransaction } from 'viem';
import {
  AttestorQuorumError,
  AttestorTokenError,
  attestorClientFromConfig,
  attestorSigner,
  constructionDigest,
  type AttestorClient,
  type Authorisation,
  type SignResult,
} from '../attestor/client.js';
import type { SignBody, SignedPayload } from '../provision/bind.js';
import type { PoolClient } from 'pg';
import { env } from '../env.js';
import { encrypt, decrypt, loadMasterKey } from '../crypto.js';
import { getPool, query, withTransaction, signingSessionClient } from './pool.js';
import { recordSigningAudit, type AuditKind } from '../audit.js';
import {
  reconcileSignature,
  withSignatureAccounting,
  type SignatureAccountingContext,
} from './signatureAccounting.js';

/**
 * Wallet repository — owns the encrypted private-key lifecycle on our local
 * Postgres. Queries are strictly parameterised (no string interpolation).
 *
 * Plaintext private keys NEVER leave this module. Callers receive either:
 *   - a `SigningAccount` (for in-memory signing within one request), or
 *   - a `PublicWallet` (for read-only callers).
 *
 * The `SigningAccount` holds the plaintext key in memory only for the caller's
 * await chain; it is discarded when the request returns. There is no
 * persistent in-memory cache.
 */

export type WalletKind = 'standard' | 'funded' | 'agent';

/**
 * Deterministic synthetic user_id for an agent's dedicated wallet.
 *
 * `wallets.user_id` is a UUID with a UNIQUE(user_id, kind) index and NO
 * cross-DB foreign key (see migrations/001_init.sql). Agents are not Supabase
 * users, so we derive a stable UUID from the DID: sha256("…:<did>") truncated
 * to 16 bytes with the version/variant bits set. This gives every agent DID
 * exactly one kind='agent' wallet, reusing the full encrypt/sign/provision
 * machinery below with zero schema change — and it can never collide with a
 * real Supabase user UUID namespace.
 */
export function agentWalletUserId(did: string): string {
  const h = createHash('sha256').update(`paxeer-agent-wallet:${did}`).digest();
  const b = Buffer.from(h.subarray(0, 16));
  b[6] = (b[6]! & 0x0f) | 0x80; // version 8 (custom/name-based)
  b[8] = (b[8]! & 0x3f) | 0x80; // RFC 4122 variant
  const hex = b.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

export interface WalletRow {
  id: string;
  user_id: string;
  address: `0x${string}`;
  encrypted_private_key: string | null;
  key_version: number;
  chain_id: number;
  kind: WalletKind;
  created_at: string;
  last_used_at: string | null;
  is_disabled: boolean;
  disabled_reason: string | null;
}

export interface PublicWallet {
  id: string;
  address: `0x${string}`;
  chain_id: number;
  kind: WalletKind;
  created_at: string;
  last_used_at: string | null;
}

function toPublic(row: WalletRow): PublicWallet {
  return {
    id: row.id,
    address: row.address,
    chain_id: row.chain_id,
    kind: row.kind,
    created_at: row.created_at,
    last_used_at: row.last_used_at,
  };
}

/**
 * Look up the wallet for a user. Returns null if none exists yet.
 *
 * `kind` defaults to 'standard'. Archived rows are never returned.
 */
export async function findWalletByUserId(
  userId: string,
  kind: WalletKind = 'standard',
): Promise<WalletRow | null> {
  const { rows } = await query<WalletRow>(
    `select id, user_id, address, encrypted_private_key, key_version, chain_id, kind,
            created_at, last_used_at, is_disabled, disabled_reason
       from wallets
      where user_id = $1 and kind = $2 and archived_at is null
      limit 1`,
    [userId, kind],
  );
  return rows[0] ?? null;
}

export interface SigningWallet {
  row: WalletRow;
  migratedAt: string | null;
  attestorKeyId: string | null;
}

export async function loadWalletForSigning(
  client: PoolClient,
  userId: string,
  kind: WalletKind = 'standard',
): Promise<SigningWallet | null> {
  const { rows } = await client.query<
    WalletRow & { migrated_at: string | null; attestor_key_id: string | null }
  >(
    `select id, user_id, address, encrypted_private_key, key_version, chain_id, kind,
            created_at, last_used_at, is_disabled, disabled_reason, migrated_at, attestor_key_id
       from wallets
      where user_id = $1 and kind = $2 and archived_at is null
      limit 1
      for share`,
    [userId, kind],
  );
  const r = rows[0];
  if (!r) return null;
  const { migrated_at, attestor_key_id, ...row } = r;
  return { row, migratedAt: migrated_at, attestorKeyId: attestor_key_id };
}

export async function findWalletByAddress(address: string): Promise<WalletRow | null> {
  const { rows } = await query<WalletRow>(
    `select id, user_id, address, encrypted_private_key, key_version, chain_id, kind,
            created_at, last_used_at, is_disabled, disabled_reason
       from wallets
      where lower(address) = lower($1) and archived_at is null
      limit 1`,
    [address],
  );
  return rows[0] ?? null;
}

export type ArchivedWalletLookup =
  { id: string } | { address: string } | { userId: string; kind: WalletKind };

export interface ArchivedWalletRefusal {
  status: 410;
  body: {
    error: 'wallet_archived';
    message: string;
    wallet_id: string;
    address: `0x${string}`;
  };
}

const UUID_TEXT_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ADDRESS_TEXT_RE = /^0x[0-9a-fA-F]{40}$/;

export async function findArchivedWallet(
  lookup: ArchivedWalletLookup,
  connection?: PoolClient,
): Promise<{ id: string; address: `0x${string}`; archived_at: string } | null> {
  let id: string | null = null;
  let address: string | null = null;
  let userId: string | null = null;
  let kind: WalletKind | null = null;
  if ('id' in lookup) {
    if (!UUID_TEXT_RE.test(lookup.id)) return null;
    id = lookup.id;
  } else if ('address' in lookup) {
    if (!ADDRESS_TEXT_RE.test(lookup.address)) return null;
    address = lookup.address;
  } else {
    if (!UUID_TEXT_RE.test(lookup.userId)) return null;
    userId = lookup.userId;
    kind = lookup.kind;
  }
  const read = connection ? connection.query.bind(connection) : query;
  const { rows } = await read<{ id: string; address: `0x${string}`; archived_at: string }>(
    `select id, address, archived_at
       from wallets
      where archived_at is not null
        and (id = $1::uuid
             or lower(address) = lower($2::text)
             or (user_id = $3::uuid and kind = $4::text))
      limit 1`,
    [id, address, userId, kind],
  );
  return rows[0] ?? null;
}

export async function archivedWalletGuard(
  ...lookups: ArchivedWalletLookup[]
): Promise<ArchivedWalletRefusal | null> {
  for (const lookup of lookups) {
    const archived = await findArchivedWallet(lookup);
    if (archived) {
      return new WalletArchivedError(archived.id, archived.address).refusal;
    }
  }
  return null;
}

export class WalletArchivedError extends Error {
  readonly refusal: ArchivedWalletRefusal;
  constructor(walletId: string, address: `0x${string}`) {
    super(`wallet ${walletId} is archived`);
    this.name = 'WalletArchivedError';
    this.refusal = {
      status: 410,
      body: {
        error: 'wallet_archived',
        message: 'this wallet is archived and no longer served',
        wallet_id: walletId,
        address,
      },
    };
  }
}

/**
 * Idempotent: return the existing wallet of the given kind for the user, or
 * create a fresh one. Returns BOTH the public wallet and the raw row. Refuses
 * with WalletArchivedError when the user's wallet of that kind is archived.
 */
export async function provisionWalletForUser(
  userId: string,
  kind: WalletKind = 'standard',
): Promise<{ wallet: PublicWallet; row: WalletRow }> {
  const existing = await findWalletByUserId(userId, kind);
  if (existing) {
    if (existing.is_disabled) {
      throw new Error(
        `wallet for user ${userId} is disabled: ${existing.disabled_reason ?? 'unknown reason'}`,
      );
    }
    return { wallet: toPublic(existing), row: existing };
  }
  const archived = await findArchivedWallet({ userId, kind });
  if (archived) throw new WalletArchivedError(archived.id, archived.address);

  // Generate a fresh EOA. `viem.generatePrivateKey` uses crypto.randomBytes(32).
  const privateKey = generatePrivateKey();
  const account = privateKeyToAccount(privateKey);

  // Encrypt the key under the master key. Plaintext drops out of scope here.
  const masterKey = loadMasterKey(env.WALLET_MASTER_KEY);
  const { ciphertext, version } = encrypt(
    Buffer.from(privateKey.slice(2), 'hex'),
    masterKey,
    env.WALLET_MASTER_KEY_VERSION,
  );

  try {
    const { rows } = await query<WalletRow>(
      `insert into wallets (user_id, address, encrypted_private_key, key_version, chain_id, kind)
       values ($1, $2, $3, $4, $5, $6)
       returning id, user_id, address, encrypted_private_key, key_version, chain_id, kind,
                 created_at, last_used_at, is_disabled, disabled_reason`,
      [userId, account.address, ciphertext, version, env.HYPERPAXEER_CHAIN_ID, kind],
    );
    if (!rows[0]) throw new Error('db.provisionWalletForUser: insert returned no row');
    return { wallet: toPublic(rows[0]), row: rows[0] };
  } catch (err) {
    // 23505 = unique_violation. Another request inserted between our find +
    // insert — pick up that row instead.
    if (isUniqueViolation(err)) {
      const racer = await findWalletByUserId(userId, kind);
      if (racer) return { wallet: toPublic(racer), row: racer };
    }
    throw new Error(
      `db.provisionWalletForUser: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

/**
 * Decrypts the user's private key and returns a signing-only interface. The
 * raw key never escapes this function's closure.
 */
export interface SigningAccount {
  address: `0x${string}`;
  signTransaction: ReturnType<typeof privateKeyToAccount>['signTransaction'];
  signMessage: ReturnType<typeof privateKeyToAccount>['signMessage'];
  signTypedData: ReturnType<typeof privateKeyToAccount>['signTypedData'];
}

export async function getSigningAccountForUser(
  userId: string,
  kind: WalletKind = 'standard',
  accountingContext?: SignatureAccountingContext,
): Promise<SigningAccount> {
  const wallet = await findWalletByUserId(userId, kind);
  if (!wallet) {
    throw new Error(`no ${kind} wallet provisioned for user ${userId}`);
  }
  if (wallet.is_disabled) {
    throw new Error(
      `wallet disabled for user ${userId}: ${wallet.disabled_reason ?? 'unknown reason'}`,
    );
  }

  return getSigningAccountForRow(wallet, undefined, accountingContext);
}

/**
 * Variant that takes an already-loaded WalletRow, for callers that have the
 * row in hand and want to skip a second lookup.
 */
export class WalletMigratedError extends Error {
  constructor(
    readonly code: 'wallet_migrated' | 'envelope_missing',
    readonly walletId: string,
  ) {
    super(`wallet ${walletId} cannot use legacy signing: ${code}`);
    this.name = 'WalletMigratedError';
  }
}

export function usesAttestorCustody(custody: {
  migratedAt: string | null;
  hasEnvelope: boolean;
}): boolean {
  return custody.migratedAt !== null || !custody.hasEnvelope;
}

let walletAttestors: AttestorClient | null | undefined;

export function defaultWalletAttestors(): AttestorClient | null {
  if (walletAttestors !== undefined) return walletAttestors;
  walletAttestors = attestorClientFromConfig(env);
  walletAttestors?.start();
  return walletAttestors;
}

export interface CustodySigningAccount extends SigningAccount {
  path: 'attestor' | 'envelope';
  lastAttestorResult(): SignResult | null;
  signBindingPayload?(payload: SignBody): Promise<SignedPayload>;
}

export interface CustodyAuditContext extends SignatureAccountingContext {
  subject: string;
  route: string;
  requestHash: string;
  /** Use this session for independently committed accounting and signing. */
  connection?: PoolClient;
}

export async function getMigrationAwareSigningAccountForRow(
  wallet: WalletRow,
  authorisation?: Authorisation,
  configuredAttestors?: AttestorClient | null,
  connection?: PoolClient,
  auditContext?: CustodyAuditContext,
): Promise<CustodySigningAccount> {
  connection ??= signingSessionClient();
  if (auditContext && signingSessionClient())
    auditContext = { ...auditContext, connection: signingSessionClient() };
  const { rows } = await (connection ?? getPool()).query<{
    migrated_at: string | null;
    attestor_key_id: string | null;
    has_envelope: boolean;
    is_disabled: boolean;
    archived_at: string | null;
    address: string;
    kind: WalletKind;
  }>(
    `select migrated_at, attestor_key_id, encrypted_private_key is not null as has_envelope,
            is_disabled, archived_at, address, kind from wallets where id = $1`,
    [wallet.id],
  );
  const custody = rows[0];
  if (
    !custody ||
    custody.archived_at !== null ||
    custody.is_disabled ||
    custody.address.toLowerCase() !== wallet.address.toLowerCase() ||
    custody.kind === 'funded' ||
    custody.kind !== wallet.kind
  ) {
    throw new Error('wallet custody is unavailable');
  }
  if (
    !usesAttestorCustody({ migratedAt: custody.migrated_at, hasEnvelope: custody.has_envelope })
  ) {
    const account = await getSigningAccountForRow(wallet, connection, auditContext);
    return {
      ...account,
      path: 'envelope',
      lastAttestorResult: () => null,
      async signBindingPayload(payload) {
        if (!auditContext) throw new Error('binding signing requires audit context');
        let signature: Hex;
        let txHash: Hex | null = null;
        let nonce: number | null = null;
        let transactionFields: Pick<SignatureLogInput, 'to_address' | 'value_wei' | 'chain_id'> =
          {};
        if (payload.kind === 'evm_tx') {
          const parsed = parseTransaction(payload.transaction);
          const transaction = {
            ...parsed,
            r: undefined,
            s: undefined,
            v: undefined,
            yParity: undefined,
          };
          const raw = await account.signTransaction(transaction);
          const signed = parseTransaction(raw);
          if (!signed.r || !signed.s || signed.yParity === undefined)
            throw new Error('binding transaction has no signature');
          signature = `0x${signed.r.slice(2)}${signed.s.slice(2)}${(27 + signed.yParity).toString(16)}`;
          txHash = keccak256(raw);
          nonce = signed.nonce ?? null;
          transactionFields = {
            to_address: transaction.to ?? null,
            value_wei: transaction.value ?? 0n,
            chain_id: transaction.chainId ?? wallet.chain_id,
          };
        } else {
          if (payload.kind === 'lx_bind') throw new Error('binding account key must use attestors');
          const digest = constructionDigest(payload.construction);
          if (payload.kind === 'eth_sign_digest' && payload.digest !== digest)
            throw new Error('binding digest differs from its construction');
          signature = await signSealedBindingDigest(wallet, digest, auditContext, connection);
        }
        await reconcileSignature({
          user_id: wallet.user_id,
          wallet_id: wallet.id,
          address: wallet.address,
          kind: payload.kind === 'evm_tx' ? 'transaction' : 'typed_data',
          request_hash: auditContext.requestHash,
          principal_did: wallet.kind === 'agent' ? auditContext.subject : null,
          tx_hash: txHash,
          ...transactionFields,
        });
        await recordSigningAudit(auditContext.connection ?? getPool(), {
          requestId: randomUUID(),
          clientSubject: auditContext.subject,
          account: wallet.address,
          walletId: wallet.id,
          route: auditContext.route,
          kind: payload.kind === 'evm_tx' ? 'transaction' : 'typed_data',
          path: 'envelope',
          decision: 'signed',
          reasonCode: null,
          requestHash: auditContext.requestHash,
          sessionId: null,
          attestorAudit: [],
          txHash,
          nonce,
        });
        return {
          signature: signature.slice(2),
          recoveryId: parseSignature(signature).yParity!,
          signers: [],
        };
      },
    };
  }
  if (!authorisation) {
    throw new AttestorTokenError(
      'signing_authorisation_required',
      'attestor custody requires the owner assertion or an end-to-end agent signing authorization',
    );
  }
  const client = configuredAttestors === undefined ? defaultWalletAttestors() : configuredAttestors;
  if (!client)
    throw new AttestorQuorumError(
      'attestor_unconfigured',
      'wallet attestor custody is unavailable',
    );
  if (!custody.attestor_key_id)
    throw new AttestorQuorumError('attestor_key_missing', 'wallet has no attestor key binding');
  const signer = attestorSigner(
    client,
    {
      keyId: custody.attestor_key_id,
      address: wallet.address,
      chainId: wallet.chain_id,
    },
    authorisation,
  );
  let last: SignResult | null = null;
  const retain = async (kind: AuditKind, result: SignResult): Promise<void> => {
    last = result;
    if (auditContext)
      await recordSigningAudit(auditContext.connection ?? getPool(), {
        requestId: randomUUID(),
        clientSubject: auditContext.subject,
        account: wallet.address,
        walletId: wallet.id,
        route: auditContext.route,
        kind,
        path: 'attestor',
        decision: 'signed',
        reasonCode: null,
        requestHash: auditContext.requestHash,
        sessionId: result.sessionId,
        attestorAudit: result.audit,
        txHash: null,
        nonce: null,
      });
  };
  async function custodyOperation<T>(operation: () => Promise<T>): Promise<T> {
    if (!auditContext?.connection) return operation();
    return withTransaction(async (client) => {
      const current = await client.query(
        `select id from wallets where id=$1 and not is_disabled and archived_at is null
         and attestor_key_id=$2 and lower(address)=lower($3) and kind=$4 for share`,
        [wallet.id, custody!.attestor_key_id, wallet.address, wallet.kind],
      );
      if (current.rowCount !== 1) throw new Error('wallet custody is unavailable');
      return operation();
    }, auditContext.connection);
  }
  const account = withSignatureAccounting(
    wallet,
    {
      address: wallet.address,
      signTransaction: (async (transaction: TransactionSerializable) =>
        custodyOperation(async () => {
          const signed = await signer.signTransaction(transaction);
          await retain('transaction', signed.result);
          return signed.value;
        })) as SigningAccount['signTransaction'],
      signMessage: async ({ message }) => {
        if (typeof message !== 'string') throw new Error('wallet message must be text');
        return custodyOperation(async () => {
          const signed = await signer.signMessage(message);
          await retain('message', signed.result);
          return signed.value;
        });
      },
      signTypedData: (async (typedData: TypedDataDefinition) =>
        custodyOperation(async () => {
          const signed = await signer.signTypedData(typedData);
          await retain('typed_data', signed.result);
          return signed.value;
        })) as SigningAccount['signTypedData'],
    },
    auditContext,
  );
  return { ...account, path: 'attestor', lastAttestorResult: () => last };
}

async function signSealedBindingDigest(
  wallet: WalletRow,
  digest: Hex,
  context: CustodyAuditContext,
  connection?: PoolClient,
): Promise<Hex> {
  if (context.subject !== wallet.user_id && wallet.kind !== 'agent')
    throw new Error('binding signing subject differs from wallet owner');
  const reservation = await withTransaction(async (client) => {
    await client.query('select pg_advisory_xact_lock(hashtextextended($1, 0))', [
      `wallet-signatures:${wallet.user_id}`,
    ]);
    const existing = await client.query<{
      signature_id: string;
      operation_hash: string;
      signed_evidence: Hex | null;
    }>(
      `select signature_id::text, operation_hash, signed_evidence from wallet_signature_reservations
       where wallet_id=$1 and kind='typed_data' and request_hash=$2 for update`,
      [wallet.id, context.requestHash],
    );
    if (existing.rows[0]) {
      if (existing.rows[0].operation_hash !== digest)
        throw new Error('binding signature reservation cannot be retargeted');
      return existing.rows[0];
    }
    await client.query("select set_config('wallet.accounting_reservation', 'on', true)");
    const inserted = await client.query<{ id: string }>(
      `insert into wallet_signatures (user_id,wallet_id,address,kind,request_hash,principal_did)
       values ($1,$2,$3,'typed_data',$4,$5) returning id::text`,
      [
        wallet.user_id,
        wallet.id,
        wallet.address,
        context.requestHash,
        wallet.kind === 'agent' ? context.subject : null,
      ],
    );
    const id = inserted.rows[0]!.id;
    await client.query(
      `insert into wallet_signature_reservations
       (wallet_id,kind,request_hash,operation_hash,signature_id) values ($1,'typed_data',$2,$3,$4)`,
      [wallet.id, context.requestHash, digest, id],
    );
    return { signature_id: id, operation_hash: digest, signed_evidence: null };
  }, context.connection);
  if (reservation.signed_evidence !== null) return reservation.signed_evidence;
  const signature = await legacySigningOperation(
    wallet,
    (account) => account.sign({ hash: digest }),
    connection,
    context.connection === connection && connection !== undefined,
  );
  const completed = await (context.connection ?? getPool()).query(
    `update wallet_signature_reservations set signed_evidence=$2 where signature_id=$1
     and (signed_evidence is null or signed_evidence=$2) returning signature_id`,
    [reservation.signature_id, signature],
  );
  if (completed.rowCount !== 1) throw new Error('binding signature differs from retained evidence');
  return signature;
}

export async function getSigningAccountForRow(
  wallet: WalletRow,
  connection?: PoolClient,
  accountingContext?: SignatureAccountingContext,
): Promise<SigningAccount> {
  connection ??= signingSessionClient();
  if (accountingContext && signingSessionClient())
    accountingContext = { ...accountingContext, connection: signingSessionClient() };
  const { rows } = await (connection ?? getPool()).query<{
    migrated_at: string | null;
    encrypted_private_key: string | null;
    is_disabled: boolean;
    archived_at: string | null;
    kind: WalletKind;
  }>(
    'select migrated_at, encrypted_private_key, is_disabled, archived_at, kind from wallets where id = $1',
    [wallet.id],
  );
  const current = rows[0];
  if (
    !current ||
    current.is_disabled ||
    current.archived_at !== null ||
    current.kind === 'funded' ||
    current.kind !== wallet.kind
  ) {
    throw new Error('wallet custody is unavailable');
  }
  if (current.migrated_at !== null) throw new WalletMigratedError('wallet_migrated', wallet.id);
  if (current.encrypted_private_key === null)
    throw new WalletMigratedError('envelope_missing', wallet.id);
  return withSignatureAccounting(
    wallet,
    {
      address: wallet.address,
      signTransaction: (async (transaction: TransactionSerializable) =>
        legacySigningOperation(
          wallet,
          (account) => account.signTransaction(transaction),
          connection,
          accountingContext?.connection === connection && connection !== undefined,
        )) as SigningAccount['signTransaction'],
      signMessage: (args) =>
        legacySigningOperation(
          wallet,
          (account) => account.signMessage(args),
          connection,
          accountingContext?.connection === connection && connection !== undefined,
        ),
      signTypedData: (async (typedData: TypedDataDefinition) =>
        legacySigningOperation(
          wallet,
          (account) => account.signTypedData(typedData),
          connection,
          accountingContext?.connection === connection && connection !== undefined,
        )) as SigningAccount['signTypedData'],
    },
    accountingContext,
  );
}

async function legacySigningOperation<T>(
  wallet: WalletRow,
  operation: (account: ReturnType<typeof privateKeyToAccount>) => Promise<T>,
  connection?: PoolClient,
  session = false,
): Promise<T> {
  const sign = async (client: PoolClient): Promise<T> => {
    const { rows } = await client.query<{
      migrated_at: string | null;
      encrypted_private_key: string | null;
      is_disabled: boolean;
      archived_at: string | null;
      address: string;
      kind: WalletKind;
    }>(
      `select migrated_at, encrypted_private_key, is_disabled, archived_at, address, kind
          from wallets where id = $1 for share`,
      [wallet.id],
    );
    const current = rows[0];
    if (
      !current ||
      current.is_disabled ||
      current.archived_at !== null ||
      current.kind === 'funded' ||
      current.kind !== wallet.kind ||
      current.address.toLowerCase() !== wallet.address.toLowerCase()
    ) {
      throw new Error('wallet custody is unavailable');
    }
    if (current.migrated_at !== null) throw new WalletMigratedError('wallet_migrated', wallet.id);
    if (current.encrypted_private_key === null)
      throw new WalletMigratedError('envelope_missing', wallet.id);
    const masterKey = loadMasterKey(env.WALLET_MASTER_KEY);
    const plaintext = decrypt(current.encrypted_private_key, masterKey);
    let account: ReturnType<typeof privateKeyToAccount>;
    try {
      account = privateKeyToAccount(`0x${plaintext.toString('hex')}`);
    } finally {
      plaintext.fill(0);
    }
    if (account.address.toLowerCase() !== current.address.toLowerCase()) {
      throw new Error('legacy wallet key differs from its durable address');
    }
    return operation(account);
  };
  return session
    ? withTransaction(sign, connection)
    : connection
      ? sign(connection)
      : withTransaction(sign);
}

/** Record a signing event for audit + rate-limit purposes. */
export interface SignatureLogInput {
  user_id: string;
  wallet_id: string;
  address: `0x${string}`;
  kind: 'transaction' | 'message' | 'typed_data';
  to_address?: string | null;
  value_wei?: bigint | null;
  chain_id?: number | null;
  request_hash: string;
  tx_hash?: string | null;
  ip?: string | null;
  user_agent?: string | null;
  /** Set for agent-originated signatures so per-agent activity is queryable. */
  principal_did?: string | null;
}

export async function logSignature(input: SignatureLogInput): Promise<void> {
  await reconcileSignature(input);
}

function isUniqueViolation(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: string }).code === '23505'
  );
}

export const _public = { toPublic };

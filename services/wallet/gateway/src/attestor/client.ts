import { Agent, request as httpsRequest } from 'node:https';
import { createHash, randomUUID, X509Certificate } from 'node:crypto';
import type { TLSSocket } from 'node:tls';
import {
  CustodyAuthorityError,
  loadWalletInventory,
  publishCustodyAuthority,
  requireInventoryKey,
  verifyWalletInventory,
  type InventoryMemberResult,
} from '../agent/authority.js';
import { readFileSync } from 'node:fs';
import {
  concat,
  encodeAbiParameters,
  hashMessage,
  keccak256,
  toRlp,
  getTransactionType,
  getTypesForEIP712Domain,
  hexToBytes,
  recoverMessageAddress,
  recoverTransactionAddress,
  recoverTypedDataAddress,
  serializeSignature,
  serializeTransaction,
  stringToHex,
  toHex,
  type Hex,
  type TransactionSerializable,
  type TypedDataDefinition,
} from 'viem';
import {
  QuorumUnavailableError,
  selectQuorum,
  isHealthy,
  type AttestorHealthReport,
  type NodeHealth,
  type QuorumMember,
} from './quorum.js';

export const ATTESTOR_API_VERSION = 1;

export const ATTESTOR_PATHS = {
  health: '/health',
  inventory: '/v1/inventory',
  generate: '/v1/keys/generate',
  refresh: '/v1/keys/refresh',
  sign: '/v1/sign',
} as const;

/** Making or refreshing a key takes about 30 s; hanging up earlier ends the ceremony on every participant. */
const KEY_OPERATION_TIMEOUT_MS = 90_000;

export const AGENT_HEADERS = {
  key: 'X-Agent-Key',
  nonce: 'X-Agent-Nonce',
  expiry: 'X-Agent-Expiry',
  signature: 'X-Agent-Signature',
} as const;

export type SignKind =
  | 'evm_tx'
  | 'eip712'
  | 'personal_message'
  | 'eth_sign_digest'
  | 'eip7702_authorization'
  | 'lx_send_authorization'
  | 'lx_bind'
  | 'lx_grant';

export type Curve = 'secp256k1' | 'ed25519';

export const KIND_CURVES: Record<SignKind, Curve> = {
  evm_tx: 'secp256k1',
  eip712: 'secp256k1',
  personal_message: 'secp256k1',
  eth_sign_digest: 'secp256k1',
  eip7702_authorization: 'secp256k1',
  lx_send_authorization: 'ed25519',
  lx_bind: 'ed25519',
  lx_grant: 'ed25519',
};

export const SIGNATURE_BYTES: Record<Curve, number> = { secp256k1: 65, ed25519: 64 };

export interface AgentOriginalRequest {
  method: string;
  did: string;
  body: string;
  nonce: string;
  expiry: number;
  signature: string;
}

export interface AgentReauthorization {
  body: string;
  nonce: string;
  expiry: number;
  signature: string;
}

export function parseAgentReauthorization(value: unknown): AgentReauthorization {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('invalid attestor reauthorization');
  const record = value as Record<string, unknown>;
  if (
    Object.keys(record).sort().join(',') !== 'body,expiry,nonce,signature' ||
    typeof record.body !== 'string' ||
    Buffer.byteLength(record.body) > 65_536 ||
    typeof record.nonce !== 'string' ||
    !/^[0-9a-f]{32}$/.test(record.nonce) ||
    typeof record.expiry !== 'number' ||
    !Number.isSafeInteger(record.expiry) ||
    record.expiry <= 0 ||
    typeof record.signature !== 'string' ||
    !/^[0-9a-f]{128}$/.test(record.signature)
  ) {
    throw new Error('invalid attestor reauthorization');
  }
  return record as unknown as AgentReauthorization;
}

export type Authorisation =
  | { scheme: 'supabase_jwt'; token: string }
  | {
      scheme: 'agent_request';
      publicKey: string;
      origin: AgentOriginalRequest;
      reauthorization?: AgentReauthorization;
    }
  | {
      scheme: 'agent_ed25519';
      publicKey: string;
      nonce: string;
      expiry: number;
      signature: string;
    };

export interface GrantWire {
  from: string;
  recipient: string;
  asset: string;
  per_draw_maximum: string;
  allowance: string;
  recurring: boolean;
  window_length: number;
  expiration: number;
  purpose_hash: string;
  has_reference: boolean;
  reference_hash: string;
  revocation_sequence: number;
}

export interface ConstructionCallWire {
  to: string;
  value: string;
  data: string;
}

export interface ConstructionQuoteWire {
  sponsor: string;
  token: string;
  maxTokenAmount: string;
  tokenAmount: string;
  deadline: string;
  quoteNonce: string;
  gasCost: string;
}

export interface ConstructionWire {
  kind: string;
  chainId: string;
  account?: string;
  address?: string;
  nonce: string;
  calls?: ConstructionCallWire[];
  quote?: ConstructionQuoteWire;
}

export type SignPayload =
  | { kind: 'evm_tx'; transaction: Hex }
  | { kind: 'eip712'; typedData: string }
  | { kind: 'personal_message'; message: Hex }
  | { kind: 'eth_sign_digest'; digest: Hex; construction: ConstructionWire }
  | { kind: 'eip7702_authorization'; construction: ConstructionWire }
  | {
      kind: 'lx_send_authorization';
      activity: Hex;
      disclosure: ActivityDisclosureWire;
      approval: ActivityApprovalWire;
    }
  | { kind: 'lx_bind'; message: Hex }
  | { kind: 'lx_grant'; grant: GrantWire };

// Every u128 amount and u64 sequence, bound and expiry travels as a canonical unsigned
// base-10 string (no sign, exponent or leading zeros), identical to the attestor and KMS wire.
export type DecimalWire = string;

export interface ActivityDisclosureWire {
  account: string;
  module: string;
  operation: number;
  amounts: { asset: string; amount: DecimalWire }[];
  destinations: string[];
  sequence: DecimalWire;
  not_before: DecimalWire;
  not_after: DecimalWire;
}

export interface ActivityApprovalWire {
  version: 1;
  principal: string;
  key_id: string;
  network_id: number;
  protocol_version: number;
  session_id: string;
  activity_digest: string;
  expires_at: DecimalWire;
}

const CANONICAL_DECIMAL = /^(0|[1-9][0-9]*)$/;

export function decimalWire(value: bigint, bits: 64 | 128): DecimalWire {
  if (value < 0n || value >= 1n << BigInt(bits)) {
    throw new AttestorSessionError('session_bad_request', `value is outside u${bits}`);
  }
  return value.toString(10);
}

function checkDecimal(label: string, value: unknown, bits: 64 | 128): void {
  if (
    typeof value !== 'string' ||
    !CANONICAL_DECIMAL.test(value) ||
    BigInt(value) >= 1n << BigInt(bits)
  ) {
    throw new AttestorSessionError(
      'session_bad_request',
      `${label} is not a canonical u${bits} decimal string`,
    );
  }
}

function checkApproved(disclosure: ActivityDisclosureWire, approval: ActivityApprovalWire): void {
  disclosure.amounts.forEach((a, i) => checkDecimal(`disclosure amount ${i}`, a.amount, 128));
  checkDecimal('disclosure sequence', disclosure.sequence, 64);
  checkDecimal('disclosure not_before', disclosure.not_before, 64);
  checkDecimal('disclosure not_after', disclosure.not_after, 64);
  checkDecimal('approval expires_at', approval.expires_at, 64);
  if (approval.version !== 1) {
    throw new AttestorSessionError('session_bad_request', 'approval version is not 1');
  }
}

export interface SignRequestWire {
  origin?: AgentOriginalRequest;
  session_id: string;
  key_id: string;
  kind: SignKind;
  signers: string[];
  transaction?: string;
  typed_data?: string;
  message?: string;
  digest?: string;
  activity?: string;
  grant?: GrantWire;
  construction?: ConstructionWire;
  disclosure?: ActivityDisclosureWire;
  approval?: ActivityApprovalWire;
}

export interface SignResponseWire {
  node_id: string;
  key_id: string;
  kind: string;
  signed_bytes: string;
  signature: string;
  recovery_id?: number;
  audit_sequence: number;
}

export interface KeyGenerateWire {
  session_id: string;
  key_id: string;
  curve: Curve;
  owner: string;
  account?: string;
}

export interface KeyRefreshWire {
  session_id: string;
  key_id: string;
}

export interface KeyResponseWire {
  node_id: string;
  key_id: string;
  curve: Curve;
  public_key: string;
  address?: string;
  did?: string;
  epoch: number;
  participants: string[];
  refreshed: boolean;
  audit_sequence: number;
}

export type RefusalCategory = 'token' | 'policy' | 'quorum' | 'session' | 'key' | 'store';

export interface RefusalWire {
  error: { category: RefusalCategory; code: string; message: string; policy_code?: string };
}

export class AttestorError extends Error {
  readonly category: RefusalCategory;
  readonly code: string;
  readonly policyCode: string | null;
  readonly nodeId: string | null;
  constructor(
    category: RefusalCategory,
    code: string,
    reason: string,
    nodeId: string | null = null,
    policyCode: string | null = null,
  ) {
    super(`${category}: ${code}: ${reason}`);
    this.name = 'AttestorError';
    this.category = category;
    this.code = code;
    this.policyCode = policyCode;
    this.nodeId = nodeId;
  }
}

export class AttestorTokenError extends AttestorError {
  constructor(code: string, reason: string, nodeId: string | null = null) {
    super('token', code, reason, nodeId);
    this.name = 'AttestorTokenError';
  }
}

export class AttestorReauthorizationRequired extends AttestorTokenError {
  readonly kind: SignKind;
  constructor(
    readonly request: string,
    readonly keyId: string,
  ) {
    super(
      'agent_reauthorization_required',
      'the exact attestor request requires the registered agent signature',
    );
    const wire = JSON.parse(request) as SignRequestWire;
    this.kind =
      wire.construction?.kind === 'eip7702_authorization' ? 'eip7702_authorization' : wire.kind;
  }
}

export class AttestorPolicyError extends AttestorError {
  constructor(
    code: string,
    reason: string,
    nodeId: string | null = null,
    policyCode: string | null = null,
  ) {
    super('policy', code, reason, nodeId, policyCode);
    this.name = 'AttestorPolicyError';
  }
}

export class AttestorQuorumError extends AttestorError {
  constructor(code: string, reason: string, nodeId: string | null = null) {
    super('quorum', code, reason, nodeId);
    this.name = 'AttestorQuorumError';
  }
}

export class AttestorSessionError extends AttestorError {
  constructor(code: string, reason: string, nodeId: string | null = null) {
    super('session', code, reason, nodeId);
    this.name = 'AttestorSessionError';
  }
}

export class AttestorKeyError extends AttestorError {
  constructor(code: string, reason: string, nodeId: string | null = null) {
    super('key', code, reason, nodeId);
    this.name = 'AttestorKeyError';
  }
}

export class AttestorStoreError extends AttestorError {
  constructor(code: string, reason: string, nodeId: string | null = null) {
    super('store', code, reason, nodeId);
    this.name = 'AttestorStoreError';
  }
}

const REFUSAL_STATUS: Record<RefusalCategory, number> = {
  token: 401,
  policy: 403,
  quorum: 503,
  session: 502,
  key: 409,
  store: 502,
};

export function attestorErrorStatus(err: AttestorError): number {
  return REFUSAL_STATUS[err.category];
}

export function attestorErrorBody(err: AttestorError): {
  error: string;
  category: RefusalCategory;
  code: string;
  policy_code?: string;
  message: string;
} {
  return {
    error: `attestor_${err.category}_refused`,
    category: err.category,
    code: err.code,
    ...(err.policyCode !== null ? { policy_code: err.policyCode } : {}),
    message: err.message,
  };
}

export function refusalFromWire(body: unknown, nodeId: string | null): AttestorError {
  const e = (body as Partial<RefusalWire> | null)?.error;
  if (!e || typeof e.code !== 'string' || typeof e.message !== 'string') {
    return new AttestorSessionError(
      'malformed_refusal',
      'participant answered with an unreadable error',
      nodeId,
    );
  }
  if (e.policy_code !== undefined && typeof e.policy_code !== 'string') {
    return new AttestorSessionError(
      'malformed_refusal',
      'participant answered with an unreadable policy code',
      nodeId,
    );
  }
  switch (e.category) {
    case 'token':
      return new AttestorTokenError(e.code, e.message, nodeId);
    case 'policy':
      return new AttestorPolicyError(e.code, e.message, nodeId, e.policy_code ?? null);
    case 'quorum':
      return new AttestorQuorumError(e.code, e.message, nodeId);
    case 'session':
      return new AttestorSessionError(e.code, e.message, nodeId);
    case 'key':
      return new AttestorKeyError(e.code, e.message, nodeId);
    case 'store':
      return new AttestorStoreError(e.code, e.message, nodeId);
    default:
      return new AttestorSessionError(
        'unknown_refusal_category',
        `category ${String(e.category)}: ${e.message}`,
        nodeId,
      );
  }
}

export interface InventoryCause {
  category: RefusalCategory | null;
  code: string;
  status: number | null;
}

export type AuthorityPublicationStep =
  | 'inventory'
  | 'database_state'
  | 'signing'
  | 'member_health'
  | 'member_answer'
  | 'too_few';

export interface AuthorityPublicationMember {
  node_id: string | null;
  health_answered: boolean;
  refusal_category: RefusalCategory | null;
  refusal_code: string | null;
  upstream_status: number | null;
}

export interface AuthorityPublicationReport {
  step: AuthorityPublicationStep;
  members: AuthorityPublicationMember[];
}

type InventoryTransportCode =
  | 'non_json_answer'
  | 'peer_certificate_unavailable'
  | 'peer_outside_inventory'
  | 'request_timed_out';

const inventoryErrorCauses = new WeakMap<
  object,
  { status: number | null; code?: InventoryTransportCode }
>();
const inventoryMemberCauses = new WeakMap<InventoryMemberResult, InventoryCause>();

export function noteInventoryCause<T>(
  value: T,
  status: number | null,
  code?: InventoryTransportCode,
): T {
  if ((typeof value === 'object' && value !== null) || typeof value === 'function')
    inventoryErrorCauses.set(value, { status, code });
  return value;
}

export function inventoryCauseOf(value: unknown): InventoryCause {
  const noted =
    (typeof value === 'object' && value !== null) || typeof value === 'function'
      ? inventoryErrorCauses.get(value)
      : undefined;
  if (noted?.code) return { category: null, code: noted.code, status: noted.status };
  if (value instanceof AttestorError)
    return { category: value.category, code: value.code, status: noted?.status ?? null };
  const code = struct(value) ? value.code : undefined;
  return {
    category: null,
    code:
      typeof code === 'string' && code.length > 0 && code.length <= 40 && !/[^A-Z0-9_]/.test(code)
        ? code
        : 'transport_error',
    status: null,
  };
}

export function inventoryMemberCause(member: InventoryMemberResult): InventoryCause | null {
  return member.error ? (inventoryMemberCauses.get(member) ?? null) : null;
}

const AUTHORITY_LOG_CODES = new Set([
  'token_missing',
  'token_invalid',
  'token_unavailable',
  'agent_invalid',
  'operator_required',
  'policy_denied',
  'quorum_too_few_signers',
  'session_bad_request',
  'session_failed',
  'session_timeout',
  'key_not_found',
  'key_invalid_share',
  'store_failed',
  'store_audit_failed',
  'participant_unreachable',
  'malformed_refusal',
  'authority_ack_mismatch',
]);

function authorityLogCode(code: string): string {
  return AUTHORITY_LOG_CODES.has(code) ? code : 'other';
}

export function inventoryUnavailableCode(input: {
  nodeId: string | null;
  members: readonly { id: string; spki_sha256: string }[];
  peerPin: string | undefined;
  latencyMs: number | null;
  identities: readonly (string | null)[];
}):
  | 'member_not_in_document'
  | 'member_pin_differs'
  | 'member_unreachable'
  | 'member_identity_repeated'
  | null {
  const member = input.members.find((approved) => approved.id === input.nodeId);
  if (!member) return 'member_not_in_document';
  if (member.spki_sha256 !== input.peerPin) return 'member_pin_differs';
  if (input.latencyMs === null) return 'member_unreachable';
  if (input.identities.filter((id) => id === member.id).length !== 1)
    return 'member_identity_repeated';
  return null;
}

export interface AttestorTls {
  cert: string | Buffer;
  key: string | Buffer;
  ca: string | Buffer;
}

export interface AttestorClientOptions {
  endpoints: string[];
  tls: AttestorTls;
  quorum: number;
  healthIntervalMs: number;
  timeoutMs: number;
  keyTimeoutMs?: number;
}

export interface SignInput {
  participants?: string[];
  keyId: string;
  payload: SignPayload;
  authorisation: Authorisation;
}

export interface NodeAudit {
  node_id: string;
  audit_sequence: number;
}

export interface SignResult {
  sessionId: string;
  kind: SignKind;
  signature: Hex;
  recoveryId: number | null;
  signedBytes: Hex;
  participants: string[];
  audit: NodeAudit[];
}

export interface GenerateKeyInput {
  keyId: string;
  curve: Curve;
  owner: string;
  account?: string;
}

export interface KeyResult {
  sessionId: string;
  keyId: string;
  curve: Curve;
  publicKey: Hex;
  address: `0x${string}` | null;
  did: string | null;
  epoch: number;
  participants: string[];
  refreshed: boolean;
  audit: NodeAudit[];
}

interface HttpResult {
  status: number;
  body: unknown;
  peerPin: string;
}

const REFUSAL_PRIORITY: Record<RefusalCategory, number> = {
  token: 0,
  policy: 1,
  key: 2,
  quorum: 3,
  session: 4,
  store: 5,
};

const HEX_RE = /^[0-9a-f]+$/;

function bareHex(value: string): string {
  return (value.startsWith('0x') ? value.slice(2) : value).toLowerCase();
}

export function signRequestBody(
  sessionId: string,
  keyId: string,
  signers: string[],
  payload: SignPayload,
): SignRequestWire {
  const base = { session_id: sessionId, key_id: keyId, kind: payload.kind, signers };
  switch (payload.kind) {
    case 'evm_tx':
      return { ...base, transaction: bareHex(payload.transaction) };
    case 'eip712':
      return { ...base, typed_data: payload.typedData };
    case 'personal_message':
    case 'lx_bind':
      return { ...base, message: bareHex(payload.message) };
    case 'eip7702_authorization':
      if (payload.construction.kind !== 'eip7702_authorization')
        throw new Error('authorization construction required');
      return {
        ...base,
        kind: 'eth_sign_digest',
        digest: bareHex(constructionDigest(payload.construction)),
        construction: payload.construction,
      };
    case 'eth_sign_digest':
      return { ...base, digest: bareHex(payload.digest), construction: payload.construction };
    case 'lx_send_authorization':
      if (payload.approval.session_id !== sessionId || payload.approval.key_id !== keyId) {
        throw new AttestorSessionError(
          'session_bad_request',
          'the approval binding names another session or key',
        );
      }
      checkApproved(payload.disclosure, payload.approval);
      return {
        ...base,
        activity: bareHex(payload.activity),
        disclosure: payload.disclosure,
        approval: payload.approval,
      };
    case 'lx_grant':
      return { ...base, grant: payload.grant };
  }
}

export function authorisationHeaders(auth: Authorisation): Record<string, string> {
  if (auth.scheme === 'supabase_jwt') return { authorization: `Bearer ${auth.token}` };
  if (auth.scheme === 'agent_request')
    throw new AttestorTokenError(
      'agent_reauthorization_required',
      'agent signing request is not finalized',
    );
  return {
    [AGENT_HEADERS.key]: bareHex(auth.publicKey),
    [AGENT_HEADERS.nonce]: bareHex(auth.nonce),
    [AGENT_HEADERS.expiry]: String(auth.expiry),
    [AGENT_HEADERS.signature]: bareHex(auth.signature),
  };
}

function firstRefusal(
  settled: PromiseSettledResult<unknown>[],
  members: QuorumMember[],
  markDown: (endpoint: string, reason: unknown) => void,
): AttestorError | null {
  const refusals: AttestorError[] = [];
  settled.forEach((s, i) => {
    if (s.status === 'fulfilled') return;
    const member = members[i]!;
    if (s.reason instanceof AttestorError) {
      refusals.push(s.reason);
      return;
    }
    markDown(member.endpoint, s.reason);
    refusals.push(
      new AttestorSessionError(
        'participant_unreachable',
        s.reason instanceof Error ? s.reason.message : String(s.reason),
        member.nodeId,
      ),
    );
  });
  if (refusals.length === 0) return null;
  refusals.sort((a, b) => REFUSAL_PRIORITY[a.category] - REFUSAL_PRIORITY[b.category]);
  return refusals[0]!;
}

export class AttestorClient {
  private readonly agent: Agent;
  private readonly nodes: NodeHealth[];
  private readonly opts: AttestorClientOptions;
  private timer: NodeJS.Timeout | null = null;
  private readonly peerPins = new Map<string, string>();
  private readonly connectionPins = new WeakMap<TLSSocket, string>();
  private readonly sessionPins = new Map<string, string>();
  private readonly authorityAcks = new Map<string, string>();
  private authorityPublicationReport: AuthorityPublicationReport | null = null;

  constructor(opts: AttestorClientOptions) {
    if (opts.endpoints.length !== 5 || opts.quorum !== 3) {
      throw new AttestorQuorumError(
        'inventory_membership_mismatch',
        'wallet custody requires exactly five endpoints and threshold three',
      );
    }
    this.opts = opts;
    this.agent = new Agent({
      cert: opts.tls.cert,
      key: opts.tls.key,
      ca: opts.tls.ca,
      keepAlive: true,
      rejectUnauthorized: true,
      minVersion: 'TLSv1.3',
    });
    this.nodes = opts.endpoints.map((endpoint) => ({
      endpoint: endpoint.replace(/\/+$/, ''),
      nodeId: null,
      healthy: false,
      latencyMs: null,
      checkedAt: null,
      report: null,
      lastError: null,
    }));
  }

  get quorum(): number {
    return this.opts.quorum;
  }

  health(): NodeHealth[] {
    return this.nodes.map((n) => ({ ...n }));
  }

  start(): void {
    if (this.timer) return;
    void this.refreshHealth();
    this.timer = setInterval(() => void this.refreshHealth(), this.opts.healthIntervalMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.agent.destroy();
    this.sessionPins.clear();
  }

  async refreshHealth(): Promise<NodeHealth[]> {
    await Promise.all(this.nodes.map((node) => this.probe(node)));
    return this.health();
  }

  selectQuorum(): QuorumMember[] {
    return selectQuorum(this.nodes, this.opts.quorum);
  }

  getAuthorityPublicationReport(): AuthorityPublicationReport | null {
    return this.authorityPublicationReport;
  }

  async publishInventory(token: string, sequence: string): Promise<InventoryMemberResult[]> {
    const candidate = verifyWalletInventory(token);
    if (candidate.sequence !== sequence)
      throw new CustodyAuthorityError('inventory publication sequence differs');
    await this.refreshHealth();
    const identities = this.nodes.map((node) => node.nodeId);
    return Promise.all(
      this.nodes.map(async (node): Promise<InventoryMemberResult> => {
        const member = candidate.members.find(
          (approved) =>
            approved.id === node.nodeId &&
            approved.spki_sha256 === this.peerPins.get(new URL(node.endpoint).origin),
        );
        if (
          !member ||
          node.latencyMs === null ||
          identities.filter((id) => id === member.id).length !== 1
        ) {
          const entry: InventoryMemberResult = {
            node_id: node.nodeId,
            sequence: null,
            error: 'inventory_member_unavailable',
          };
          inventoryMemberCauses.set(entry, {
            category: null,
            code: inventoryUnavailableCode({
              nodeId: node.nodeId,
              members: candidate.members,
              peerPin: this.peerPins.get(new URL(node.endpoint).origin),
              latencyMs: node.latencyMs,
              identities,
            })!,
            status: null,
          });
          return entry;
        }
        try {
          return await this.post(
            { endpoint: node.endpoint, nodeId: member.id, latencyMs: node.latencyMs },
            ATTESTOR_PATHS.inventory,
            JSON.stringify({ token }),
            {},
            (body) => {
              if (
                !struct(body) ||
                body.node_id !== member.id ||
                body.sequence !== sequence ||
                (body.status !== 'admitted' && body.status !== 'held')
              )
                throw new AttestorSessionError(
                  'inventory_ack_mismatch',
                  'participant acknowledged another inventory',
                );
              return { node_id: member.id, sequence };
            },
          );
        } catch (error) {
          const entry: InventoryMemberResult = {
            node_id: member.id,
            sequence: null,
            error: 'inventory_refused',
          };
          inventoryMemberCauses.set(entry, inventoryCauseOf(error));
          return entry;
        }
      }),
    );
  }

  async publishAuthority(token: string, sequence: string, required: 3 | 5): Promise<void> {
    this.authorityPublicationReport = null;
    await this.refreshHealth();
    const inventory = loadWalletInventory();
    const memberReports: AuthorityPublicationMember[] = inventory.members.map((member) => {
      const node = this.nodes.find((candidate) => candidate.nodeId === member.id);
      return {
        node_id: member.id,
        health_answered: node !== undefined && node.latencyMs !== null,
        refusal_category: null,
        refusal_code: null,
        upstream_status: null,
      };
    });
    this.authorityPublicationReport = { step: 'member_health', members: memberReports };
    const nodes: QuorumMember[] = [];
    for (const node of this.nodes) {
      if (
        node.nodeId &&
        node.latencyMs !== null &&
        inventory.members.some(
          (member) =>
            member.id === node.nodeId &&
            member.spki_sha256 === this.peerPins.get(new URL(node.endpoint).origin),
        )
      ) {
        nodes.push({ endpoint: node.endpoint, nodeId: node.nodeId, latencyMs: node.latencyMs });
      }
    }
    if (nodes.length < required || new Set(nodes.map((node) => node.nodeId)).size !== nodes.length)
      throw new AttestorQuorumError(
        'inventory_mismatch',
        'too few distinct approved participant identities are available',
      );
    const results = await Promise.allSettled(
      nodes.map((node) =>
        this.post(node, '/v1/authority', JSON.stringify({ token }), {}, (value) => {
          const answer = value as { node_id?: string; sequence?: string } | null;
          if (answer?.node_id !== node.nodeId || answer.sequence !== sequence)
            throw new AttestorSessionError(
              'authority_ack_mismatch',
              'participant acknowledged another snapshot',
            );
          this.authorityAcks.set(node.nodeId, sequence);
        }),
      ),
    );
    results.forEach((result, index) => {
      if (result.status === 'fulfilled') return;
      const member = memberReports.find((entry) => entry.node_id === nodes[index]!.nodeId);
      if (!member) return;
      const cause = inventoryCauseOf(result.reason);
      member.refusal_category = cause.category;
      // Without a category the code is this client's own; with one it came from the participant.
      member.refusal_code = cause.category === null ? cause.code : authorityLogCode(cause.code);
      member.upstream_status = cause.status;
    });
    this.authorityPublicationReport.step = 'member_answer';
    const refusal = firstRefusal(results, nodes, (endpoint, error) =>
      this.markDown(endpoint, error),
    );
    if (results.filter((result) => result.status === 'fulfilled').length < required) {
      this.authorityPublicationReport.step = 'too_few';
      throw (
        refusal ??
        new AttestorQuorumError(
          'authority_quorum_unavailable',
          'too few participants admitted the current authority snapshot',
        )
      );
    }
  }

  async reviewLxActivity(input: {
    keyId: string;
    sessionId: string;
    activity: string;
    kind: 'lx_send_authorization';
    owner: string;
    token: string;
  }): Promise<LxReviewResult> {
    const key = requireInventoryKey(input.keyId, 'sign', input.owner);
    if (key.curve !== 'ed25519')
      throw new AttestorKeyError(
        'key_curve_mismatch',
        'LX review requires the original Ed25519 key',
      );
    const sequence = await publishCustodyAuthority(this, 3);
    let members: QuorumMember[];
    try {
      members = selectQuorum(
        this.nodes.filter(
          (node) => node.nodeId !== null && this.authorityAcks.get(node.nodeId) === sequence,
        ),
        this.opts.quorum,
      );
    } catch {
      throw new AttestorQuorumError(
        'quorum_unavailable',
        'the original LX review quorum is unavailable',
      );
    }
    const body = JSON.stringify({
      session_id: input.sessionId,
      key_id: input.keyId,
      activity: input.activity,
      kind: input.kind,
    });
    const headers = authorisationHeaders({ scheme: 'supabase_jwt', token: input.token });
    const settled = await Promise.allSettled(
      members.map((member) =>
        this.post(
          member,
          '/v1/lx/review',
          body,
          { ...headers, 'X-Custody-Sequence': sequence },
          (value) => parseLxReview(value, member.nodeId),
        ),
      ),
    );
    const refusal = firstRefusal(settled, members, (endpoint, reason) =>
      this.markDown(endpoint, reason),
    );
    if (refusal) throw refusal;
    const answers = settled.map((answer) => (answer as PromiseFulfilledResult<LxReviewWire>).value);
    const first = answers[0]!;
    const semantic = (answer: LxReviewWire) =>
      JSON.stringify({
        kind: answer.kind,
        key_id: answer.key_id,
        public_key: answer.public_key,
        activity: answer.activity,
        signing_preimage: answer.signing_preimage,
        network_id: answer.network_id,
        protocol_version: answer.protocol_version,
        disclosure: answer.disclosure,
        not_after: answer.not_after,
        epoch: answer.epoch,
      });
    if (
      first.kind !== input.kind ||
      first.key_id !== input.keyId ||
      first.public_key !== key.public_key ||
      first.epoch !== key.epoch ||
      first.activity !== input.activity ||
      answers.some((answer) => semantic(answer) !== semantic(first))
    )
      throw new AttestorSessionError(
        'lx_review_disagreement',
        'original key or canonical disclosure differs across the real quorum',
      );
    return {
      ...first,
      participants: members.map((member) => member.nodeId),
      audit: answers.map((answer) => ({
        node_id: answer.node_id,
        audit_sequence: answer.audit_sequence,
      })),
    };
  }

  async reviewEvmTransaction(input: {
    keyId: string;
    sessionId: string;
    transaction: string;
    owner: string;
    token: string;
  }): Promise<EvmReviewResult> {
    const key = requireInventoryKey(input.keyId, 'sign', input.owner);
    if (key.curve !== 'secp256k1')
      throw new AttestorKeyError('key_curve_mismatch', 'EVM review requires a secp256k1 key');
    const sequence = await publishCustodyAuthority(this, 3);
    let members: QuorumMember[];
    try {
      members = selectQuorum(
        this.nodes.filter(
          (node) => node.nodeId !== null && this.authorityAcks.get(node.nodeId) === sequence,
        ),
        this.opts.quorum,
      );
    } catch {
      throw new AttestorQuorumError('quorum_unavailable', 'the EVM review quorum is unavailable');
    }
    const body = JSON.stringify({
      session_id: input.sessionId,
      key_id: input.keyId,
      transaction: input.transaction,
    });
    const headers = authorisationHeaders({ scheme: 'supabase_jwt', token: input.token });
    const settled = await Promise.allSettled(
      members.map((member) =>
        this.post(
          member,
          '/v1/evm/review',
          body,
          { ...headers, 'X-Custody-Sequence': sequence },
          (value) => parseEvmReview(value, member.nodeId),
        ),
      ),
    );
    const refusal = firstRefusal(settled, members, (endpoint, reason) =>
      this.markDown(endpoint, reason),
    );
    if (refusal) throw refusal;
    const answers = settled.map(
      (answer) => (answer as PromiseFulfilledResult<EvmReviewWire>).value,
    );
    const first = answers[0]!;
    const semantic = (answer: EvmReviewWire) =>
      JSON.stringify({
        key_id: answer.key_id,
        to: answer.to,
        value: answer.value,
        data: answer.data,
        method: answer.method,
        destination: answer.destination,
        signing_hash: answer.signing_hash,
        chain_id: answer.chain_id,
      });
    if (
      first.key_id !== input.keyId ||
      answers.some((answer) => semantic(answer) !== semantic(first))
    ) {
      throw new AttestorSessionError(
        'evm_review_disagreement',
        'transaction disclosure or signing hash differs across the quorum',
      );
    }
    return {
      to: first.to,
      value: first.value,
      data: first.data,
      method: first.method,
      destination: first.destination,
      signing_hash: first.signing_hash,
      chain_id: first.chain_id,
      participants: members.map((member) => member.nodeId),
      audit: answers.map((answer) => ({
        node_id: answer.node_id,
        audit_sequence: answer.audit_sequence,
      })),
    };
  }

  async sign(input: SignInput): Promise<SignResult> {
    requireInventoryKey(input.keyId, 'sign');
    let authoritySequence: string;
    try {
      authoritySequence = await publishCustodyAuthority(this, 3);
    } catch (error) {
      if (error instanceof CustodyAuthorityError && error.cause instanceof AttestorQuorumError) {
        throw error.cause;
      }
      throw error;
    }
    let members: QuorumMember[];
    try {
      members = selectQuorum(
        this.nodes.filter(
          (node) =>
            node.nodeId !== null && this.authorityAcks.get(node.nodeId) === authoritySequence,
        ),
        this.opts.quorum,
      );
    } catch (err) {
      if (err instanceof QuorumUnavailableError) {
        throw new AttestorQuorumError('quorum_unavailable', err.message);
      }
      throw err;
    }
    if (input.participants !== undefined) {
      if (
        input.payload.kind !== 'lx_send_authorization' ||
        input.participants.length !== this.opts.quorum ||
        new Set(input.participants).size !== this.opts.quorum
      ) {
        throw new AttestorSessionError(
          'participant_mismatch',
          'only an original approved LX quorum may be pinned',
        );
      }
      members = input.participants.map((id) => {
        const node = this.nodes.find(
          (candidate) =>
            candidate.nodeId === id &&
            isHealthy(candidate, this.opts.quorum) &&
            this.authorityAcks.get(id) === authoritySequence,
        );
        if (!node || node.latencyMs === null)
          throw new AttestorQuorumError(
            'participant_unavailable',
            'an originally reviewed LX participant is unavailable',
          );
        return { endpoint: node.endpoint, nodeId: id, latencyMs: node.latencyMs };
      });
    }
    const kind =
      input.payload.kind === 'eip7702_authorization' ? 'eth_sign_digest' : input.payload.kind;
    const curve = KIND_CURVES[kind];
    let sessionId =
      input.payload.kind === 'lx_send_authorization'
        ? input.payload.approval.session_id
        : randomUUID();
    let participants = members.map((m) => m.nodeId);
    let authorisation = input.authorisation;
    let origin: AgentOriginalRequest | undefined;
    let suppliedBody: string | undefined;
    if (authorisation.scheme === 'agent_request') {
      origin = authorisation.origin;
      const approved = authorisation.reauthorization;
      const offered = approved ? (JSON.parse(approved.body) as SignRequestWire) : undefined;
      if (
        approved &&
        offered?.key_id === input.keyId &&
        offered.kind === kind &&
        offered.construction?.kind ===
          ('construction' in input.payload ? input.payload.construction.kind : undefined)
      ) {
        if (
          !offered ||
          typeof offered !== 'object' ||
          !offered.origin ||
          offered.origin.did !== origin.did ||
          offered.origin.method !== origin.method ||
          offered.origin.body !== origin.body ||
          typeof offered.session_id !== 'string' ||
          !offered.session_id ||
          !Array.isArray(offered.signers) ||
          offered.signers.length !== this.opts.quorum ||
          new Set(offered.signers).size !== this.opts.quorum
        ) {
          throw new AttestorTokenError(
            'agent_authorization_mismatch',
            'the signed envelope differs from the original request',
          );
        }
        const health = this.nodes.filter(
          (node) =>
            isHealthy(node, this.opts.quorum) &&
            node.nodeId !== null &&
            this.authorityAcks.get(node.nodeId) === authoritySequence,
        );
        members = offered.signers.map((id) => {
          const node = health.find((item) => item.nodeId === id);
          if (!node || node.latencyMs === null)
            throw new AttestorQuorumError(
              'participant_unavailable',
              'an approved participant is unavailable',
            );
          return { endpoint: node.endpoint, nodeId: id, latencyMs: node.latencyMs };
        });
        sessionId = offered.session_id;
        participants = offered.signers;
        origin = offered.origin;
        suppliedBody = approved.body;
        authorisation = {
          scheme: 'agent_ed25519',
          publicKey: authorisation.publicKey,
          nonce: approved.nonce,
          expiry: approved.expiry,
          signature: approved.signature,
        };
      }
    }
    const wire = signRequestBody(sessionId, input.keyId, participants, input.payload);
    if (origin) wire.origin = origin;
    const body = JSON.stringify(wire);
    if (authorisation.scheme === 'agent_request')
      throw new AttestorReauthorizationRequired(body, input.keyId);
    if (suppliedBody !== undefined && suppliedBody !== body) {
      throw new AttestorTokenError(
        'agent_authorization_mismatch',
        'transaction bytes, fees, nonce or custody binding differ from the signed envelope',
      );
    }
    const headers = {
      ...authorisationHeaders(authorisation),
      'X-Custody-Sequence': authoritySequence,
    };
    const settled = await Promise.allSettled(
      members.map((m) =>
        this.post(m, ATTESTOR_PATHS.sign, body, headers, (b) =>
          parseSignResponse(b, m.nodeId, curve),
        ),
      ),
    );
    const refusal = firstRefusal(settled, members, (e, r) => this.markDown(e, r));
    if (refusal) {
      const consumed =
        (refusal.code === 'agent_invalid' &&
          (refusal.message.includes('agent: nonce replayed') ||
            refusal.message.includes('agent: request expired'))) ||
        ['session_open_failed', 'session_failed', 'session_timeout'].includes(refusal.code);
      if (
        consumed &&
        input.authorisation.scheme === 'agent_request' &&
        input.authorisation.reauthorization
      ) {
        const next = signRequestBody(randomUUID(), input.keyId, participants, input.payload);
        next.origin = input.authorisation.origin;
        throw new AttestorReauthorizationRequired(JSON.stringify(next), input.keyId);
      }
      throw refusal;
    }
    const answers = settled.map((s) => (s as PromiseFulfilledResult<SignResponseWire>).value);

    const first = answers[0]!;
    for (let i = 0; i < answers.length; i++) {
      const a = answers[i]!;
      const expectedNode = members[i]!.nodeId;
      if (a.node_id !== expectedNode) {
        throw new AttestorSessionError(
          'participant_mismatch',
          `expected ${expectedNode}, answered by ${a.node_id}`,
          a.node_id,
        );
      }
      if (a.key_id !== input.keyId || a.kind !== kind) {
        throw new AttestorSessionError(
          'request_mismatch',
          `participant answered for ${a.key_id} ${a.kind}`,
          a.node_id,
        );
      }
      if (a.signed_bytes !== first.signed_bytes) {
        throw new AttestorSessionError(
          'signed_bytes_disagreement',
          'participants signed different bytes',
          a.node_id,
        );
      }
      if (a.signature !== first.signature || a.recovery_id !== first.recovery_id) {
        throw new AttestorSessionError(
          'signature_disagreement',
          'participants returned different signatures',
          a.node_id,
        );
      }
    }
    return {
      sessionId,
      kind,
      signature: `0x${first.signature}`,
      recoveryId: first.recovery_id ?? null,
      signedBytes: `0x${first.signed_bytes}`,
      participants,
      audit: answers.map((a) => ({ node_id: a.node_id, audit_sequence: a.audit_sequence })),
    };
  }

  async generateKey(input: GenerateKeyInput): Promise<KeyResult> {
    const admission = requireInventoryKey(input.keyId, 'generate', input.owner);
    if (admission.curve !== input.curve)
      throw new AttestorKeyError('inventory_mismatch', 'approved key curve differs');
    await publishCustodyAuthority(this);
    const sessionId = randomUUID();
    const wire: KeyGenerateWire = {
      session_id: sessionId,
      key_id: input.keyId,
      curve: input.curve,
      owner: input.owner,
    };
    if (input.account !== undefined) wire.account = input.account;
    return this.keyOperation(ATTESTOR_PATHS.generate, sessionId, wire);
  }

  async refreshKey(keyId: string): Promise<KeyResult> {
    requireInventoryKey(keyId, 'refresh');
    await publishCustodyAuthority(this);
    const sessionId = randomUUID();
    const wire: KeyRefreshWire = { session_id: sessionId, key_id: keyId };
    return this.keyOperation(ATTESTOR_PATHS.refresh, sessionId, wire);
  }

  private async keyOperation(
    path: string,
    sessionId: string,
    wire: KeyGenerateWire | KeyRefreshWire,
  ): Promise<KeyResult> {
    const members: QuorumMember[] = this.nodes.map((n) => {
      if (n.nodeId === null || !n.healthy || n.latencyMs === null) {
        throw new AttestorQuorumError(
          'participant_unavailable',
          `${n.endpoint} is not ready for a key operation`,
        );
      }
      return { endpoint: n.endpoint, nodeId: n.nodeId, latencyMs: n.latencyMs };
    });
    const body = JSON.stringify(wire);
    const settled = await Promise.allSettled(
      members.map((m) =>
        this.post(
          m,
          path,
          body,
          {},
          (b) => parseKeyResponse(b, m.nodeId),
          this.opts.keyTimeoutMs ?? Math.max(this.opts.timeoutMs, KEY_OPERATION_TIMEOUT_MS),
        ),
      ),
    );
    const refusal = firstRefusal(settled, members, (e, r) => {
      // One absent participant holds up all five; the health round finds which one it is.
      if (inventoryCauseOf(r).code !== 'request_timed_out') this.markDown(e, r);
    });
    if (refusal) throw refusal;
    const answers = settled.map((s) => (s as PromiseFulfilledResult<KeyResponseWire>).value);
    const first = answers[0]!;
    const admittedMembers = loadWalletInventory()
      .members.map((member) => member.id)
      .sort()
      .join(',');
    for (const answer of answers) {
      if (
        answer.participants.length !== 5 ||
        [...answer.participants].sort().join(',') !== admittedMembers
      )
        throw new AttestorKeyError(
          'inventory_mismatch',
          'generated or refreshed key membership differs from approved wallet inventory',
        );
    }
    for (let i = 0; i < answers.length; i++) {
      const a = answers[i]!;
      if (a.node_id !== members[i]!.nodeId) {
        throw new AttestorSessionError(
          'participant_mismatch',
          `expected ${members[i]!.nodeId}, answered by ${a.node_id}`,
          a.node_id,
        );
      }
      if (
        a.key_id !== wire.key_id ||
        a.curve !== first.curve ||
        a.public_key !== first.public_key ||
        a.address !== first.address ||
        a.did !== first.did ||
        a.epoch !== first.epoch ||
        a.refreshed !== first.refreshed
      ) {
        throw new AttestorSessionError(
          'key_disagreement',
          'participants disagree on the key',
          a.node_id,
        );
      }
    }
    return {
      sessionId,
      keyId: first.key_id,
      curve: first.curve,
      publicKey: `0x${first.public_key}`,
      address: (first.address as `0x${string}` | undefined) ?? null,
      did: first.did ?? null,
      epoch: first.epoch,
      participants: first.participants,
      refreshed: first.refreshed,
      audit: answers.map((a) => ({ node_id: a.node_id, audit_sequence: a.audit_sequence })),
    };
  }

  private async probe(node: NodeHealth): Promise<void> {
    const started = performance.now();
    try {
      const res = await this.http('GET', `${node.endpoint}${ATTESTOR_PATHS.health}`, null, {});
      const latency = performance.now() - started;
      if (res.status !== 200 && res.status !== 503)
        throw new Error(`health answered ${res.status}`);
      const report = parseHealth(res.body);
      const admitted = loadWalletInventory().members.find((member) => member.id === report.node_id);
      if (!admitted || admitted.spki_sha256 !== res.peerPin)
        throw new Error('health identity differs from approved TLS inventory');
      if ((res.status === 200) !== report.ready) {
        throw new Error(`health answered ${res.status} with ready ${String(report.ready)}`);
      }
      node.nodeId = report.node_id;
      node.report = report;
      node.latencyMs = latency;
      node.healthy = report.ready;
      node.lastError = report.ready
        ? null
        : (report.readiness_error ?? report.share_error ?? 'not ready');
    } catch (err) {
      node.healthy = false;
      node.latencyMs = null;
      node.lastError = err instanceof Error ? err.message : String(err);
    } finally {
      node.checkedAt = Date.now();
    }
  }

  private markDown(endpoint: string, reason: unknown): void {
    const node = this.nodes.find((n) => n.endpoint === endpoint);
    if (!node) return;
    node.healthy = false;
    node.lastError = reason instanceof Error ? reason.message : String(reason);
  }

  private async post<T>(
    member: QuorumMember,
    path: string,
    body: string,
    headers: Record<string, string>,
    parse: (body: unknown) => T,
    timeoutMs = this.opts.timeoutMs,
  ): Promise<T> {
    const res = await this.http('POST', `${member.endpoint}${path}`, body, headers, timeoutMs);
    if (res.status !== 200)
      throw noteInventoryCause(refusalFromWire(res.body, member.nodeId), res.status);
    try {
      return parse(res.body);
    } catch (error) {
      throw noteInventoryCause(error, res.status);
    }
  }

  private http(
    method: 'GET' | 'POST',
    url: string,
    body: string | null,
    extra: Record<string, string>,
    timeoutMs = this.opts.timeoutMs,
  ): Promise<HttpResult> {
    return new Promise((resolve, reject) => {
      const req = httpsRequest(
        url,
        {
          method,
          agent: this.agent,
          timeout: timeoutMs,
          headers: body
            ? {
                ...extra,
                'content-type': 'application/json',
                'content-length': Buffer.byteLength(body),
              }
            : { ...extra, accept: 'application/json' },
        },
        (res) => {
          const pin = this.connectionPins.get(res.socket as TLSSocket);
          try {
            if (!pin)
              throw noteInventoryCause(
                new Error('participant certificate unavailable'),
                null,
                'peer_certificate_unavailable',
              );
            if (!loadWalletInventory().members.some((member) => member.spki_sha256 === pin))
              throw noteInventoryCause(
                new Error('participant TLS authority is outside approved inventory'),
                null,
                'peer_outside_inventory',
              );
            this.peerPins.set(new URL(url).origin, pin);
          } catch (error) {
            res.destroy();
            reject(error);
            return;
          }
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer) => chunks.push(c));
          res.on('end', () => {
            const text = Buffer.concat(chunks).toString('utf8');
            let parsed: unknown = null;
            if (text.length > 0) {
              try {
                parsed = JSON.parse(text);
              } catch {
                reject(
                  noteInventoryCause(
                    new Error(`attestor answered non-JSON with status ${res.statusCode}`),
                    res.statusCode ?? 0,
                    'non_json_answer',
                  ),
                );
                return;
              }
            }
            resolve({ status: res.statusCode ?? 0, body: parsed, peerPin: pin! });
          });
          res.on('error', reject);
        },
      );
      req.once('socket', (socket: TLSSocket) => {
        if (this.connectionPins.has(socket)) return;
        const session = socket.getSession();
        const sessionPin = session
          ? this.sessionPins.get(createHash('sha256').update(session).digest('hex'))
          : undefined;
        socket.once('secureConnect', () => {
          try {
            const certificate = socket.getPeerCertificate();
            let pin: string;
            if (socket.isSessionReused()) {
              if (!sessionPin)
                throw noteInventoryCause(
                  new Error('participant certificate unavailable'),
                  null,
                  'peer_certificate_unavailable',
                );
              pin = sessionPin;
            } else {
              if (!certificate.raw)
                throw noteInventoryCause(
                  new Error('participant certificate unavailable'),
                  null,
                  'peer_certificate_unavailable',
                );
              const publicKey = new X509Certificate(certificate.raw).publicKey.export({
                type: 'spki',
                format: 'der',
              });
              pin = createHash('sha256').update(publicKey).digest('hex');
            }
            if (!loadWalletInventory().members.some((member) => member.spki_sha256 === pin))
              throw noteInventoryCause(
                new Error('participant TLS authority is outside approved inventory'),
                null,
                'peer_outside_inventory',
              );
            this.connectionPins.set(socket, pin);
          } catch (error) {
            req.destroy(error instanceof Error ? error : new Error(String(error)));
          }
        });
        socket.on('session', (ticket: Buffer) => {
          const pin = this.connectionPins.get(socket);
          if (!pin) {
            socket.destroy(
              noteInventoryCause(
                new Error('participant certificate unavailable'),
                null,
                'peer_certificate_unavailable',
              ),
            );
            return;
          }
          this.sessionPins.set(createHash('sha256').update(ticket).digest('hex'), pin);
          if (this.sessionPins.size > 100)
            this.sessionPins.delete(this.sessionPins.keys().next().value!);
        });
      });
      req.on('timeout', () =>
        req.destroy(
          noteInventoryCause(
            new Error(`attestor request timed out after ${timeoutMs} ms`),
            null,
            'request_timed_out',
          ),
        ),
      );
      req.on('error', reject);
      if (body) req.write(body);
      req.end();
    });
  }
}

function isUint(v: unknown): v is number {
  return typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
}

/** A JSON wire struct must be an object, never an array or null. */
export function struct(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function parseHealth(body: unknown): AttestorHealthReport {
  const b = body as Partial<AttestorHealthReport> | null;
  if (
    !b ||
    typeof b.node_id !== 'string' ||
    b.node_id.length === 0 ||
    typeof b.region !== 'string' ||
    !isUint(b.share_count) ||
    !isUint(b.refresh_epoch) ||
    !isUint(b.audit_sequence) ||
    typeof b.audit_head !== 'string' ||
    typeof b.peers !== 'object' ||
    b.peers === null ||
    !isUint(b.reachable_peers) ||
    typeof b.ready !== 'boolean' ||
    (b.readiness_error !== undefined && typeof b.readiness_error !== 'string') ||
    (b.share_error !== undefined && typeof b.share_error !== 'string')
  ) {
    throw new Error('health answer does not match the attestor schema');
  }
  return b as AttestorHealthReport;
}

export function parseSignResponse(body: unknown, nodeId: string, curve: Curve): SignResponseWire {
  const b = body as Partial<SignResponseWire> | null;
  if (
    !struct(b) ||
    b.node_id !== nodeId ||
    typeof b.node_id !== 'string' ||
    typeof b.key_id !== 'string' ||
    typeof b.kind !== 'string' ||
    typeof b.signed_bytes !== 'string' ||
    !HEX_RE.test(b.signed_bytes) ||
    typeof b.signature !== 'string' ||
    !HEX_RE.test(b.signature) ||
    !isUint(b.audit_sequence) ||
    b.audit_sequence === 0
  ) {
    throw new AttestorSessionError(
      'malformed_response',
      'sign answer does not match the attestor schema',
      nodeId,
    );
  }
  const length = b.signature.length / 2;
  if (length !== SIGNATURE_BYTES[curve]) {
    throw new AttestorSessionError(
      'bad_signature_length',
      `expected ${SIGNATURE_BYTES[curve]} ${curve} signature bytes, got ${length}`,
      nodeId,
    );
  }
  if (curve === 'secp256k1') {
    const v = Number.parseInt(b.signature.slice(128, 130), 16);
    if (!(b.recovery_id === 0 || b.recovery_id === 1) || v !== b.recovery_id) {
      throw new AttestorSessionError(
        'bad_recovery_id',
        'secp256k1 signature without a matching recovery id',
        nodeId,
      );
    }
  } else if (b.recovery_id !== undefined) {
    throw new AttestorSessionError(
      'bad_recovery_id',
      'ed25519 signature carries a recovery id',
      nodeId,
    );
  }
  return b as SignResponseWire;
}

export function parseKeyResponse(body: unknown, nodeId: string): KeyResponseWire {
  const b = body as Partial<KeyResponseWire> | null;
  if (
    !struct(b) ||
    b.node_id !== nodeId ||
    typeof b.node_id !== 'string' ||
    typeof b.key_id !== 'string' ||
    (b.curve !== 'secp256k1' && b.curve !== 'ed25519') ||
    typeof b.public_key !== 'string' ||
    !HEX_RE.test(b.public_key) ||
    b.public_key.length !== (b.curve === 'secp256k1' ? 130 : 64) ||
    (b.address !== undefined &&
      (typeof b.address !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(b.address))) ||
    (b.did !== undefined && typeof b.did !== 'string') ||
    !isUint(b.epoch) ||
    !Array.isArray(b.participants) ||
    !b.participants.every((p) => typeof p === 'string') ||
    typeof b.refreshed !== 'boolean' ||
    !isUint(b.audit_sequence) ||
    b.audit_sequence === 0
  ) {
    throw new AttestorSessionError(
      'malformed_response',
      'key answer does not match the attestor schema',
      nodeId,
    );
  }
  return b as KeyResponseWire;
}

export function attestorClientFromConfig(cfg: {
  ATTESTOR_ENDPOINTS: string[];
  ATTESTOR_CLIENT_CERT_FILE?: string;
  ATTESTOR_CLIENT_KEY_FILE?: string;
  ATTESTOR_CA_FILE?: string;
  ATTESTOR_QUORUM: number;
  ATTESTOR_HEALTH_INTERVAL_MS: number;
  ATTESTOR_TIMEOUT_MS: number;
}): AttestorClient | null {
  if (cfg.ATTESTOR_ENDPOINTS.length === 0) return null;
  if (!cfg.ATTESTOR_CLIENT_CERT_FILE || !cfg.ATTESTOR_CLIENT_KEY_FILE || !cfg.ATTESTOR_CA_FILE) {
    throw new Error(
      'attestor client certificate, key and CA files are required with ATTESTOR_ENDPOINTS',
    );
  }
  return new AttestorClient({
    endpoints: cfg.ATTESTOR_ENDPOINTS,
    tls: {
      cert: readFileSync(cfg.ATTESTOR_CLIENT_CERT_FILE),
      key: readFileSync(cfg.ATTESTOR_CLIENT_KEY_FILE),
      ca: readFileSync(cfg.ATTESTOR_CA_FILE),
    },
    quorum: cfg.ATTESTOR_QUORUM,
    healthIntervalMs: cfg.ATTESTOR_HEALTH_INTERVAL_MS,
    timeoutMs: cfg.ATTESTOR_TIMEOUT_MS,
  });
}

export async function signThroughAttestors(
  client: AttestorClient,
  input: SignInput,
): Promise<SignResult> {
  return client.sign(input);
}

export function splitSignature(result: SignResult): { r: Hex; s: Hex; yParity: number } {
  const bytes = hexToBytes(result.signature);
  if (bytes.length !== SIGNATURE_BYTES.secp256k1) {
    throw new AttestorSessionError(
      'bad_signature_length',
      `expected 65 signature bytes, got ${bytes.length}`,
    );
  }
  const yParity = bytes[64]!;
  if ((yParity !== 0 && yParity !== 1) || result.recoveryId !== yParity) {
    throw new AttestorSessionError(
      'bad_recovery_id',
      'secp256k1 signature without a matching recovery id',
    );
  }
  return {
    r: toHex(bytes.subarray(0, 32)),
    s: toHex(bytes.subarray(32, 64)),
    yParity,
  };
}

const ZERO_WORD: Hex = `0x${'00'.repeat(32)}`;

export function unsignedTransactionBytes(tx: TransactionSerializable): Hex {
  if (getTransactionType(tx) === 'legacy') return serializeTransaction(tx);
  return serializeTransaction(tx, { r: ZERO_WORD, s: ZERO_WORD, yParity: 0 });
}

export function encodeTypedData(td: TypedDataDefinition): string {
  const domain = (td.domain ?? {}) as Record<string, unknown>;
  const types = td.types as Record<string, unknown>;
  const withDomain =
    'EIP712Domain' in types
      ? types
      : { EIP712Domain: getTypesForEIP712Domain({ domain: td.domain as never }), ...types };
  return JSON.stringify(
    { domain, types: withDomain, primaryType: td.primaryType, message: td.message },
    (_k, v: unknown) => (typeof v === 'bigint' ? v.toString() : v),
  );
}

export interface AttestorSigning<T> {
  value: T;
  result: SignResult;
}

export interface AttestorSigner {
  address: `0x${string}`;
  signTransaction(tx: TransactionSerializable): Promise<AttestorSigning<Hex>>;
  signMessage(message: string): Promise<AttestorSigning<Hex>>;
  signTypedData(td: TypedDataDefinition): Promise<AttestorSigning<Hex>>;
}

export function attestorSigner(
  client: AttestorClient,
  wallet: { keyId: string; address: `0x${string}`; chainId: number },
  authorisation: Authorisation,
): AttestorSigner {
  const expectSigner = (recovered: string, sessionId: string): void => {
    if (recovered.toLowerCase() !== wallet.address.toLowerCase()) {
      throw new AttestorSessionError(
        'signer_mismatch',
        `session ${sessionId} produced a signature for ${recovered}, not the wallet address`,
      );
    }
  };
  return {
    address: wallet.address,
    async signTransaction(tx) {
      const result = await client.sign({
        keyId: wallet.keyId,
        payload: { kind: 'evm_tx', transaction: unsignedTransactionBytes(tx) },
        authorisation,
      });
      const signed = serializeTransaction(tx, splitSignature(result));
      expectSigner(
        await recoverTransactionAddress({ serializedTransaction: signed as never }),
        result.sessionId,
      );
      return { value: signed, result };
    },
    async signMessage(message) {
      const result = await client.sign({
        keyId: wallet.keyId,
        payload: { kind: 'personal_message', message: stringToHex(message) },
        authorisation,
      });
      const signature = serializeSignature(splitSignature(result));
      expectSigner(await recoverMessageAddress({ message, signature }), result.sessionId);
      return { value: signature, result };
    },
    async signTypedData(td) {
      const result = await client.sign({
        keyId: wallet.keyId,
        payload: { kind: 'eip712', typedData: encodeTypedData(td) },
        authorisation,
      });
      const signature = serializeSignature(splitSignature(result));
      expectSigner(await recoverTypedDataAddress({ ...td, signature } as never), result.sessionId);
      return { value: signature, result };
    },
  };
}

export function sponsorQuoteDigest(batch: ConstructionWire): Hex {
  const q = batch.quote!;
  return hashMessage({
    raw: keccak256(
      encodeAbiParameters(
        [
          { type: 'bytes32' },
          { type: 'uint256' },
          { type: 'address' },
          { type: 'address' },
          { type: 'address' },
          { type: 'uint256' },
          { type: 'uint256' },
          { type: 'uint256' },
          { type: 'uint256' },
          { type: 'uint256' },
        ],
        [
          keccak256(
            stringToHex(
              'Quote(uint256 chainId,address account,address sponsor,address token,uint256 maxTokenAmount,uint256 tokenAmount,uint256 deadline,uint256 quoteNonce,uint256 gasCost)',
            ),
          ),
          BigInt(batch.chainId),
          batch.account as Hex,
          q.sponsor as Hex,
          q.token as Hex,
          BigInt(q.maxTokenAmount),
          BigInt(q.tokenAmount),
          BigInt(q.deadline),
          BigInt(q.quoteNonce),
          BigInt(q.gasCost),
        ],
      ),
    ),
  });
}
export function constructionDigest(construction: ConstructionWire): Hex {
  if (construction.kind === 'eip7702_authorization') {
    const integer = (n: string): Hex => (BigInt(n) === 0n ? '0x' : toHex(BigInt(n)));
    return keccak256(
      concat([
        '0x05',
        toRlp([
          integer(construction.chainId),
          construction.address as Hex,
          integer(construction.nonce),
        ]),
      ]),
    );
  }
  const calls = keccak256(
    encodeAbiParameters(
      [
        {
          type: 'tuple[]',
          components: [
            { name: 'to', type: 'address' },
            { name: 'value', type: 'uint256' },
            { name: 'data', type: 'bytes' },
          ],
        },
      ],
      [
        construction.calls!.map((call) => ({
          to: call.to as Hex,
          value: BigInt(call.value),
          data: call.data as Hex,
        })),
      ],
    ),
  );
  return hashMessage({
    raw: keccak256(
      encodeAbiParameters(
        [{ type: 'bytes32' }, { type: 'uint256' }, { type: 'bytes32' }, { type: 'bytes32' }],
        [
          keccak256(
            stringToHex('SponsoredBatch(uint256 nonce,bytes32 callsHash,bytes32 quoteDigest)'),
          ),
          BigInt(construction.nonce),
          calls,
          sponsorQuoteDigest(construction),
        ],
      ),
    ),
  });
}

export interface LxReviewWire {
  kind: 'lx_send_authorization';
  node_id: string;
  key_id: string;
  public_key: string;
  activity: string;
  signing_preimage: string;
  network_id: number;
  protocol_version: number;
  disclosure: ActivityDisclosureWire;
  not_after: string;
  epoch: number;
  audit_sequence: number;
}
export interface LxReviewResult extends LxReviewWire {
  participants: string[];
  audit: NodeAudit[];
}
export interface EvmReviewResult {
  to: string;
  value: string;
  data: string;
  method: string;
  destination: string;
  signing_hash: string;
  chain_id: number;
  participants: string[];
  audit: NodeAudit[];
}
interface EvmReviewWire extends Omit<EvmReviewResult, 'participants' | 'audit'> {
  node_id: string;
  key_id: string;
  audit_sequence: number;
}
function parseEvmReview(value: unknown, nodeId: string): EvmReviewWire {
  const answer = value as EvmReviewWire | null;
  if (
    !answer ||
    typeof answer !== 'object' ||
    answer.node_id !== nodeId ||
    typeof answer.key_id !== 'string' ||
    typeof answer.to !== 'string' ||
    !/^0x[0-9a-fA-F]{40}$/.test(answer.to) ||
    typeof answer.value !== 'string' ||
    !/^(0|[1-9][0-9]{0,77})$/.test(answer.value) ||
    BigInt(answer.value) >= 1n << 256n ||
    typeof answer.data !== 'string' ||
    !/^0x(?:[0-9a-fA-F]{2})*$/.test(answer.data) ||
    answer.data.length > 2_097_154 ||
    typeof answer.method !== 'string' ||
    (answer.data !== '0x' && !answer.method) ||
    typeof answer.destination !== 'string' ||
    typeof answer.signing_hash !== 'string' ||
    !/^0x[0-9a-fA-F]{64}$/.test(answer.signing_hash) ||
    !Number.isSafeInteger(answer.chain_id) ||
    answer.chain_id <= 0 ||
    !Number.isSafeInteger(answer.audit_sequence) ||
    answer.audit_sequence < 1
  ) {
    throw new AttestorSessionError(
      'evm_review_invalid',
      'invalid authenticated EVM review evidence',
    );
  }
  return answer;
}
export function parseLxReview(value: unknown, nodeId: string): LxReviewWire {
  const answer = value as LxReviewWire | null;
  if (
    !struct(answer) ||
    answer.kind !== 'lx_send_authorization' ||
    answer.node_id !== nodeId ||
    typeof answer.key_id !== 'string' ||
    !/^[0-9a-f]{64}$/.test(answer.public_key) ||
    !/^[0-9a-f]{64}$/.test(answer.signing_preimage) ||
    typeof answer.activity !== 'string' ||
    !/^(?:[0-9a-f]{2})+$/.test(answer.activity) ||
    answer.activity.length > 2_097_152 ||
    !Number.isSafeInteger(answer.network_id) ||
    answer.network_id < 0 ||
    answer.network_id > 0xffffffff ||
    ![1, 2, 3].includes(answer.protocol_version) ||
    !Number.isSafeInteger(answer.epoch) ||
    answer.epoch < 0 ||
    !Number.isSafeInteger(answer.audit_sequence) ||
    answer.audit_sequence < 1
  )
    throw new AttestorSessionError('lx_review_invalid', 'invalid authenticated LX review evidence');
  checkDecimal('review.not_after', answer.not_after, 64);
  const d = answer.disclosure;
  if (
    !d ||
    !/^[0-9a-f]{64}$/.test(d.account) ||
    typeof d.module !== 'string' ||
    !Number.isInteger(d.operation) ||
    d.operation <= 0 ||
    d.operation > 65535 ||
    !Array.isArray(d.amounts) ||
    d.amounts.length > 1024 ||
    !Array.isArray(d.destinations) ||
    d.destinations.length > 1024 ||
    d.amounts.some((amount) => !/^[0-9a-f]{64}$/.test(amount.asset)) ||
    d.destinations.some((destination) => !/^[0-9a-f]{64}$/.test(destination))
  )
    throw new AttestorSessionError(
      'lx_review_invalid',
      'invalid independently decoded LX disclosure',
    );
  d.amounts.forEach((amount) => checkDecimal('review.amount', amount.amount, 128));
  for (const field of ['sequence', 'not_before', 'not_after'] as const)
    checkDecimal('review.' + field, d[field], 64);
  if (d.not_after !== answer.not_after)
    throw new AttestorSessionError('lx_review_invalid', 'disclosure validity differs');
  return answer;
}

export function lxSigningPreimage(activity: string, kind: 'lx_send_authorization'): string {
  if (!/^(?:[0-9a-f]{2})+$/.test(activity) || activity.length > 2_097_152)
    throw new AttestorSessionError('lx_canonical_invalid', 'invalid canonical activity bytes');
  const raw = Buffer.from(activity, 'hex');
  let offset = 0;
  const take = (count: number): Buffer => {
    if (count < 0 || offset + count > raw.length)
      throw new AttestorSessionError('lx_canonical_invalid', 'truncated canonical activity');
    const bytes = raw.subarray(offset, offset + count);
    offset += count;
    return bytes;
  };
  const u8 = () => take(1).readUInt8();
  const u16 = () => take(2).readUInt16BE();
  const u32 = () => take(4).readUInt32BE();
  const tag = (field: number) => {
    if (u8() !== field)
      throw new AttestorSessionError('lx_canonical_invalid', 'noncanonical activity field');
  };
  const bytes = (max: number) => {
    const size = u32();
    if (size > max)
      throw new AttestorSessionError('lx_canonical_invalid', 'activity field exceeds bound');
    return take(size);
  };
  const version = u16();
  if (![1, 2, 3].includes(version) || u16() !== 0x1001 || u8() !== 11)
    throw new AttestorSessionError(
      'lx_protocol_unsupported',
      'only existing unsigned protocol1-3 activity is admitted',
    );
  tag(1);
  if (u16() !== version)
    throw new AttestorSessionError('lx_canonical_invalid', 'activity versions differ');
  tag(2);
  const network = u32();
  tag(3);
  const operation = u32();
  tag(4);
  bytes(255);
  tag(5);
  bytes(524288);
  tag(6);
  take(8);
  tag(7);
  take(16);
  tag(8);
  if (bytes(32).length !== 32)
    throw new AttestorSessionError('lx_canonical_invalid', 'invalid activity idempotency');
  tag(9);
  take(16);
  tag(10);
  const payloadHash = bytes(32);
  tag(11);
  const payload = bytes(524288);
  if (
    offset !== raw.length ||
    payloadHash.length !== 32 ||
    !createHash('sha256')
      .update('LXP/v1/payload-hash\0')
      .update(payload)
      .digest()
      .equals(payloadHash)
  )
    throw new AttestorSessionError(
      'lx_canonical_invalid',
      'canonical payload hash or trailing bytes differ',
    );
  if (
    kind !== 'lx_send_authorization' ||
    operation !== 0x10005 ||
    payload.length < 364 ||
    payload.length > 512 ||
    payload.readUInt16BE(0) !== 0x5301 ||
    payload.readUInt16BE(2) !== 10
  )
    throw new AttestorSessionError(
      'lx_send_authorization_invalid',
      'owner send authorization layout required',
    );
  const count = payload[196]!;
  const end = 197 + count * 9;
  if (
    count > 8 ||
    payload.length !== end + 167 ||
    payload[end] !== 1 ||
    payload.subarray(end + 65, end + 129).some((byte) => byte !== 0) ||
    payload.readUInt32BE(end + 161) !== network ||
    payload.readUInt16BE(end + 165) !== version
  )
    throw new AttestorSessionError(
      'lx_send_authorization_invalid',
      'send authorization signature or scope differs',
    );
  for (let index = 0; index < count; index++)
    if (![1, 2].includes(payload[197 + index * 9]!))
      throw new AttestorSessionError('lx_send_authorization_invalid', 'invalid send condition');
  const message = Buffer.concat([
    payload.subarray(0, 2),
    payload.subarray(4, end),
    payload.subarray(end, end + 33),
    payload.subarray(end + 129),
  ]);
  return createHash('sha256').update('LXP/v1/signature-preimage\0').update(message).digest('hex');
}
